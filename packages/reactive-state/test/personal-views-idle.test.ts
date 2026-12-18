import { describe, expect, it } from 'vitest';

import type { ExternalChanges } from '../src/authority/external.ts';
import { nextTurn } from '../src/authority/turns.ts';
import { asserted, counted, shown, START } from './support/personal-views.ts';
import {
  type Application,
  application,
  databaseFile,
  engineOf,
  type StoreEngine,
} from './support/store-views.ts';

/**
 * Following a store's log while nobody reads it (`ExternalTail`, `PersonalJobs.following`): while a
 * kept view that read a table through a store is of a user seen within the day, the logs are read
 * every 15 s once nothing holds them at the streams' pace — a change is committed at the next read,
 * which marks the views it changes and has the pump evaluate them, with no request — and the
 * streams' pace comes back at once with a stream or a kept view's answer. It stops a day after the
 * last sight of the last such user, and resumes after a start only of such a user's view. The shared
 * children are let go of as they were whenever nothing holds the streams' pace, so that a view the
 * pump evaluates then is as current as its own evaluation.
 */

/** The logs' interval of these suites: a second, as of an authority told none. */
const STREAM_MS = 1000;
/** How often the logs are read while nobody reads them. */
const IDLE_MS = 15_000;
/** How long a use holds the logs at the streams' pace: the memo's 30 s. */
const WARM_MS = 30_000;
/** How long a user is seen of: the pump's window, a day (`RECENT_MS`). */
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** The pump's debounce of a user not seen within five minutes. */
const UNSEEN_MS = 2000;

const KEYS = ['personalAnswers', 'personalReads', 'renders'] as const;

/**
 * Waits for the next read a render's turn sets: the turn ends after its answer, and the read is set
 * a turn of the event loop after that (`refreshLater`).
 */
async function turnsAfter(): Promise<void> {
  await nextTurn();
  await nextTurn();
}

/**
 * Lets the 30 s of the last use go by, the logs read at the streams' pace meanwhile, once the turn
 * of the render before has set the next read: the reads counted from then on.
 */
async function left(store: StoreEngine, app: Application): Promise<void> {
  await turnsAfter();
  await store.elapse(WARM_MS + STREAM_MS);
  app.reads.count = 0;
}

/**
 * Moves the clock on to the timer due first — of no job of the pump's, the next read — and runs it:
 * at once, of one due already, as the clock moved on past it.
 */
async function untilNext(store: StoreEngine): Promise<void> {
  const [next] = store.timers.delays();
  await store.elapse(Math.max(0, next ?? IDLE_MS));
}

/** A page of the log that tells of a gap past every entry, once: the next is the log's own again. */
function gapOnce(app: Application): void {
  app.reads.page = (page: ExternalChanges): ExternalChanges => {
    app.reads.page = undefined;
    return { ...page, floor: page.head + 1 };
  };
}

