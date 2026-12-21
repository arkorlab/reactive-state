import { describe, expect, it } from 'vitest';

import { nextTurn } from '../src/authority/turns.ts';
import { asserted, counted, shown } from './support/personal-views.ts';
import { application, engineOf, EVERY_MS, FRESH_MS, holdReads } from './support/store-views.ts';

/**
 * The pump of personal views of a table read through a store (`personal-render.ts`): a view a
 * read of the log marked is evaluated behind that read, and answered after it with no other read
 * and no evaluation; the pump's evaluation is current as of its start only where it took nothing
 * kept from before it — a view that took a rendering of the memo's waits for a read of the logs,
 * as the rule has it — and keeps the logs read at the streams' pace no longer than its reader's
 * own use did, at the idle pace after it; a user `expireKept` held is evaluated once the read the
 * hold began is done.
 */

/** Settles a while after: what a pump that waits for the log is given before the test asks it. */
async function aWhile(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  setTimeout(() => {
    resolve(undefined);
  }, 50);
  await promise;
}

describe('the pump of a kept view of a table read through a store', () => {
  it('evaluates a view the log’s read marked with no request, answered after that one read with no evaluation', async () => {
    const app = await application();
    const { elapse, engine, kept, stats, write } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    await write('one', 'first, again');
    await engine.poke();
    const read = await stats();

    await elapse(10);
    const pumped = await stats();
    const answered = await kept(alice, 'one');
    const after = await stats();

    expect(app.reads.count).toBe(1);
    expect(counted(read, pumped, ['personalPumped', 'renders'])).toStrictEqual({
      personalPumped: 1,
      renders: 1,
    });
    expect(counted(pumped, after, ['personalAnswers', 'personalReads', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      personalReads: 0,
      renders: 0,
    });
    expect(shown(answered)).toContain('alice: first, again');
  });

  it('is current as of its own evaluation where it took nothing kept, and waits for a read where it took the memo’s', async () => {
    const app = await application();
    const { advance, beside, elapse, engine, kept, stats, write } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    await beside(alice, 'one');
    await write('one', 'first, again');
    advance(1000);
    // The read both views are marked by, at 1 s.
    await engine.poke();
    // The pump's evaluations, 10 ms and 60 ms after it: the item's of nothing kept, the other's of
    // the label the memo kept from the first render.
    await elapse(10);
    await elapse(50);
    const pumped = await stats();
    // Past two intervals of the read, within two of the evaluations.
    advance(FRESH_MS + 1 - 60);
    const before = await stats();

    const item = await kept(alice, 'one');
    const between = await stats();
    const pair = await beside(alice, 'one');
    const after = await stats();

    expect(pumped.personalPumped).toBe(2);
    expect(counted(before, between, ['personalAnswers', 'personalReads', 'renders'])).toStrictEqual(
      { personalAnswers: 1, personalReads: 0, renders: 0 },
    );
    expect(counted(between, after, ['personalAnswers', 'personalReads', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      personalReads: 1,
      renders: 0,
    });
    expect(shown(item)).toContain('alice: first, again');
    expect(shown(pair)).toContain('alice: first, again');
  });

  it('keeps the logs read at the idle pace alone, not at the streams’ its reader’s own use did', async () => {
    const app = await application();
    const { advance, elapse, engine, kept, stats, write } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    // Past the 30 s of Alice's use, and of the memo's rendering of her render.
    advance(31_000);
    await write('one', 'first, again');
    await engine.poke();
    await elapse(10);
    const pumped = await stats();
    app.reads.count = 0;

    // An interval of the streams' after the last read, and two: the idle pace is 15 s.
    advance(EVERY_MS);
    await engine.pollExternal();
    const streams = app.reads.count;
    advance(EVERY_MS);
    await engine.pollExternal();

    expect({ memo: pumped.memoEntries, pumped: pumped.personalPumped }).toStrictEqual({
      memo: 0,
      pumped: 1,
    });
    expect({ idle: app.reads.count, streams }).toStrictEqual({ idle: 1, streams: 0 });
  });

  it('evaluates a user expireKept held once the read its hold began is done', async () => {
    const app = await application();
    const { elapse, engine, kept, stats, write } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    await write('one', 'written by the application');
    const release = holdReads(app.reads);

    engine.expireKept({ session: alice });
    // Once the pump is told, which is as the marks the expiry made are all made.
    await nextTurn();
    const turn = elapse(10);
    await aWhile();
    const waiting = await stats();
    release();
    await turn;
    const pumped = await stats();
    const answered = await kept(alice, 'one');
    const after = await stats();

    expect(waiting.personalPumped).toBe(0);
    expect(pumped.personalPumped).toBe(1);
    expect(shown(answered)).toContain('alice: written by the application');
    expect(counted(pumped, after, ['personalAnswers', 'personalReads', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      personalReads: 0,
      renders: 0,
    });
  });
});
