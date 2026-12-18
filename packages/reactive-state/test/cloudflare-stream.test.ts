import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AssertedSession } from '../src/asserted.ts';
import { refusal } from '../src/authority/errors.ts';
import { createAuthorityServer, type Engine } from '../src/authority/index.ts';
import type { Watched } from '../src/authority/model.ts';
import { nodeSql } from '../src/authority/node-sql.ts';
import { PersonalNotices } from '../src/authority/personal-notices.ts';
import { ASSERTED } from '../src/authority/sessions.ts';
import { MAX_STREAMS_PER_SESSION } from '../src/authority/stream-admission.ts';
import { nextTurn } from '../src/authority/turns.ts';
import { httpClient } from '../src/client/index.ts';
import { EventStreams } from '../src/cloudflare/stream.ts';
import type { Result, RootRequest } from '../src/program.ts';
import { type EventReader, readEvents } from './support/event-stream.ts';
import {
  failingSql,
  heard,
  noticeFaults,
  noticeSaid,
  OPENING_MARK,
  uncaught,
} from './support/notices.ts';
import {
  asserted,
  note,
  openedOf,
  type Opened as PersonalOpened,
  START as OPENED_AT,
} from './support/personal-views.ts';
import { pipedReader } from './support/piped-reader.ts';
import { opened as openedEngine } from './support/todo-app/engine.ts';
import { BUILD } from './support/todo-app/programs.ts';

const START = 1_000_000;
const LIFETIME_MS = 60_000;
const PAGE: RootRequest = {
  build: BUILD,
  component: 'components/project',
  props: { filter: 'all', projectId: 'p1', selectedId: 't1' },
};

interface Opened {
  readonly engine: Engine;
  readonly session: AssertedSession;
  readonly events: EventReader;
  readonly streams: EventStreams;
  readonly cleanups: Set<() => void>;
  readonly setTime: (now: number) => void;
}

/** An asserted stream on the same explicit clock as its real authority. */
async function open(
  options: { readonly expiryLagMs?: number; readonly lifetimeMs?: number } = {},
): Promise<Opened> {
  let now = START;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const engine = await openedEngine({ clock: () => now, sessions: 'asserted' });
  const cleanups = new Set<() => void>();
  const cancellations = new Set<() => Promise<void>>();
  onTestFinished(async () => {
    try {
      for (const cleanup of cleanups) cleanup();
      for (const cancel of cancellations) await cancel();
    } finally {
      try {
        await engine.close();
      } finally {
        clock.mockRestore();
      }
    }
  });
  const session = {
    expires: START + (options.lifetimeMs ?? LIFETIME_MS),
    id: 'stream',
    user: 'alice',
  };
  const rendered = await engine.render(session, PAGE);
  const expiresIn = engine.expiresIn.bind(engine);
  const expiry = vi.spyOn(engine, 'expiresIn').mockImplementationOnce(async (presented, token) => {
    const remaining = await expiresIn(presented, token);
    now += options.expiryLagMs ?? 0;
    return remaining;
  });
  cleanups.add(() => {
    expiry.mockRestore();
  });
  const streams = new EventStreams(engine);
  const events = readEvents(new Response(await streams.open(session, rendered.frame.subscription)));
  cancellations.add(async () => {
    await events.cancel();
  });

  // An asserted session's stream says the user's mark as it opens, before what a row waits for.
  await expect(events.next()).resolves.toStrictEqual(OPENING_MARK);

  return {
    cleanups,
    engine,
    events,
    session,
    setTime: (time) => {
      now = time;
    },
    streams,
  };
}

/** The next watch held before its read, after its read, or before a refusal. */
function holdWatch(opened: Opened, answer: 'live' | 'captured' | Error) {
  const entered = Promise.withResolvers<undefined>();
  const held = Promise.withResolvers<undefined>();
  const watch = opened.engine.watch.bind(opened.engine);
  const spy = vi
    .spyOn(opened.engine, 'watch')
    .mockImplementationOnce(async (session, subscription) => {
      let captured: Watched | undefined;
      if (answer === 'captured') captured = await watch(session, subscription);
      entered.resolve(undefined);
      await held.promise;
      if (answer instanceof Error) throw answer;
      return captured ?? watch(session, subscription);
    });
  opened.cleanups.add(() => {
    held.resolve(undefined);
    spy.mockRestore();
  });
  return {
    entered: entered.promise,
    resume: () => {
      held.resolve(undefined);
    },
  };
}

