import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { HOLD, Holds } from '../src/authority/holds.ts';
import type { EngineOptions, Stats } from '../src/authority/model.ts';
import { personalKey } from '../src/authority/personal-entry.ts';
import { nextTurn } from '../src/authority/turns.ts';
import type { RenderResult } from '../src/program.ts';
import {
  asserted,
  BUILD,
  note,
  numbered,
  type Opened,
  openedOf,
  START,
} from './support/personal-views.ts';
import { application, engineOf } from './support/store-views.ts';

/**
 * The diagnostics line (`REACTIVE_DIAGNOSTICS=on`, `diagnostics.ts`) of an authority that keeps
 * personal views: it holds their counts — how many are kept, and each `personal*` count of
 * `stats()`, why kept renders were evaluated in their turn among them — and nothing of a user, a
 * session, a root or a fence. An authority whose only work is answering kept renders, which ends no
 * call of the queue, writes it; so does one whose only work is reading a store's log at the idle
 * pace — on a Durable Object, its alarm's — each minute it does so, and the pump's turn. A line due
 * outside the queue while a call of it is under way is that call's end's to write. None is written
 * unless it was asked for.
 */

const PREFIX = 'reactive-state diagnostics: ';
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** The logs' interval of an authority told none, at the streams' pace; and the idle pace's. */
const STREAM_MS = 1000;
const IDLE_MS = 15_000;

/** The diagnostics lines the authority writes to its log, kept out of the test's output. */
function logged(): () => readonly string[] {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {
    // Read by the test.
  });
  onTestFinished(() => {
    info.mockRestore();
  });
  return () =>
    info.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith(PREFIX));
}

/** The personal views' counts a line holds (`personal`). */
function personalIn(line: string | undefined): unknown {
  const said = JSON.parse((line ?? PREFIX).slice(PREFIX.length) || '{}') as Record<string, unknown>;
  return said['personal'];
}

/** Each count of `stats` whose name begins `personal`. */
function personalOf(stats: Stats): Readonly<Record<string, number>> {
  const counts = Object.entries(stats).filter(([name]) => name.startsWith('personal'));
  return Object.fromEntries(counts);
}

/** A kept render of `numbered`, of `props`, for `session`, that presents `fence`. */
async function numberedKept(
  opened: Opened,
  session: unknown,
  props: Readonly<Record<string, string>>,
  fence: string,
): Promise<RenderResult> {
  return opened.engine.render(session, {
    build: BUILD,
    component: numbered.component,
    kept: { fence },
    props,
  });
}

