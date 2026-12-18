import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ExternalChanges } from '../src/authority/external.ts';
import { nextTurn } from '../src/authority/turns.ts';
import { asserted, counted, shown, START } from './support/personal-views.ts';
import {
  application,
  databaseFile,
  engineOf,
  EVERY_MS,
  FRESH_MS,
  holdReads,
} from './support/store-views.ts';

/**
 * The personal views of an application whose tables are read through a store (`followDrizzle`),
 * as every table of a host's application may be — in D1, of a file in D1's shape here, whose reads note no
 * clock: a view is kept, and answered of what the authority keeps, only where a read of the
 * store's log — or the view's own evaluation — began after the last hold and within two of the
 * log's intervals of now; otherwise its answer waits for such a read, a second at most, and
 * evaluates where the read failed or was late. A change the log tells of marks the views that read
 * it, a log begun anew marks every one, and a restart reads on from the place kept. An operation
 * holds every user's views to the read after it: what its own SQL wrote is shown to the reader,
 * though that read was late for its receipt.
 */

/** How many users the holds are kept of, one by one (`HOLDS.most`, `personal-fresh.ts`). */
const HOLDS_KEPT = 10_000;
/** The thirty seconds that bounded a kept view's answer before a day did. */
const THIRTY_MS = 30_000;
/** How long after its evaluation a kept view is answered at most, since: a day. */
const DAY_MS = 86_400_000;
/** A title past the 256 KiB a kept view's body holds at most. */
const BODY_OVER = 262_145;

/** How long a render that waits for the log is given before the test says it waits. */
const WAITING_MS = 50;

/** Settles with `'waiting'` a while after: what a render that waits loses a race to. */
async function aWhile(): Promise<'waiting'> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve('waiting');
    }, WAITING_MS);
  });
}

/** Keeps what the tail reports of a failed read out of the test's output, and answers it. */
function quietLog() {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {
    /* The test asserts the read's failure by what is answered. */
  });
  onTestFinished(() => {
    errors.mockRestore();
  });
  return errors;
}

const KEYS = ['personalAnswers', 'personalDirtied', 'personalReads', 'renders'] as const;

