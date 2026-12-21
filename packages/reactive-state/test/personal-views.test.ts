import { describe, expect, it } from 'vitest';

import { HOLD, Holds } from '../src/authority/holds.ts';
import type { EngineOptions } from '../src/authority/model.ts';
import type { RenderResult } from '../src/program.ts';
import {
  asserted,
  BUILD,
  clocked,
  counted,
  field,
  guarded,
  note,
  numbered,
  openedOf,
  refusing,
  shown,
  START,
  suspended,
} from './support/personal-views.ts';

/**
 * The personal views (`personal-views.ts`): a kept render (`kept: true`) of the application's own
 * session is answered of the user's view the authority keeps — with no evaluation, outside the
 * queue — while nothing it read has changed, for every session of the user, each its own frame,
 * at the database's revision now, and for a day at most from the oldest of what it shows; never for
 * another user, a session that ended or expired, a demo session, a root that binds a field or reads
 * the clock, a render that defers. A commit that
 * changes what the view read makes the very next answer an evaluation, from inside the commit's own
 * listener on.
 */

const NOTE_A = { id: 'a' };
/** How long after the oldest of what it shows a view is answered of what is kept: a day. */
const DAY_MS = 86_400_000;

/** Settles with `'queued'` after `ms`: what a render that waits in the queue loses a race to. */
async function queuedAfter(ms: number): Promise<'queued'> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve('queued');
    }, ms);
  });
}