describe('the diagnostics line of an authority that keeps personal views', () => {
  it('holds every personal count, why kept renders were evaluated among them, and no user, session, root or fence', async () => {
    const lines = logged();
    const opened = await openedOf({ diagnosticsEveryMs: MINUTE_MS });
    const user = 'user-4f2a9e';
    const key = 'session-key-9c1e7b';
    const props = { n: 'props-d3b06a' };
    const reader = asserted(user, key, START + 2 * HOUR_MS);
    await numberedKept(opened, reader, props, 'fence-5e81c0');
    await numberedKept(opened, reader, props, 'fence-5e81c0');
    // Once the evaluation's turn, which writes the view's row after its answer, ended.
    await opened.stats();
    opened.advance(MINUTE_MS);

    await numberedKept(opened, reader, props, 'fence-0b77d4');
    const stats = await opened.stats();
    const written = lines();
    const root = personalKey(BUILD, user, { component: numbered.component, props });

    expect(written).toHaveLength(2);
    expect(personalIn(written[1])).toStrictEqual(personalOf(stats));
    expect(personalIn(written[1])).toMatchObject({
      personalAnswers: 1,
      personalEvaluatedFence: 1,
      personalEvaluatedUnkept: 1,
      personalRecorded: 2,
      personalViews: 1,
    });

    for (const named of [user, key, 'props-d3b06a', 'fence-5e81c0', 'fence-0b77d4', root]) {
      expect(written.join('\n')).not.toContain(named);
    }
  });

  it('is written by an authority that only answers kept renders, a minute on, as no call of its queue ends', async () => {
    const lines = logged();
    const opened = await openedOf({ diagnosticsEveryMs: MINUTE_MS });
    const alice = asserted('alice', 'k-alice', START + 2 * HOUR_MS);
    await opened.kept(alice, numbered, { n: 1 });
    // Once the evaluation's turn, which writes the view's row after its answer, ended.
    await opened.stats();
    const first = lines().length;

    // Answered of what is kept, each outside the queue: no call of it begins or ends meanwhile.
    for (let answers = 0; answers < 6; answers += 1) {
      opened.advance(10_000);
      await opened.kept(alice, numbered, { n: 1 });
      await nextTurn();
    }
    const written = lines();
    const stats = await opened.stats();

    expect(first).toBe(1);
    expect(written).toHaveLength(2);
    expect(personalIn(written[1])).toMatchObject({
      personalAnswers: 6,
      personalEvaluatedUnkept: 1,
      personalViews: 1,
    });
    expect({ answers: stats.personalAnswers, renders: stats.renders }).toStrictEqual({
      answers: 6,
      renders: 1,
    });
  });

  it('is written again by an authority that only answers kept renders, a minute after the last', async () => {
    const lines = logged();
    const opened = await openedOf({ diagnosticsEveryMs: MINUTE_MS });
    const alice = asserted('alice', 'k-alice', START + 2 * HOUR_MS);
    await opened.kept(alice, numbered, { n: 1 });
    await opened.stats();

    // Two minutes of answers outside the queue: a line due at the end of each.
    for (let answers = 0; answers < 12; answers += 1) {
      opened.advance(10_000);
      await opened.kept(alice, numbered, { n: 1 });
      await nextTurn();
    }
    const written = lines();

    expect(written).toHaveLength(3);
    expect(personalIn(written[1])).toMatchObject({ personalAnswers: 6 });
    expect(personalIn(written[2])).toMatchObject({ personalAnswers: 12 });
  });

  it('is left, where it falls due outside the queue, to the call of the queue under way, whose end writes it once', async () => {
    const lines = logged();
    const holds = new Holds();
    onTestFinished(() => {
      holds.release('outer');
    });
    const opened = await openedOf({
      diagnosticsEveryMs: MINUTE_MS,
      [HOLD]: holds.at,
    } as Partial<EngineOptions>);
    const alice = asserted('alice', 'k-alice', START + 2 * HOUR_MS);
    await opened.kept(alice, numbered, { n: 1 });
    await opened.stats();
    opened.advance(MINUTE_MS);
    holds.hold('outer');
    // A render holds the queue, before it renders anything.
    const holding = opened.engine.render(alice, {
      build: BUILD,
      component: note.component,
      defer: true,
      props: { id: 'b' },
    });
    await holds.reached('outer');

    // Answered outside the queue the render holds: the line falls due meanwhile.
    await opened.kept(alice, numbered, { n: 1 });
    await nextTurn();
    await nextTurn();
    const held = lines().length;
    holds.release('outer');
    await holding;
    await opened.stats();
    const written = lines();

    expect(held).toBe(1);
    expect(written).toHaveLength(2);
    expect(personalIn(written[1])).toMatchObject({ personalAnswers: 1 });
  });

  it('is written by an authority that only reads a store’s log at the idle pace, a minute on', async () => {
    const lines = logged();
    const app = await application();
    const store = await engineOf(app, undefined, STREAM_MS, { diagnosticsEveryMs: MINUTE_MS });
    await store.kept(asserted('alice', 'k-alice', START + 2 * HOUR_MS), 'one');
    await store.stats();
    const first = lines().length;

    // The thirty seconds of the use at the streams' pace, then reads at the idle pace alone: each
    // a read beside the queue, which commits nothing of a log that tells of no change.
    await nextTurn();
    await nextTurn();
    await store.elapse(MINUTE_MS + IDLE_MS);
    await nextTurn();
    const written = lines();

    expect(first).toBe(1);
    expect(written).toHaveLength(2);
    expect(personalIn(written[1])).toMatchObject({
      personalIdleChanges: 0,
      personalIdleReads: expect.any(Number),
    });
    expect((personalIn(written[1]) as Record<string, number>)['personalIdleReads']).toBeGreaterThan(
      0,
    );
  });

  it('is written by the pump’s turn, of the evaluation it counted', async () => {
    const lines = logged();
    const opened = await openedOf({ diagnosticsEveryMs: MINUTE_MS });
    const alice = asserted('alice', 'k-alice', START + 2 * HOUR_MS);
    await opened.kept(alice, note, { id: 'a' });
    await opened.operate(asserted('bob'), 'write', 'a', 'A2');
    opened.advance(MINUTE_MS);

    // The pump's timer, due since the commit's mark: its turn evaluates the view.
    await opened.elapse(0);
    const written = lines();

    expect(written).toHaveLength(2);
    expect(personalIn(written[1])).toMatchObject({ personalDirtied: 1, personalPumped: 1 });
  });

  it('is written nowhere unless it was asked for', async () => {
    const lines = logged();
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * HOUR_MS);
    await opened.kept(alice, numbered, { n: 1 });
    await opened.kept(alice, note, { id: 'a' });

    for (let minutes = 0; minutes < 3; minutes += 1) {
      opened.advance(MINUTE_MS);
      await opened.kept(alice, numbered, { n: 1 });
      await opened.kept(alice, note, { id: 'a' });
      await opened.elapse(0);
      await nextTurn();
    }
    await opened.stats();

    expect(lines()).toStrictEqual([]);
  });
});