describe('a kept view of a table read through a store', () => {
  it('shows a change of the log after one read of it, and answers a view it did not touch without evaluating', async () => {
    const app = await application();
    const { advance, kept, stats, write } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    await kept(alice, 'two');
    await write('one', 'first, again');
    // Past two intervals of the last read, and of each view's evaluation: the tail is idle.
    advance(FRESH_MS + 1);
    const before = await stats();

    const one = await kept(alice, 'one');
    const between = await stats();
    const two = await kept(alice, 'two');
    const after = await stats();

    expect(app.reads.count).toBe(1);
    expect(shown(one)).toContain('alice: first, again');
    expect(counted(before, between, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 1,
      personalReads: 1,
      renders: 1,
    });
    expect(shown(two)).toContain('alice: second');
    expect(counted(between, after, KEYS)).toStrictEqual({
      personalAnswers: 1,
      personalDirtied: 0,
      personalReads: 0,
      renders: 0,
    });
  });

  it('reads the log once before it answers a view past 30 s from its evaluation, and none before it evaluates one past a day, which no read lets be answered', async () => {
    const app = await application();
    const { advance, kept, stats } = await engineOf(app);
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    await kept(alice, 'one');
    advance(THIRTY_MS);
    const before = await stats();

    const thirty = await kept(alice, 'one');
    const between = await stats();
    advance(DAY_MS);
    await kept(alice, 'one');
    const after = await stats();

    expect(app.reads.count).toBe(1);
    expect(shown(thirty)).toContain('alice: first');
    expect(counted(before, between, KEYS)).toStrictEqual({
      personalAnswers: 1,
      personalDirtied: 0,
      personalReads: 1,
      renders: 0,
    });
    expect(counted(between, after, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 0,
      personalReads: 0,
      renders: 1,
    });
  });

  it('reads nothing within two intervals of its evaluation, and the log once past them', async () => {
    const app = await application();
    const { advance, kept, stats } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    const before = await stats();

    advance(FRESH_MS);
    await kept(alice, 'one');
    const within = app.reads.count;
    advance(1);
    const past = await kept(alice, 'one');
    const after = await stats();

    expect({ past: app.reads.count, within }).toStrictEqual({ past: 1, within: 0 });
    expect(shown(past)).toContain('alice: first');
    expect(counted(before, after, KEYS)).toStrictEqual({
      personalAnswers: 2,
      personalDirtied: 0,
      personalReads: 1,
      renders: 0,
    });
  });

  it('evaluates where the read of the log fails', async () => {
    const app = await application();
    const { advance, kept, stats } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    advance(FRESH_MS + 1);
    const errors = quietLog();
    app.reads.fail = true;
    const before = await stats();

    const failed = await kept(alice, 'one');
    const after = await stats();

    expect(errors).toHaveBeenCalledWith(expect.stringContaining('The log could not be read.'));
    expect(shown(failed)).toContain('alice: first');
    expect(counted(before, after, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 0,
      personalReads: 1,
      renders: 1,
    });
  });

  it('evaluates where the read of the log takes more than a second', async () => {
    const app = await application();
    const { advance, kept, stats } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    advance(FRESH_MS + 1);
    holdReads(app.reads);
    const before = await stats();

    const late = await kept(alice, 'one');
    const after = await stats();

    expect(shown(late)).toContain('alice: first');
    expect(counted(before, after, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 0,
      personalReads: 1,
      renders: 1,
    });
  });

  it.each([
    ['a gap', (page: ExternalChanges) => ({ ...page, floor: page.head + 1 })],
    ['another epoch', (page: ExternalChanges) => ({ ...page, epoch: 'another' })],
  ])('evaluates every view that read the store after %s in the log', async (_, rewritten) => {
    const app = await application();
    const { advance, kept, stats, write } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    await kept(alice, 'two');
    // An entry the gap passes over, of the item `one`, which the view of `two` never read.
    await write('one', 'first, again');
    app.reads.page = rewritten;
    advance(FRESH_MS + 1);
    const before = await stats();

    const two = await kept(alice, 'two');
    const one = await kept(alice, 'one');
    const after = await stats();

    expect(shown(two)).toContain('alice: second');
    expect(shown(one)).toContain('alice: first, again');
    expect(counted(before, after, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 2,
      personalReads: 1,
      renders: 2,
    });
  });

  it('answers a ready view after a restart once one read of the log went on from the place kept', async () => {
    const app = await application();
    const filename = await databaseFile();
    const first = await engineOf(app);
    const alice = asserted();
    // Over a file: the first engine had none, and this one reads the log on from its place.
    const kept = await engineOf(app, { clock: first.clock, filename });
    await kept.engine.poke();
    await kept.kept(alice, 'one');
    await kept.kept(alice, 'two');
    await kept.engine.close();
    await kept.write('one', 'written while stopped');
    app.reads.count = 0;
    app.reads.since.length = 0;

    const second = await engineOf(app, { clock: first.clock, filename });
    const before = await second.stats();
    const two = await second.kept(alice, 'two');
    const between = await second.stats();
    const one = await second.kept(alice, 'one');
    const after = await second.stats();

    // Of a place kept: of none, a read asks past every entry, and takes every table for changed.
    expect(app.reads.since).toHaveLength(1);
    expect(app.reads.since[0]).toBeLessThan(Number.MAX_SAFE_INTEGER);
    expect(app.reads.count).toBe(1);
    expect(shown(two)).toContain('alice: second');
    // The read marked the view of `one`, which the write changed, and no other.
    expect(counted(before, between, KEYS)).toStrictEqual({
      personalAnswers: 1,
      personalDirtied: 1,
      personalReads: 1,
      renders: 0,
    });
    expect(shown(one)).toContain('alice: written while stopped');
    expect(counted(between, after, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 0,
      personalReads: 0,
      renders: 1,
    });
  });

  it('keeps none past the bounds a view of the authority’s tables is held to: a body over 256 KiB', async () => {
    const app = await application();
    const { kept, stats, write } = await engineOf(app);
    const alice = asserted();
    await write('one', 'x'.repeat(BODY_OVER));
    const before = await stats();

    await kept(alice, 'one');
    await kept(alice, 'one');
    const after = await stats();

    expect(counted(before, after, KEYS)).toMatchObject({ personalAnswers: 0, renders: 2 });
    expect(after.personalViews).toBe(0);
  });

  it('keeps the log read at its interval for 30 s after a kept view is answered, as a live memo entry does', async () => {
    const app = await application();
    const filename = await databaseFile();
    const clock = { now: START };
    const alice = asserted();
    const first = await engineOf(app, { clock, filename });
    await first.engine.poke();
    await first.kept(alice, 'one');
    await first.engine.close();
    app.reads.count = 0;
    // Of an authority that starts again, which holds nothing in its memo to keep the log read.
    const second = await engineOf(app, { clock, filename });
    await second.kept(alice, 'one');
    // The answer has the next read due an interval on, after its turn.
    await nextTurn();
    const answered = app.reads.count;

    second.advance(EVERY_MS);
    await second.engine.pollExternal();
    second.advance(EVERY_MS);
    await second.engine.pollExternal();
    const warm = app.reads.count;
    // 30 s after the answer, nothing keeps the log read at its interval: the idle pace holds it.
    second.advance(EVERY_MS);
    await second.engine.pollExternal();

    expect({ answered, cold: app.reads.count, warm }).toStrictEqual({
      answered: 1,
      cold: 3,
      warm: 3,
    });
  });
});