describe('a kept render of the user’s view', () => {
  it('is answered again with no evaluation, as a render would answer it', async () => {
    const { engine, fresh, kept, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    const before = await stats();

    const again = await kept(alice, note, NOTE_A);
    const after = await stats();
    const rendered = await fresh(alice, note, NOTE_A);

    expect(counted(before, after, ['evaluations', 'personalAnswers', 'renders'])).toStrictEqual({
      evaluations: 0,
      personalAnswers: 1,
      renders: 0,
    });
    expect(again.frame).toStrictEqual(rendered.frame);
    expect(again.frame).toStrictEqual(first.frame);
    expect(shown(again)).toBe(shown(first));
    expect({ revision: again.frame.revision, status: again.status }).toStrictEqual({
      revision: engine.revision(),
      status: 'rendered',
    });
  });

  it('answers another session of the user with its own frame, which its stream follows', async () => {
    const { engine, fresh, kept, stats } = await openedOf();
    const one = asserted('alice', 'k-one');
    const two = asserted('alice', 'k-two');
    const first = await kept(one, note, NOTE_A);
    const before = await stats();

    const answered = await kept(two, note, NOTE_A);
    const after = await stats();
    const rendered = await fresh(two, note, NOTE_A);

    expect(counted(before, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(answered.frame).toStrictEqual(rendered.frame);
    expect(answered.frame.rootKey).not.toBe(first.frame.rootKey);
    await expect(engine.watch(two, answered.frame.subscription)).resolves.toMatchObject({
      digest: answered.frame.digest,
      status: 'rendered',
    });
    // The first session's subscription is its own: no other session follows it.
    await expect(engine.watch(two, first.frame.subscription)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('is never another user’s', async () => {
    const { kept, stats } = await openedOf();
    await kept(asserted('alice'), note, NOTE_A);
    const before = await stats();

    const bob = await kept(asserted('bob'), note, NOTE_A);
    const after = await stats();

    expect(counted(before, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(shown(bob)).toContain('bob: A');
    expect(shown(bob)).not.toContain('alice');
  });

  it('is evaluated again once a commit changed a row it read, and not of another row', async () => {
    const { kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    const before = await stats();

    await operate(alice, 'write', 'b', 'B2');
    const unrelated = await kept(alice, note, NOTE_A);
    const between = await stats();
    await operate(alice, 'write', 'a', 'A2');
    const changed = await kept(alice, note, NOTE_A);
    const after = await stats();

    expect(
      counted(before, between, ['personalAnswers', 'personalDirtied', 'renders']),
    ).toStrictEqual({ personalAnswers: 1, personalDirtied: 0, renders: 0 });
    expect(shown(unrelated)).toContain('alice: A"');
    expect(
      counted(between, after, ['personalAnswers', 'personalDirtied', 'renders']),
    ).toStrictEqual({ personalAnswers: 0, personalDirtied: 1, renders: 1 });
    expect(shown(changed)).toContain('alice: A2');
  });

  it('is answered at the database’s revision now, of the digest it had', async () => {
    const { engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    await operate(alice, 'write', 'b', 'B2');
    const before = await stats();

    const answered = await kept(alice, note, NOTE_A);
    const after = await stats();

    expect(counted(before, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(answered.frame.revision).toBe(engine.revision());
    expect(answered.frame.revision).toBeGreaterThan(first.frame.revision);
    expect(answered.frame.digest).toBe(first.frame.digest);
  });

  it('is answered while a render holds the queue', async () => {
    const holds = new Holds();
    const { engine, kept } = await openedOf({ [HOLD]: holds.at } as Partial<EngineOptions>);
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    holds.hold('outer');
    const holding = engine.render(alice, {
      build: BUILD,
      component: note.component,
      defer: true,
      props: { id: 'b' },
    });
    try {
      await holds.reached('outer');

      const answered = await Promise.race([kept(alice, note, NOTE_A), queuedAfter(1000)]);

      expect(answered === 'queued' ? answered : shown(answered)).toContain('alice: A');
    } finally {
      holds.release('outer');
      await holding;
    }
  });

  it('is evaluated from inside the listener of the commit that changed what it read', async () => {
    const { engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    await kept(alice, note, NOTE_A);

    expect((await stats()).personalAnswers).toBe(1);

    let inside: Promise<RenderResult> | undefined;
    const stop = engine.onCommit(() => {
      // As the commit is announced: its rows are written, and the view marked.
      inside ??= kept(alice, note, NOTE_A);
    });
    await operate(alice, 'write', 'a', 'A2');
    stop();

    expect(inside).toBeDefined();
    expect(shown(await inside!)).toContain('alice: A2');
    expect((await stats()).personalAnswers).toBe(1);
  });

  it('is answered whatever its age within a day of its evaluation, and evaluated again past it', async () => {
    const { advance, kept, stats } = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    await kept(alice, note, NOTE_A);
    // Past the thirty seconds that bounded an answer before a day did.
    advance(30_000);
    await kept(alice, note, NOTE_A);
    advance(DAY_MS - 30_001);
    const young = await stats();
    await kept(alice, note, NOTE_A);
    advance(1);
    const old = await stats();

    await kept(alice, note, NOTE_A);
    const kept2 = await stats();
    await kept(alice, note, NOTE_A);
    const after = await stats();

    expect(counted(young, old, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(counted(old, kept2, ['personalRecorded', 'renders'])).toStrictEqual({
      personalRecorded: 1,
      renders: 1,
    });
    expect(counted(kept2, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
  });

  it('counts its day from the oldest rendering the memo handed its evaluation', async () => {
    const { advance, fresh, kept, stats } = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    // A kept render first, of another root: the user's fence is known from here on, and what the
    // memo keeps after it is of after the fence.
    await kept(alice, numbered, { n: 0 });
    // The note's rendering, made now, which the memo keeps 30 s.
    await fresh(alice, note, NOTE_A);
    advance(20_000);
    const before = await stats();
    await kept(alice, note, NOTE_A);
    const taken = await stats();
    advance(DAY_MS - 20_000);

    await kept(alice, note, NOTE_A);
    const after = await stats();

    expect(counted(before, taken, ['evaluations', 'memoHits', 'personalRecorded'])).toStrictEqual({
      evaluations: 0,
      memoHits: 1,
      personalRecorded: 1,
    });
    // A day after the rendering it showed was made, though 20 s less after its own render.
    expect(counted(taken, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });
});

describe('a kept render the authority answers of no kept view', () => {
  it('gets nothing for a session that ended, nor one that expired', async () => {
    const { advance, engine, kept, stats } = await openedOf();
    const ending = asserted('alice', 'k-ending');
    const short = asserted('alice', 'k-short', START + 1000);
    await kept(ending, note, NOTE_A);
    await engine.endSession('k-ending');

    const ended = await kept(ending, note, NOTE_A);
    // The user's view is kept still, for her sessions that last.
    const lasting = await kept(short, note, NOTE_A);
    advance(1000);
    const expired = await kept(short, note, NOTE_A);

    expect({ status: ended.status, tree: ended.tree }).toStrictEqual({
      status: 'unauthenticated',
      tree: null,
    });
    expect(shown(lasting)).toContain('alice: A');
    expect({ status: expired.status, tree: expired.tree }).toStrictEqual({
      status: 'unauthenticated',
      tree: null,
    });
    expect((await stats()).personalAnswers).toBe(1);
  });

  it('keeps no view of a root that binds a field', async () => {
    const { kept, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, field);
    const before = await stats();

    const again = await kept(alice, field);
    const after = await stats();

    expect(Object.keys(again.frame.fields)).toHaveLength(1);
    expect(counted(before, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(after.personalViews).toBe(0);
  });

  it('keeps no view of a root that reads the clock: the memo holds it 30 s, and no longer', async () => {
    const { advance, kept, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, clocked);
    const before = await stats();

    await kept(alice, clocked);
    const memo = await stats();
    advance(30_000);
    await kept(alice, clocked);
    const after = await stats();

    expect(
      counted(before, memo, ['evaluations', 'memoHits', 'personalAnswers', 'renders']),
    ).toStrictEqual({ evaluations: 0, memoHits: 1, personalAnswers: 0, renders: 1 });
    expect(counted(memo, after, ['evaluations', 'renders'])).toStrictEqual({
      evaluations: 1,
      renders: 1,
    });
    expect(after.personalViews).toBe(0);
  });

  it('defers as any render where it asks to defer as well', async () => {
    const { engine, stats } = await openedOf();

    const rendered = await engine.render(asserted(), {
      build: BUILD,
      component: suspended.component,
      defer: true,
      kept: true,
      props: {},
    });

    expect(rendered.frame.deferred).toBe(true);
    await expect(rendered.parts).resolves.toMatchObject({ ok: true });

    const after = await stats();

    expect({ recorded: after.personalRecorded, views: after.personalViews }).toStrictEqual({
      recorded: 0,
      views: 0,
    });
  });

  it('keeps nothing of a demo session', async () => {
    const { engine, kept, stats } = await openedOf({ sessions: 'demo' });
    const { sessionId } = await engine.login('alice');
    await kept(sessionId, note, NOTE_A);
    const before = await stats();

    await kept(sessionId, note, NOTE_A);
    const after = await stats();

    expect(counted(before, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(after.personalViews).toBe(0);
  });
});

describe('a kept render the authority refuses', () => {
  it('keeps nothing of a root whose subscription is too long, nor answers it', async () => {
    const { kept, stats } = await openedOf();
    const alice = asserted();
    // Props of a page's URL, too long for the subscription the frame follows (413).
    const long = { n: 'x'.repeat(5000) };

    await expect(kept(alice, numbered, long)).rejects.toMatchObject({ status: 413 });
    await expect(kept(alice, numbered, long)).rejects.toMatchObject({ status: 413 });

    const after = await stats();

    expect({ answers: after.personalAnswers, views: after.personalViews }).toStrictEqual({
      answers: 0,
      views: 0,
    });
  });
});

describe('a kept view of what the user may not see', () => {
  it('is kept forbidden, and evaluated again once a grant changed what its root read', async () => {
    const { kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, guarded);
    const before = await stats();

    const again = await kept(alice, guarded);
    const between = await stats();
    await operate(alice, 'grant', 'alice');
    const granted = await kept(alice, guarded);

    expect({ again: again.status, first: first.status }).toStrictEqual({
      again: 'forbidden',
      first: 'forbidden',
    });
    expect(counted(before, between, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(granted.status).toBe('rendered');
    expect(shown(granted)).toContain('granted to alice');
  });

  it('is let go of once the root refuses the render', async () => {
    const { kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, refusing);

    expect((await stats()).personalViews).toBe(1);

    await operate(alice, 'write', 'a', 'refuse');

    await expect(kept(alice, refusing)).rejects.toMatchObject({
      code: 'NOTE_REFUSED',
      status: 422,
    });
    expect((await stats()).personalViews).toBe(0);
  });
});