/** A real commit to records the project's root read. */
async function change(opened: Opened): Promise<void> {
  await opened.engine.operate(opened.session, {
    args: [{ json: 'p1' }],
    build: BUILD,
    module: 'actions/todos',
    name: 'completeProject',
    operationId: 'complete-project',
  });
}

/** The end of the stream and the release of its following. */
async function closed(opened: Opened): Promise<void> {
  await expect(opened.events.next()).rejects.toThrow('The event stream ended.');
  expect(opened.streams.size).toBe(0);
}

describe('asserted streams across a pending watch', () => {
  it('renews when a pending watch reads the session at its exact absolute expiry', async () => {
    const opened = await open();
    const held = holdWatch(opened, 'live');
    const next = opened.events.next();
    await change(opened);
    await held.entered;
    opened.setTime(opened.session.expires);
    held.resume();

    await expect(next).resolves.toStrictEqual({ data: {}, event: 'renew' });

    await closed(opened);
  });

  it.each([
    { timing: 'an immediate expiry result', expiryLagMs: 0 },
    { timing: 'a delayed expiry result', expiryLagMs: 1 },
  ])('renews instead of sending a completed render with $timing', async ({ expiryLagMs }) => {
    const opened = await open({ expiryLagMs });
    const held = holdWatch(opened, 'captured');
    const next = opened.events.next();
    await change(opened);
    await held.entered;
    opened.setTime(opened.session.expires);
    held.resume();

    await expect(next).resolves.toStrictEqual({ data: {}, event: 'renew' });

    await closed(opened);
  });

  it('renews at the reassertion deadline even while its asserted session still lasts', async () => {
    const opened = await open({ lifetimeMs: ASSERTED.reassertMs * 2 });
    const held = holdWatch(opened, 'captured');
    const next = opened.events.next();
    await change(opened);
    await held.entered;
    opened.setTime(START + ASSERTED.reassertMs);
    held.resume();

    await expect(next).resolves.toStrictEqual({ data: {}, event: 'renew' });

    await closed(opened);
  });

  it('revokes a session whose key is ended before its expiry', async () => {
    const opened = await open();
    const next = opened.events.next();
    await opened.engine.endSession(opened.session.id);

    await expect(next).resolves.toStrictEqual({
      data: { code: 'UNAUTHENTICATED', error: 'Sign in first.', revision: expect.any(Number) },
      event: 'revoked',
    });

    await closed(opened);
  });

  it('renews a forbidden refusal once the session expires during the watch', async () => {
    const opened = await open();
    const held = holdWatch(opened, refusal(403, 'FORBIDDEN', 'Wrong subscription.'));
    const next = opened.events.next();
    await change(opened);
    await held.entered;
    opened.setTime(opened.session.expires);
    held.resume();

    await expect(next).resolves.toStrictEqual({ data: {}, event: 'renew' });

    await closed(opened);
  });

  it('retains a forbidden refusal while the session still lasts', async () => {
    const opened = await open();
    const held = holdWatch(opened, refusal(403, 'FORBIDDEN', 'Wrong subscription.'));
    const next = opened.events.next();
    await change(opened);
    await held.entered;
    held.resume();

    await expect(next).resolves.toStrictEqual({
      data: { code: 'FORBIDDEN', error: 'Wrong subscription.', revision: expect.any(Number) },
      event: 'revoked',
    });

    await closed(opened);
  });

  it.each([
    { kind: 'an application fault', error: new Error('broken') },
    { kind: 'a build mismatch', error: refusal(409, 'BUILD_MISMATCH', 'Reload the page.') },
  ])('ends without an event for $kind even after expiry', async ({ error }) => {
    const opened = await open();
    const held = holdWatch(opened, error);
    const next = opened.events.next();
    await change(opened);
    await held.entered;
    opened.setTime(opened.session.expires);
    held.resume();

    await expect(next).rejects.toThrow('The event stream ended.');
    expect(opened.streams.size).toBe(0);
  });
});

