import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect, it, vi } from 'vitest';

import type { AuthorityEngine } from '../src/authority/engine.ts';
import { createAuthorityServer } from '../src/authority/http.ts';
import type { Watched } from '../src/authority/model.ts';
import { INTERNAL_HEADER } from '../src/program.ts';

const LIMIT = 256;
/** The visitors of none's share of the streams. */
const VISITORS = 128;
const initial: Watched = {
  dependsOn: () => false,
  digest: 'same',
  issued: 'same',
  revision: 1,
  status: 'rendered',
};
/** The end of a following the fake engine never began. */
function unfollowed(): void {
  // Nothing was followed.
}
/** A visitor of none's subscription, as the authority counts one: here, any a test names so. */
function countsAsVisitor(subscription: string): boolean {
  return subscription.startsWith('visitor');
}
/** A stream's opening as the application's server is answered: its status, and a refusal's code. */
async function answerOf(response: Response | Error): Promise<readonly unknown[]> {
  if (response instanceof Error || response.ok) {
    // A stream that opened: its body goes on until the test ends it.
    return [response instanceof Error ? response.message : response.status];
  }
  const { code } = (await response.json()) as { readonly code?: unknown };
  return [response.status, code];
}
async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    if (predicate()) return;
    await delay(10);
  }
  throw new Error('request did not arrive');
}
async function outcome<T>(value: Promise<T>): Promise<T | Error> {
  try {
    return await value;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
async function timeout(): Promise<undefined> {
  await delay(750);
  return undefined;
}
/**
 * The subscription the `index`-th request of a test names. Each names its own: 256 requests sent
 * together reach the server in no order of their sending, so the authority's `watch` of one is
 * told from the others by this, never by the place it came in.
 */
function sessionName(index: number): string {
  return `session-${index}`;
}

describe('node events admission', () => {
  it('reserves before watch and keeps aborted in-flight work until it settles', async () => {
    // The work of each `watch`, by the subscription it was begun for.
    const pending = new Map<string, PromiseWithResolvers<Watched>>();
    const watch = vi.fn((_sessionId: unknown, subscription: string) => {
      const work = Promise.withResolvers<Watched>();
      pending.set(subscription, work);
      return work.promise;
    });
    const expiresIn = vi.fn(() => Promise.resolve(60_000));
    const engine = {
      admitStream: () => vi.fn<() => void>(),
      watch,
      expiresIn,
      revision: () => 1,
      close: () => Promise.resolve(),
      countsAsVisitor,
      following: () => unfollowed,
      onCommit: vi.fn(() => vi.fn()),
    } as unknown as AuthorityEngine;
    const app = await createAuthorityServer({ engine, internalToken: 'secret' });
    const controllers: AbortController[] = [];
    const requests: Promise<Response | Error>[] = [];
    // The `watch` the `index`-th request sent began, and so the one that request waits for.
    const workOf = (index: number): PromiseWithResolvers<Watched> => {
      const work = pending.get(sessionName(index));
      if (work === undefined) throw new Error(`no watch was begun for request ${index}`);
      return work;
    };
    const send = (): { readonly request: Promise<Response | Error> } => {
      const controller = new AbortController();
      const subscription = sessionName(requests.length);
      controllers.push(controller);
      const request = outcome(
        fetch(`${app.url}/api/events?subscription=${subscription}`, {
          headers: { [INTERNAL_HEADER]: 'secret' },
          signal: controller.signal,
        }),
      );
      requests.push(request);
      return { request };
    };
    try {
      for (let i = 0; i < LIMIT; i += 1) send();
      await waitFor(() => watch.mock.calls.length >= LIMIT);
      const { request: extra } = send();
      const refused = await Promise.race([extra, timeout()]);

      expect([
        refused instanceof Response ? refused.status : undefined,
        watch.mock.calls.length,
      ]).toStrictEqual([503, LIMIT]);

      controllers[0]?.abort();
      await delay(50);
      const again = await send().request;

      expect([
        again instanceof Response ? again.status : undefined,
        watch.mock.calls.length,
      ]).toStrictEqual([503, LIMIT]);

      workOf(0).resolve(initial);
      await delay(50);
      send();
      await waitFor(() => watch.mock.calls.length === LIMIT + 1);

      expect([expiresIn.mock.calls.length, app.streams()]).toStrictEqual([0, 0]);

      workOf(1).reject(new Error('watch failed'));
      const failedWatch = await requests[1];

      expect(failedWatch instanceof Response ? failedWatch.status : undefined).toBe(500);

      send();
      await waitFor(() => watch.mock.calls.length === LIMIT + 2);
      expiresIn.mockRejectedValueOnce(new Error('expiry failed'));
      workOf(2).resolve(initial);
      const failedExpiry = await requests[2];

      expect(failedExpiry instanceof Response ? failedExpiry.status : undefined).toBe(500);

      send();
      await waitFor(() => watch.mock.calls.length === LIMIT + 3);
      workOf(3).resolve(initial);
      const opened = await requests[3];

      expect([opened instanceof Response ? opened.status : undefined, app.streams()]).toStrictEqual(
        [200, 1],
      );

      const fullAfterTransfer = await send().request;

      expect(fullAfterTransfer instanceof Response ? fullAfterTransfer.status : undefined).toBe(
        503,
      );

      controllers[3]?.abort();
      await waitFor(() => app.streams() === 0);
      send();
      await waitFor(() => watch.mock.calls.length === LIMIT + 4);
    } finally {
      for (const controller of controllers) controller.abort();
      for (const work of pending.values()) work.resolve(initial);
      await Promise.all(requests);
      await app.close();
    }
  }, 20_000);

  it('keeps half the streams for sessions, and lets one page’s visitors of none take the other half', async () => {
    const engine = {
      admitStream: () => vi.fn<() => void>(),
      watch: vi.fn(() => Promise.resolve(initial)),
      expiresIn: () => Promise.resolve(60_000),
      revision: () => 1,
      close: () => Promise.resolve(),
      countsAsVisitor,
      following: () => unfollowed,
      onCommit: vi.fn(() => vi.fn()),
    } as unknown as AuthorityEngine;
    const app = await createAuthorityServer({ engine, internalToken: 'secret' });
    const controllers: AbortController[] = [];
    // Every response the test is answered, held until it ends: `fetch` cancels the body of a
    // response that is garbage collected unread, which closes the stream whose place is counted.
    const answered: (Response | Error)[] = [];
    const open = async (subscription: string): Promise<readonly unknown[]> => {
      const controller = new AbortController();
      controllers.push(controller);
      const response = await outcome(
        fetch(`${app.url}/api/events?subscription=${subscription}`, {
          headers: { [INTERNAL_HEADER]: 'secret' },
          signal: controller.signal,
        }),
      );
      answered.push(response);
      return answerOf(response);
    };
    const openAll = async (subscriptions: readonly string[]): Promise<readonly unknown[]> =>
      Promise.all(subscriptions.map(async (subscription) => open(subscription)));
    const opened = [200];
    const full = [503, 'TOO_MANY_LIVE_STREAMS'];
    try {
      // One subscription, as a public page's visitors of none hold one: the visitors' whole half of
      // it, and no visitor's more, while the other half is the sessions'.
      const page = Array.from({ length: VISITORS }, () => 'visitor-page');

      await expect(openAll(page)).resolves.toStrictEqual(page.map(() => opened));
      await expect(open('visitor-other')).resolves.toStrictEqual(full);

      const sessions = Array.from({ length: LIMIT - VISITORS }, () => 'same');

      await expect(openAll(sessions)).resolves.toStrictEqual(sessions.map(() => opened));
      expect(app.streams()).toBe(LIMIT);
      await expect(open('same')).resolves.toStrictEqual(full);

      // A visitor's stream that ends lets its place go.
      controllers[0]?.abort();
      await waitFor(() => app.streams() === LIMIT - 1);

      await expect(open('visitor-other')).resolves.toStrictEqual(opened);
    } finally {
      for (const controller of controllers) controller.abort();
      await app.close();
    }

    // Every opening was answered, and every answer is still held here.
    expect(answered).toHaveLength(controllers.length);
  }, 20_000);
});