describe('a kept view that read a table through a store, as the reader asks', () => {
  it('answers a session that ended while the log was read: nothing', async () => {
    const app = await application();
    const { advance, engine, kept } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    advance(FRESH_MS + 1);
    const release = holdReads(app.reads);

    const waiting = kept(alice, 'one');
    const raced = await Promise.race([waiting, aWhile()]);
    await engine.endSession(alice.id);
    release();

    expect(raced).toBe('waiting');
    await expect(waiting).resolves.toMatchObject({ status: 'unauthenticated' });
  });

  it('is evaluated, with every other view of the user’s, once the application expires them, and another user’s is not', async () => {
    const app = await application();
    const { engine, kept, stats } = await engineOf(app);
    const alice = asserted('alice');
    const bob = asserted('bob');
    await kept(alice, 'one');
    await kept(alice, 'two');
    await kept(bob, 'two');
    const before = await stats();

    engine.expireKept({ session: alice });
    await kept(alice, 'one');
    await kept(alice, 'two');
    const between = await stats();
    await kept(bob, 'two');
    const after = await stats();

    // The first waits for the read the expiry began; the second has it behind it.
    expect(counted(before, between, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 2,
      personalReads: 1,
      renders: 2,
    });
    expect(counted(between, after, KEYS)).toMatchObject({ personalAnswers: 1, renders: 0 });
  });
});

describe('a write the application made straight to its database, then expireKept', () => {
  it('is shown by the reader’s next kept render, which waits for the log’s read, and no other user waits', async () => {
    const app = await application();
    const { engine, kept, stats, write } = await engineOf(app);
    const alice = asserted('alice');
    const bob = asserted('bob');
    await kept(alice, 'one');
    await kept(bob, 'two');
    await write('one', 'written by the application');
    const release = holdReads(app.reads);

    engine.expireKept({ session: alice });
    const before = await stats();
    const bobs = await Promise.race([kept(bob, 'two'), aWhile()]);
    const waiting = kept(alice, 'one');
    const raced = await Promise.race([waiting, aWhile()]);
    release();
    const one = await waiting;
    const after = await stats();

    expect(bobs === 'waiting' ? bobs : shown(bobs)).toContain('bob: second');
    // That she waits is the hold's; what she is shown is a pin of the memo's eviction too, which
    // has her render read the store whatever the hold: the row of a shared child, which no
    // eviction lets go of, holds the hold to it (`personal-views-external-rules.test.ts`).
    expect(raced).toBe('waiting');
    expect(shown(one)).toContain('alice: written by the application');
    expect(app.reads.count).toBe(1);
    expect(counted(before, after, KEYS)).toStrictEqual({
      personalAnswers: 1,
      personalDirtied: 0,
      personalReads: 1,
      renders: 1,
    });
  });
});

describe('a reader held by expireKept', () => {
  it('stays held through another user’s operation, until a read that began after the hold', async () => {
    const app = await application();
    const { engine, kept, operate, write } = await engineOf(app);
    const alice = asserted('alice');
    const bob = asserted('bob');
    await kept(alice, 'one');
    await write('one', 'written by the application');
    const release = holdReads(app.reads);

    engine.expireKept({ session: alice });
    // Bob's operation holds every user's views; its read is held back past its receipt.
    await operate(bob, 'two', 'written by bob');
    const waiting = kept(alice, 'one');
    const raced = await Promise.race([waiting, aWhile()]);
    release();

    // That she waits is the hold's; what she is shown is a pin of the memo's eviction too, which
    // has her render read the store whatever the hold: the row of a shared child, which no
    // eviction lets go of, holds the hold to it (`personal-views-external-rules.test.ts`).
    expect(raced).toBe('waiting');
    expect(shown(await waiting)).toContain('alice: written by the application');
  });
});

describe('the readers held past what the holds keep of each', () => {
  it('stay held, as every user is from then on, until a read began after the last hold', async () => {
    const app = await application();
    const { engine, kept, write } = await engineOf(app);
    const alice = asserted('alice');
    await kept(alice, 'one');
    await write('one', 'written by the application');
    const release = holdReads(app.reads);

    engine.expireKept({ session: alice });
    for (let user = 0; user < HOLDS_KEPT; user += 1) {
      engine.expireKept({ user: `user-${String(user)}` });
    }
    const waiting = kept(alice, 'one');
    const raced = await Promise.race([waiting, aWhile()]);
    release();

    // That she waits is the hold's; what she is shown is a pin of the memo's eviction too, which
    // has her render read the store whatever the hold: the row of a shared child, which no
    // eviction lets go of, holds the hold to it (`personal-views-external-rules.test.ts`).
    expect(raced).toBe('waiting');
    expect(shown(await waiting)).toContain('alice: written by the application');
  });
});

describe('an operation’s own write to a table read through a store', () => {
  it('is shown by the reader’s next kept render though the read after it was late for its receipt', async () => {
    const app = await application();
    const { kept, operate, stats } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    const release = holdReads(app.reads);

    // The operation's answer waits a second for the read of the log, which is held back past it.
    await operate(alice, 'one', 'written by the operation');
    const before = await stats();
    const waiting = kept(alice, 'one');
    const raced = await Promise.race([waiting, aWhile()]);
    release();
    const after = await waiting;

    expect(raced).toBe('waiting');
    expect(shown(after)).toContain('alice: written by the operation');
    expect(counted(before, await stats(), KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 1,
      personalReads: 1,
      renders: 1,
    });
  });
});