const HEARTBEAT = ': heartbeat\n\n';

/** A result's value; a refusal fails the test with what the authority said. */
function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`${String(result.status)} ${result.code}: ${result.message}`);
  }
  return result.value;
}

/** The notices in what a stream said, each as its text. */
function noticesIn(taken: readonly string[]): readonly string[] {
  return taken
    .join('')
    .split('\n\n')
    .filter((block) => block.startsWith('event: notice\n'))
    .map((block) => `${block}\n\n`);
}

/** A reader of a stream's chunks, each as text, cancelled as the test ends. */
interface Chunks {
  /**
   * The next chunk; `'ended'` where the stream ended, and `'waiting'` where none came within a
   * thousand turns of the event loop — milliseconds, well short of a heartbeat's interval.
   */
  readonly next: () => Promise<string>;
}

function chunksOf(stream: ReadableStream<Uint8Array>): Chunks {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  onTestFinished(async () => {
    await reader.cancel();
  });
  let pending: Promise<ReadableStreamReadResult<Uint8Array>> | undefined;
  return {
    next: async () => {
      pending ??= reader.read();
      const read = pending;
      for (let turns = 0; turns < 1000; turns += 1) {
        const came = await Promise.race([read, nextTurn()]);
        if (came !== undefined) {
          pending = undefined;
          return came.done ? 'ended' : decoder.decode(came.value);
        }
      }
      return 'waiting';
    },
  };
}

/** Ends Alice's session `k-alice`, as the application's server does at its sign-out. */
async function endedKey({ engine }: PersonalOpened): Promise<void> {
  await engine.endSession('k-alice');
}

/**
 * Carries the authority's clock past Alice's session's expiry, a minute on, and commits what the
 * page's root read, which its stream renders for: refused.
 */
async function pastExpiry({ advance, operate }: PersonalOpened): Promise<void> {
  advance(61_000);
  await operate(asserted('bob'), 'write', 'b', 'B2');
}

/** Settles once what the engine's queue holds now has run: a stream's render a commit woke too. */
async function settled(engine: { readonly stats: () => Promise<unknown> }): Promise<void> {
  for (let turns = 0; turns < 10; turns += 1) {
    await nextTurn();
  }
  await engine.stats();
}