describe('a kept view of a store’s table while nobody reads', () => {
  it('has the logs read every 15 s, and a change committed at the next read: the view marked and evaluated with no request', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    await store.kept(asserted(), 'one');
    await left(store, app);
    const before = await store.stats();

    await untilNext(store);
    const first = app.reads.count;
    await store.elapse(IDLE_MS - 1);
    const within = app.reads.count;
    await store.write('one', 'written by bob');
    await store.elapse(1);
    const read = await store.stats();
    // The pump's debounce of a user seen within five minutes.
    await store.elapse(10);
    const after = await store.stats();

    expect({ first, read: app.reads.count, within }).toStrictEqual({
      first: 1,
      read: 2,
      within: 1,
    });
    expect(
      counted(before, read, [
        'personalDirtied',
        'personalIdleChanges',
        'personalIdleReads',
        'personalPumped',
      ]),
    ).toStrictEqual({
      personalDirtied: 1,
      personalIdleChanges: 1,
      personalIdleReads: 2,
      personalPumped: 0,
    });
    expect(counted(read, after, ['personalPumped', 'renders'])).toStrictEqual({
      personalPumped: 1,
      renders: 1,
    });
  });

  it('reads at once as a stream opens during an idle wait, at the streams’ pace while it is open, and at the idle pace once it closed', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    await store.kept(asserted(), 'one');
    await left(store, app);
    await untilNext(store);
    // Five seconds into the wait for the next idle read, ten before it.
    await store.elapse(5000);
    app.reads.count = 0;

    const release = store.engine.following();
    await store.elapse(STREAM_MS);
    const open = app.reads.count;
    release();
    await store.elapse(IDLE_MS - 1);
    const closed = app.reads.count;
    await store.elapse(1);

    // At once, a stream's interval past the last read; and a second on.
    expect({ closed, idle: app.reads.count, open }).toStrictEqual({ closed: 2, idle: 3, open: 2 });
  });

  it.each([
    ['ten minutes', async (store: StoreEngine) => store.elapse(10 * MINUTE_MS)],
    ['an hour', async (store: StoreEngine) => store.elapse(HOUR_MS)],
    // The reads every 15 s of the 23 hours find the log as it was: the clock moves on past them.
    [
      '23 hours',
      async (store: StoreEngine) => {
        store.advance(23 * HOUR_MS);
        await Promise.resolve();
      },
    ],
  ])(
    'answers the reader back %s after another user’s write the pump evaluated: one read, no evaluation, the new content; then the streams’ pace for 30 s',
    async (_, away) => {
      const app = await application();
      const store = await engineOf(app, undefined, STREAM_MS);
      await store.kept(asserted(), 'one');
      await left(store, app);
      // Another user's write, which the next idle read marks, and the pump evaluates behind it.
      await store.write('one', 'written by bob');
      await untilNext(store);
      await store.elapse(UNSEEN_MS);
      const pumped = await store.stats();
      await away(store);
      // Five seconds past an idle read: past two intervals of it, so the answer reads the log once.
      await store.elapse(5000);
      app.reads.count = 0;

      const back = await store.kept(
        asserted('alice', 'k-alice-back', store.clock.now + HOUR_MS),
        'one',
      );
      const after = await store.stats();
      const answered = app.reads.count;
      await turnsAfter();
      await store.elapse(WARM_MS);
      const warm = app.reads.count;
      await store.elapse(IDLE_MS);

      expect(pumped.personalPumped).toBe(1);
      expect(shown(back)).toContain('alice: written by bob');
      expect(counted(pumped, after, KEYS)).toStrictEqual({
        personalAnswers: 1,
        personalReads: 1,
        renders: 0,
      });
      // The answer's own read; one each second for the 30 s of the use; then one in 15 s.
      expect({ answered, idle: app.reads.count - warm, warm }).toStrictEqual({
        answered: 1,
        idle: 1,
        warm: 30,
      });
    },
  );

  it('evaluates a reader’s view a day after the pump evaluated it, reading no log first, as no read lets it be answered', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    await store.kept(asserted(), 'one');
    await left(store, app);
    await store.write('one', 'written by bob');
    await untilNext(store);
    await store.elapse(10);
    store.advance(DAY_MS);
    const before = await store.stats();

    const back = await store.kept(
      asserted('alice', 'k-alice-back', store.clock.now + HOUR_MS),
      'one',
    );

    expect(shown(back)).toContain('alice: written by bob');
    expect(counted(before, await store.stats(), KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalReads: 0,
      renders: 1,
    });
  });
});

