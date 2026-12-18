import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { HOLD, Holds } from '../src/authority/holds.ts';
import { createAuthorityServer } from '../src/authority/index.ts';
import {
  type ComponentProgram,
  componentRef,
  INTERNAL_HEADER,
  moduleRef,
  PROTOCOL_VERSION,
  type PartsAnswer,
  type Result,
  type RenderScope,
  SESSION_COOKIE,
} from '../src/program.ts';
import { NOTE_BACK_ENDS, type NoteBackEnd } from './support/back-ends.ts';
import { readEvents } from './support/event-stream.ts';

/**
 * A deferred part with no client state or dynamic site leaves the completed frame's view unchanged.
 * Its outer subscription still watches the whole root: the authority renders it without deferral
 * when the stream opens, after the deferred render's turn, and tracks every read of that render.
 * The token contains the root, view and issued digest, never a frozen set of database dependencies.
 * Over a note the authority keeps, and over one in D1 it follows, whose write the log tells of.
 */
const BUILD = 'b_deferred_subscription';
const TOKEN = 'deferred-subscription-token';
const EVENT_DEADLINE_MS = 10_000;
const TEST_TIMEOUT_MS = 15_000;

/** A source-written server component with no state or update of its own. */
function program(
  component: string,
  evaluate: (props: Readonly<Record<string, unknown>>, $: RenderScope) => unknown,
): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

/** The part: the note's text, as the back end reads it. */
function partOf(read: NoteBackEnd['read']): ComponentProgram {
  return program('components/part', async (_props, $) => $.h('p', null, (await read()) ?? ''));
}
const PART = componentRef('components/part');
const SUSPENSE = moduleRef('react', 'Suspense');
const root = program('components/root', (_props, $) =>
  $.h('main', null, $.h(SUSPENSE, { fallback: 'Loading' }, $.h(PART, {}))),
);

/** The completed parts, or a failure that says why there are none. */
function partsOf(result: Result<PartsAnswer> | undefined): PartsAnswer {
  if (result?.ok !== true) {
    throw new Error('The authority answered no deferred part.');
  }
  return result.value;
}

describe('a deferred plain server part followed by its outer subscription', () => {
  it.each(NOTE_BACK_ENDS)(
    'notifies a child-only database change without reopening the stream when the frame completes, of $name',
    async ({ change, open, read, seeded }) => {
      const holds = new Holds();
      holds.hold('parts');
      const options = {
        [HOLD]: holds.at,
        buildId: BUILD,
        operations: {
          notes: {
            async write(): Promise<void> {
              await change('After');
            },
          },
        },
        programs: [partOf(read), root],
      };
      const engine = await open(options);
      const app = await createAuthorityServer({ engine, internalToken: TOKEN });
      onTestFinished(async () => {
        holds.release('parts');
        await app.close();
      });
      const session = (await engine.login('alice')).sessionId;
      const outer = await engine.render(session, {
        build: BUILD,
        component: root.component,
        defer: true,
        props: {},
      });
      await holds.reached('parts');
      const entered = Promise.withResolvers<undefined>();
      const watch = engine.watch.bind(engine);
      vi.spyOn(engine, 'watch').mockImplementation(async (...args) => {
        entered.resolve(undefined);
        return watch(...args);
      });
      const subscription = outer.frame.subscription;
      const url = new URL('/api/events', app.url);
      url.searchParams.set('subscription', subscription);
      // Open by the outer token while the render's second step may still hold the queue.
      const opening = fetch(url, {
        headers: { [INTERNAL_HEADER]: TOKEN, cookie: `${SESSION_COOKIE}=${session}` },
        signal: AbortSignal.timeout(EVENT_DEADLINE_MS),
      });
      // The real HTTP request has entered watch, which queues behind the held deferred step.
      await entered.promise;
      holds.release('parts');
      const completed = partsOf(await outer.parts);

      expect(outer.frame.deferred).toBe(true);
      expect(JSON.stringify(outer.tree)).not.toContain(seeded);

      const whole = completed.frame;

      expect({
        deferred: whole.deferred,
        outerView: outer.frame.view,
        sameRevision: outer.frame.revision === whole.revision,
        subscriptionChanged: whole.subscription !== subscription,
        wholeView: whole.view,
      }).toStrictEqual({
        deferred: undefined,
        outerView: {},
        sameRevision: true,
        subscriptionChanged: true,
        wholeView: {},
      });
      expect(JSON.stringify(completed.parts)).toContain(seeded);

      const response = await opening;
      const events = readEvents(response);

      expect(response.status).toBe(200);
      // The stream's own render as it opens is the whole one: the completed frame's digest.
      await expect(events.next()).resolves.toStrictEqual({
        data: { frame: { digest: whole.digest, revision: whole.revision } },
        event: 'frame',
      });

      // Only the deferred child reads this table: its commit must wake the stream opened above.
      await engine.operate(session, {
        args: [],
        build: BUILD,
        module: 'notes',
        name: 'write',
        operationId: 'op-child-only',
      });
      const changed = await events.next();
      const view = await engine.view(session, { subscription, view: {} });

      expect({
        changed,
        newer: view.frame.revision > whole.revision,
        streams: app.streams(),
        tree: JSON.stringify(view.tree),
      }).toStrictEqual({
        changed: {
          data: { frame: { digest: view.frame.digest, revision: view.frame.revision } },
          event: 'frame',
        },
        newer: true,
        streams: 1,
        tree: expect.stringContaining('After'),
      });

      await events.cancel();
    },
    TEST_TIMEOUT_MS,
  );
});