describe('the notices of the Durable Object’s stream', () => {
  it('are said in the same text as the Node authority’s stream says them', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const server = await createAuthorityServer({ engine, internalToken: 'test-token' });
    onTestFinished(async () => {
      await server.close();
    });
    const alice = asserted();
    const other = await kept(alice, note, { id: 'a' });
    const page = await kept(alice, note, { id: 'b' });
    const client = httpClient({ token: 'test-token', url: server.url });
    const overHttp = pipedReader(valueOf(await client.events(alice, page.frame.subscription)));
    const object = pipedReader(await new EventStreams(engine).open(alice, page.frame.subscription));
    onTestFinished(async () => {
      await Promise.all([overHttp.stop(), object.stop()]);
    });

    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    await vi.waitFor(() => {
      expect(
        [noticesIn(overHttp.taken), noticesIn(object.taken)].map((each) => each.length),
      ).toStrictEqual([2, 2]);
    });

    expect(noticesIn(object.taken)).toStrictEqual(noticesIn(overHttp.taken));
    expect(noticesIn(object.taken)[1]).toContain(`"rootKey":"${other.frame.rootKey}"`);
  });

  it('leaves the heartbeat an interval after a notice', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    await kept(alice, note, { id: 'a' });
    const page = await kept(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const reader = pipedReader(
      await new EventStreams(engine, 1000).open(alice, page.frame.subscription),
    );
    onTestFinished(async () => {
      await reader.stop();
    });
    await reader.opened;
    await vi.advanceTimersByTimeAsync(600);

    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    await vi.waitFor(() => {
      expect(noticesIn(reader.taken)).toHaveLength(2);
    });
    const noticed = [...reader.taken];
    // Past the heartbeat due at 1000 before the notice, and short of 1600, an interval after it.
    await vi.advanceTimersByTimeAsync(900);
    const beforeDue = [...reader.taken];
    await vi.advanceTimersByTimeAsync(200);

    expect(noticed).toStrictEqual([
      ': open\n\n',
      noticeSaid(listened.opened),
      noticeSaid(listened.notices[0] ?? listened.opened),
    ]);
    expect(listened.notices).toHaveLength(1);
    expect(beforeDue).toStrictEqual(noticed);
    expect(reader.taken).toStrictEqual([...noticed, HEARTBEAT]);
  });

  it('drops the notices a reader has yet to take, and says a bare one at the next pull', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    const page = await kept(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const stream = await new EventStreams(engine).open(alice, page.frame.subscription);
    const reader = stream.getReader();
    onTestFinished(async () => {
      await reader.cancel();
    });
    const decoder = new TextDecoder();

    // Nothing is read: the opening and its bare notice wait for the reader.
    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);
    await operate(bob, 'write', 'a', 'A3');
    // The pump's next evaluation, no sooner than its period, 50 ms, after the last began.
    await elapse(50);
    const read: string[] = [];
    for (let each = 0; each < 3; each += 1) {
      read.push(decoder.decode((await reader.read()).value));
    }

    expect(listened.notices.map((notice) => notice.seq)).toStrictEqual([1, 2]);
    expect(read).toStrictEqual([
      ': open\n\n',
      noticeSaid(listened.opened),
      noticeSaid({ life: listened.opened.life, revision: engine.revision(), changed: 2, seq: 2 }),
    ]);
  });

  it('says the bare notice owed a reader that paused in the idle pull next as it reads on, with no heartbeat’s wait', async () => {
    const { elapse, engine, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const chunks = chunksOf(await new EventStreams(engine).open(alice, page.frame.subscription));
    // Read: the stream waits in its idle pull, and the reader pauses there.
    const opening = [await chunks.next(), await chunks.next()];

    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);
    await operate(bob, 'write', 'a', 'A3');
    await elapse(50);
    const resumed = [await chunks.next(), await chunks.next()];

    expect(opening).toStrictEqual([': open\n\n', noticeSaid(listened.opened)]);
    expect(listened.notices.map((notice) => notice.seq)).toStrictEqual([1, 2]);
    expect(resumed).toStrictEqual([
      noticeSaid(listened.notices[0] ?? listened.opened),
      noticeSaid({
        ...listened.opened,
        revision: listened.notices[1]?.revision ?? 0,
        changed: 2,
        seq: 2,
      }),
    ]);
  });

  it('says the bare notice owed a reader before the frame due as it reads on', async () => {
    const { elapse, engine, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    // A page of a root kept for no one: its stream's renders are taken as no view.
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const chunks = chunksOf(await new EventStreams(engine).open(alice, page.frame.subscription));
    const opening = [await chunks.next(), await chunks.next()];
    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);
    await operate(bob, 'write', 'a', 'A3');
    await elapse(50);

    // A commit the page's root read: a frame is due as the reader reads on.
    await operate(bob, 'write', 'b', 'B2');
    await settled(engine);
    const resumed = [await chunks.next(), await chunks.next(), await chunks.next()];

    expect(opening).toStrictEqual([': open\n\n', noticeSaid(listened.opened)]);
    // The bare one of the notice dropped: its count and its revision.
    expect(resumed.slice(0, 2)).toStrictEqual([
      noticeSaid(listened.notices[0] ?? listened.opened),
      noticeSaid({
        ...listened.opened,
        revision: listened.notices[1]?.revision ?? 0,
        changed: 2,
        seq: 2,
      }),
    ]);
    expect(resumed[2]).toMatch(/^event: frame\n/u);
  });

  it('says the bare notice owed a reader before the frame of a render under way as the notices came', async () => {
    const { elapse, engine, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const chunks = chunksOf(await new EventStreams(engine).open(alice, page.frame.subscription));
    const opening = [await chunks.next(), await chunks.next()];
    // The stream's next render waits, before the engine renders, until the test lets it on.
    const entered = Promise.withResolvers<undefined>();
    const held = Promise.withResolvers<undefined>();
    const watch = engine.watch.bind(engine);
    const spy = vi.spyOn(engine, 'watch').mockImplementationOnce(async (session, subscription) => {
      entered.resolve(undefined);
      await held.promise;
      return watch(session, subscription);
    });
    onTestFinished(() => {
      held.resolve(undefined);
      spy.mockRestore();
    });
    await operate(bob, 'write', 'b', 'B2');
    await entered.promise;

    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);
    await operate(bob, 'write', 'a', 'A3');
    await elapse(50);
    held.resolve(undefined);
    await settled(engine);
    const resumed = [await chunks.next(), await chunks.next(), await chunks.next()];

    expect(opening).toStrictEqual([': open\n\n', noticeSaid(listened.opened)]);
    expect(resumed.slice(0, 2)).toStrictEqual([
      noticeSaid(listened.notices[0] ?? listened.opened),
      noticeSaid({
        ...listened.opened,
        revision: listened.notices[1]?.revision ?? 0,
        changed: 2,
        seq: 2,
      }),
    ]);
    expect(resumed[2]).toMatch(/^event: frame\n/u);
  });

  it('says the bare notice owed a reader that resumes as a render is under way as that render settles, before its frame', async () => {
    const { elapse, engine, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const chunks = chunksOf(await new EventStreams(engine).open(alice, page.frame.subscription));
    await chunks.next();
    await chunks.next();
    // The stream's next render waits, before the engine renders, until the test lets it on.
    const entered = Promise.withResolvers<undefined>();
    const held = Promise.withResolvers<undefined>();
    const watch = engine.watch.bind(engine);
    const spy = vi.spyOn(engine, 'watch').mockImplementationOnce(async (session, subscription) => {
      entered.resolve(undefined);
      await held.promise;
      return watch(session, subscription);
    });
    onTestFinished(() => {
      held.resolve(undefined);
      spy.mockRestore();
    });
    await operate(bob, 'write', 'b', 'B2');
    await entered.promise;
    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);
    await operate(bob, 'write', 'a', 'A3');
    await elapse(50);

    // The reader resumes as the render is under way: it takes the first notice, and the one owed
    // waits for the render, whose pull the stream pulls again for once it settles.
    const resumed = await chunks.next();
    const whileRendering = await chunks.next();
    held.resolve(undefined);
    await settled(engine);
    const afterRender = [await chunks.next(), await chunks.next()];

    expect(resumed).toBe(noticeSaid(listened.notices[0] ?? listened.opened));
    expect(whileRendering).toBe('waiting');
    expect(afterRender[0]).toBe(
      noticeSaid({
        ...listened.opened,
        revision: listened.notices[1]?.revision ?? 0,
        changed: 2,
        seq: 2,
      }),
    );
    expect(afterRender[1]).toMatch(/^event: frame\n/u);
  });

  it.each([
    { end: endedKey, id: 'its key ended', said: /^event: revoked\n/u, saying: 'revoked' },
    { end: pastExpiry, id: 'past its expiry', said: /^event: renew\n/u, saying: 'renew' },
  ] as const)(
    'discards the bare notice owed a reader whose session lasts no more — $id — and says `$saying`',
    async ({ end, said }) => {
      const opened = await openedOf();
      const { elapse, engine, fresh, kept, operate } = opened;
      // Its expiry a minute on by the authority's clock: the stream's own, of this isolate's, later.
      const alice = asserted('alice', 'k-alice', OPENED_AT + 60_000);
      await kept(alice, note, { id: 'a' });
      const page = await fresh(alice, note, { id: 'b' });
      const listened = heard(engine, alice);
      const chunks = chunksOf(await new EventStreams(engine).open(alice, page.frame.subscription));
      // Nothing is read: the opening and its bare notice wait for the reader, and a notice is owed.
      await operate(asserted('bob'), 'write', 'a', 'A2');
      await elapse(10);

      await end(opened);
      await settled(engine);
      const resumed = [await chunks.next(), await chunks.next(), await chunks.next()];

      expect(listened.notices.map((notice) => notice.seq)).toStrictEqual([1]);
      expect(resumed.slice(0, 2)).toStrictEqual([': open\n\n', noticeSaid(listened.opened)]);
      expect(resumed[2]).toMatch(said);
      await expect(chunks.next()).resolves.toBe('ended');
    },
  );

  it('says the bare notice owed a reader next as it takes the heartbeat a stream at its session’s cap was written', async () => {
    const { elapse, engine, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    await kept(alice, note, { id: 'a' });
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const streams = new EventStreams(engine);
    const readers: Chunks[] = [];
    for (let each = 0; each < MAX_STREAMS_PER_SESSION; each += 1) {
      const chunks = chunksOf(await streams.open(alice, page.frame.subscription));
      // The opening, read: each stream waits in its idle pull.
      await chunks.next();
      await chunks.next();
      readers.push(chunks);
    }

    // One past the cap: each of the session's streams is written a heartbeat, which nobody reads.
    await expect(streams.open(alice, page.frame.subscription)).rejects.toMatchObject({
      status: 429,
    });

    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    const [first] = readers;
    const resumed = [await first?.next(), await first?.next()];

    expect(listened.notices.map((notice) => notice.seq)).toStrictEqual([1]);
    expect(resumed).toStrictEqual([
      ': heartbeat\n\n',
      noticeSaid({
        ...listened.opened,
        revision: listened.notices[0]?.revision ?? 0,
        changed: 1,
        seq: 1,
      }),
    ]);
  });

  it('pays nothing at the pull where it could not verify the session, throwing nothing, and pays the owed notice at the next occasion', async () => {
    const thrown = uncaught();
    const faults = noticeFaults();
    const { driver, failing } = failingSql(nodeSql(':memory:'));
    const { elapse, engine, fresh, kept, operate } = await openedOf({ sql: driver });
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'f' });
    await kept(alice, note, { id: 'g' });
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const chunks = chunksOf(await new EventStreams(engine).open(alice, page.frame.subscription));
    // Nothing is read: the opening and its bare notice wait for the reader, and a notice is owed.
    await operate(bob, 'write', 'f', 'F2');
    await elapse(10);
    failing.push(/FROM ended/u);

    const opening = [await chunks.next(), await chunks.next()];
    // The pull that begins as the reader takes them could not verify the session: it says nothing.
    const atPull = await chunks.next();
    failing.length = 0;
    await operate(bob, 'write', 'g', 'G2');
    await elapse(50);
    const resumed = [await chunks.next(), await chunks.next()];

    expect({ atPull, faults: faults(), thrown }).toStrictEqual({
      atPull: 'waiting',
      faults: [expect.stringContaining('could not read')],
      thrown: [],
    });
    expect(opening).toStrictEqual([': open\n\n', noticeSaid(listened.opened)]);

    const [first, second] = listened.notices;

    expect(resumed).toStrictEqual([
      noticeSaid({ ...listened.opened, revision: first?.revision ?? 0, changed: 1, seq: 1 }),
      noticeSaid(second ?? listened.opened),
    ]);
  });

  it('unregisters its listener as it ends', async () => {
    const { engine, kept } = await openedOf();
    const alice = asserted();
    const page = await kept(alice, note, { id: 'b' });
    const listen = vi.spyOn(PersonalNotices.prototype, 'listen');
    onTestFinished(() => {
      listen.mockRestore();
    });

    const stream = await new EventStreams(engine).open(alice, page.frame.subscription);
    const [registered] = listen.mock.results;
    const stop = vi.spyOn(
      registered?.type === 'return' ? registered.value : { stop: vi.fn() },
      'stop',
    );
    const before = stop.mock.calls.length;
    await stream.cancel();

    expect({ after: stop.mock.calls.length, before }).toStrictEqual({ after: 1, before: 0 });
  });
});