describe('the end of following while nobody reads', () => {
  it('reads until a day after the last sight of the user, then arms nothing; the user back starts it again', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    await store.kept(asserted(), 'one');
    await left(store, app);
    // A minute and a half before the day ends: the reads go on to it, every 15 s.
    store.advance(DAY_MS - 2 * MINUTE_MS);
    await store.elapse(3 * MINUTE_MS);
    const lastDay = app.reads.count;
    const armed = store.timers.delays();
    await store.elapse(10 * MINUTE_MS);
    const after = app.reads.count;

    store.advance(HOUR_MS);
    await store.kept(asserted('alice', 'k-alice-back', store.clock.now + HOUR_MS), 'one');
    await turnsAfter();
    app.reads.count = 0;
    await store.elapse(WARM_MS + IDLE_MS);

    expect({ after, armed, lastDay }).toStrictEqual({ after: 6, armed: [], lastDay: 6 });
    expect(app.reads.count).toBeGreaterThan(0);
    expect(store.timers.delays()).toHaveLength(1);
  });

  it('follows for a day from a sight of the user by a session alone, of no view used', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    await store.kept(asserted(), 'one');
    await left(store, app);
    store.advance(23 * HOUR_MS);
    // A call of the user's that resolves a session of theirs and uses no view.
    await store.engine.session(asserted('alice', 'k-alice-later', store.clock.now + HOUR_MS));
    // Past a day of the view's use, within one of the session's sight.
    store.advance(HOUR_MS + MINUTE_MS);
    app.reads.count = 0;

    await store.elapse(IDLE_MS);

    expect(app.reads.count).toBeGreaterThan(0);
  });

  it('stops a day after the user was last seen, though a store changing every hour has the pump evaluate the views all the while', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    await store.kept(asserted(), 'one');
    await left(store, app);
    for (let hour = 1; hour < 24; hour += 1) {
      store.advance(START + hour * HOUR_MS - store.clock.now);
      await store.write('one', `hour ${String(hour)}`);
      // The next read marks the view, and the pump evaluates it five minutes on.
      await untilNext(store);
      await store.elapse(5 * MINUTE_MS + 1000);
    }
    const pumped = await store.stats();
    store.advance(START + DAY_MS + 10 * MINUTE_MS - store.clock.now);
    await store.write('one', 'past the day');
    app.reads.count = 0;

    await store.elapse(15 * MINUTE_MS);

    expect(pumped.personalPumped).toBe(23);
    expect({ armed: store.timers.delays(), reads: app.reads.count }).toStrictEqual({
      armed: [],
      reads: 0,
    });
  });

  it.each([
    ['used two hours before', 2 * HOUR_MS, { armed: 1, reads: 1 }],
    ['used two days before (pin)', 2 * DAY_MS, { armed: 0, reads: 0 }],
  ])(
    'after a start, follows the log of a view %s as the window says',
    async (_, away, expected) => {
      const app = await application();
      const filename = await databaseFile();
      const clock = { now: START };
      const first = await engineOf(app, { clock, filename }, STREAM_MS);
      await first.engine.poke();
      await first.kept(asserted(), 'one');
      await first.engine.close();
      clock.now += away;

      const second = await engineOf(app, { clock, filename }, STREAM_MS);
      // The read the start has set, of no request.
      await turnsAfter();
      const armed = second.timers.delays().length;
      await second.elapse(IDLE_MS);

      expect({ armed, reads: app.reads.count }).toStrictEqual(expected);
    },
  );

  it('follows, after a start, from the user’s latest use of any view: a view of no store’s used after the store’s', async () => {
    const app = await application();
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await engineOf(app, { clock, filename }, STREAM_MS);
    await first.engine.poke();
    await first.kept(asserted(), 'one');
    first.advance(DAY_MS);
    // A view of no table read through a store, used a day after the store's.
    await first.keptOf(
      asserted('alice', 'k-alice-later', clock.now + HOUR_MS),
      'components/plain',
      'x',
    );
    await first.engine.close();
    clock.now += HOUR_MS;

    const second = await engineOf(app, { clock, filename }, STREAM_MS);
    await turnsAfter();
    const armed = second.timers.delays().length;
    await second.elapse(IDLE_MS);

    expect({ armed, reads: app.reads.count }).toStrictEqual({ armed: 1, reads: 1 });
  });

  it('follows nothing while nobody reads of a kept view that read no table through a store (pin)', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    await store.keptOf(asserted(), 'components/plain', 'one');
    await turnsAfter();

    await store.elapse(WARM_MS + 2 * IDLE_MS);

    expect((await store.stats()).personalViews).toBe(1);
    expect({ armed: store.timers.delays(), reads: app.reads.count }).toStrictEqual({
      armed: [],
      reads: 0,
    });
  });
});

describe('what an idle read marks', () => {
  it('lets go of the shared children as nothing holds the streams’ pace: the pump evaluates the child again, and the view is current of its own evaluation', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    const alice = asserted();
    await store.keptOf(alice, 'components/shared-beside', 'one');
    await left(store, app);
    // The root's own item: nothing the child read.
    await store.write('one', 'written by bob');
    await untilNext(store);
    const read = await store.stats();
    // Alice was seen within five minutes: her view is evaluated 10 ms after its mark.
    await store.elapse(10);
    const pumped = await store.stats();
    // Past two intervals of the read, within them of the evaluation.
    await store.elapse(1995);

    const back = await store.keptOf(alice, 'components/shared-beside', 'one');
    const after = await store.stats();

    expect(counted(read, pumped, ['childEvaluations', 'personalPumped'])).toStrictEqual({
      childEvaluations: 1,
      personalPumped: 1,
    });
    expect(shown(back)).toContain('alice: written by bob');
    expect(shown(back)).toContain('second');
    expect(counted(pumped, after, KEYS)).toStrictEqual({
      personalAnswers: 1,
      personalReads: 0,
      renders: 0,
    });
  });

  it('marks every view of the store at a gap, and the pump evaluates those of users seen within the day alone', async () => {
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS);
    await store.kept(asserted('carol', 'k-carol', START + 2 * DAY_MS), 'two');
    store.advance(DAY_MS + MINUTE_MS);
    const alice = asserted('alice', 'k-alice', store.clock.now + HOUR_MS);
    await store.kept(alice, 'one');
    await left(store, app);
    // An entry the gap passes over, of Alice's item.
    await store.write('one', 'written by bob');
    gapOnce(app);
    const before = await store.stats();

    await untilNext(store);
    const read = await store.stats();
    await store.elapse(MINUTE_MS);
    const after = await store.stats();

    expect(counted(before, read, ['personalDirtied', 'personalIdleChanges'])).toStrictEqual({
      personalDirtied: 2,
      personalIdleChanges: 1,
    });
    expect(counted(before, after, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
    expect(after.personalViews).toBe(2);
  });
});
