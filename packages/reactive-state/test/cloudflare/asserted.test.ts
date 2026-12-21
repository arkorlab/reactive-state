import { evictDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { AssertedSession } from '../../src/asserted.ts';
import { MAX_STREAMS_PER_SESSION } from '../../src/authority/stream-admission.ts';
import type { SessionId } from '../../src/client/contract.ts';
import { type AuthorityClient, bindingClient } from '../../src/client/index.ts';
import { type EventReader, readEvents } from '../support/event-stream.ts';
import { OPENING_MARK } from '../support/notices.ts';
import { SET_TITLE } from '../support/todo-app/programs.ts';
import { type AuthorityStub, bindingOf, EDITOR, opened, PROJECT, valueOf } from './helpers.ts';

/**
 * The authority of an application that signs its users in itself (`sessions: 'asserted'`), as a
 * Durable Object its server reaches over the binding: each call names the session the server
 * asserts, which the object admits while it lasts and its key was not ended, and keeps nothing of.
 * Of the test application of Drizzle in D1, made anew for each test.
 */

/** An object of its own, of the suite's D1 made anew (`opened`). */
async function assertedAuthority(): Promise<AuthorityStub> {
  return opened(env.ASSERTED);
}

/**
 * How long a short session lasts: long enough, once the object has started, to open its stream and
 * to commit within it, short enough that the test waits for the expiry itself.
 */
const SHORT_SESSION_MS = 1000;

/**
 * `stub` once its object has started and its schema is in place, by a render of a session of
 * another key: a short session is then not spent on starting the object, which a loaded machine
 * takes longer to do than the session lasts.
 */
async function started(stub: AuthorityStub): Promise<AuthorityStub> {
  await render(stub, alice('started'));
  return stub;
}

/** The client an application's server calls `stub` through, as `bindingClient` makes it. */
function clientOf(stub: AuthorityStub): AuthorityClient {
  return bindingClient({ getByName: () => stub });
}

/** Alice, as the application's server asserts her session under `key`, for an hour or `forMs`. */
function alice(key: string, forMs = 3_600_000): AssertedSession {
  return { expires: Date.now() + forMs, id: key, user: 'alice' };
}

/** The stream of `session`'s render of the project page, and the render; cancelled as the test ends. */
async function followed(
  stub: AuthorityStub,
  session: SessionId,
): Promise<{
  readonly events: EventReader;
  readonly rendered: Awaited<ReturnType<typeof render>>;
}> {
  const rendered = await render(stub, session);
  const stream = valueOf(await stub.events(session, rendered.frame.subscription));
  const events = readEvents(new Response(stream));
  onTestFinished(async () => {
    await events.cancel();
  });
  return { events, rendered };
}

async function render(stub: AuthorityStub, session: SessionId) {
  return valueOf(await stub.render(session, PROJECT));
}

describe('the application’s own sessions, over the binding', () => {
  it('renders for the user the server asserts, and writes nothing to admit her', async () => {
    const stub = await assertedAuthority();
    const client = clientOf(stub);
    const before = await stub.stats();

    const rendered = valueOf(await client.render(alice('k1'), PROJECT));

    expect(rendered.status).toBe('rendered');
    await expect(stub.stats()).resolves.toMatchObject({ revision: before.revision });
  });

  it('admits a session object that holds more than its three fields', async () => {
    const stub = await assertedAuthority();
    // What else the server's object holds — its sign-in's own bearer — is none of the authority's.
    const held = { ...alice('k1'), bearer: 'the sign-in’s own token' };

    await expect(clientOf(stub).render(held, PROJECT)).resolves.toMatchObject({
      value: { status: 'rendered' },
    });
  });

  it('refuses the demo sign-in', async () => {
    await expect(clientOf(await assertedAuthority()).login('alice')).resolves.toMatchObject({
      code: 'NO_DEMO_SESSIONS',
      ok: false,
      status: 404,
    });
  });

  it('ends every session of a key, and keeps it ended once the object is evicted', async () => {
    const stub = await assertedAuthority();
    const client = clientOf(stub);

    const ended = await client.endSession('k1');
    await evictDurableObject(stub);

    expect(ended).toStrictEqual({ ok: true, value: null });
    await expect(client.render(alice('k1'), PROJECT)).resolves.toMatchObject({
      value: { status: 'unauthenticated', tree: null },
    });
    await expect(client.render(alice('k2'), PROJECT)).resolves.toMatchObject({
      value: { status: 'rendered' },
    });
  });

  it('ends an open stream of a key with `revoked` once the key is ended', async () => {
    const stub = await assertedAuthority();
    const { events } = await followed(stub, alice('k1'));

    valueOf(await stub.endSession('k1'));

    // The user's mark, which the stream says as it opens, and no notice after the session ended.
    await expect(events.next()).resolves.toStrictEqual(OPENING_MARK);
    await expect(events.next()).resolves.toMatchObject({ event: 'revoked' });
    await expect(events.next()).rejects.toThrow('The event stream ended.');
  });

  it('renews a stream at its session’s expiry, rendering nothing more', async () => {
    const stub = await started(await assertedAuthority());
    const { events } = await followed(stub, alice('k1', SHORT_SESSION_MS));

    await expect(events.next()).resolves.toStrictEqual(OPENING_MARK);
    await expect(events.next()).resolves.toStrictEqual({ data: {}, event: 'renew' });
    await expect(events.next()).rejects.toThrow('The event stream ended.');
  });

  it('frees a probed stream’s place at expiry while its RPC reader is paused', async () => {
    const stub = await started(await assertedAuthority());
    const session = alice('k1');
    const { frame } = await render(stub, session);
    const held: ReadableStream<Uint8Array>[] = [];
    onTestFinished(async () => {
      await Promise.all(held.map(async (stream) => stream.cancel()));
    });
    for (let open = 1; open < MAX_STREAMS_PER_SESSION; open += 1) {
      held.push(valueOf(await stub.events(session, frame.subscription)));
    }
    const short = alice(session.id, SHORT_SESSION_MS);
    const { frame: shortFrame } = await render(stub, short);
    const stream = valueOf(await stub.events(short, shortFrame.subscription));
    const reader = stream.getReader();
    onTestFinished(async () => {
      await reader.cancel();
    });
    await reader.read();

    await expect(stub.events(session, frame.subscription)).resolves.toMatchObject({
      code: 'TOO_MANY_STREAMS',
      ok: false,
      status: 429,
    });
    await expect(stub.stats()).resolves.toMatchObject({ streams: MAX_STREAMS_PER_SESSION });

    await expect.poll(async () => (await stub.stats()).streams).toBe(MAX_STREAMS_PER_SESSION - 1);

    const decoder = new TextDecoder();
    let ending = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      ending += decoder.decode(chunk.value);
    }

    expect(ending).toBe(': heartbeat\n\nevent: renew\ndata: {}\n\n');
  });

  it('renews a stream at its session’s expiry while commits keep coming', async () => {
    const stub = await started(await assertedAuthority());
    const session = alice('k1', SHORT_SESSION_MS);
    const { events, rendered } = await followed(stub, session);

    await expect(events.next()).resolves.toStrictEqual(OPENING_MARK);

    const binding = bindingOf(rendered, EDITOR, 'title');
    const writing = new AbortController();
    const writes = (async () => {
      let each = 0;
      while (!writing.signal.aborted) {
        each += 1;
        // Each a title of its own: a change of what the root shows, which its stream renders for.
        await stub.update(session, {
          binding,
          operationId: crypto.randomUUID(),
          updaterId: SET_TITLE,
          value: `title ${String(each)}`,
        });
      }
    })();

    const renewed = await events.until((event) => event.event !== 'frame');
    writing.abort();
    await writes;

    expect(renewed).toStrictEqual({ data: {}, event: 'renew' });
  });

  it('refuses a key no session could be asserted under', async () => {
    await expect(clientOf(await assertedAuthority()).endSession('k.1')).resolves.toMatchObject({
      code: 'INVALID_SESSION_KEY',
      ok: false,
      status: 400,
    });
  });
});
