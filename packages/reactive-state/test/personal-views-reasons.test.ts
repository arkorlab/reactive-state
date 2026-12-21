import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { Stats } from '../src/authority/model.ts';
import type { RenderResult } from '../src/program.ts';
import {
  asserted,
  BUILD,
  counted,
  note,
  type Opened,
  openedOf,
  shown,
  START,
} from './support/personal-views.ts';
import { application, engineOf, FRESH_MS } from './support/store-views.ts';

/**
 * Why a kept render (`RootRequest.kept`) is evaluated in its turn, and not answered of what the
 * authority keeps (`personal-reasons.ts`): each such render counted once, by the first condition
 * of the answer that did not hold — a session of the demo's, no view kept, a dirty view, one
 * evaluated after now, one past thirty seconds to a render of no fence, one kept under another
 * fence, one past the day, one of a store's table no read of the logs made current, one whose body
 * its row does not hold — and a render answered of what is kept counted under none of them.
 */

const DAY_MS = 86_400_000;
const NOTE_A = { id: 'a' };

/** Every reason's count, by its name in `Stats`. */
const REASONS = [
  'personalEvaluatedDemo',
  'personalEvaluatedUnkept',
  'personalEvaluatedDirty',
  'personalEvaluatedAhead',
  'personalEvaluatedUnfenced',
  'personalEvaluatedFence',
  'personalEvaluatedAged',
  'personalEvaluatedStale',
  'personalEvaluatedBodiless',
] as const;

type Reason = (typeof REASONS)[number];

/** What `after` counts more than `before` of each reason, of answers and of renders. */
function moved(before: Stats, after: Stats): Readonly<Record<string, number>> {
  return counted(before, after, [...REASONS, 'personalAnswers', 'renders']);
}

/** Each reason's count none but `reason`'s, one; `answers` answers and `renders` renders. */
function only(
  reason: Reason | undefined,
  answers: number,
  renders: number,
): Readonly<Record<string, number>> {
  const reasons = Object.fromEntries(REASONS.map((each) => [each, each === reason ? 1 : 0]));
  return { ...reasons, personalAnswers: answers, renders };
}

/** A kept render of the note `a` for `session` that presents `fence`, or `kept: true` of none. */
async function presenting(
  opened: Opened,
  session: unknown,
  fence: string | undefined,
): Promise<RenderResult> {
  return opened.engine.render(session, {
    build: BUILD,
    component: note.component,
    kept: fence === undefined ? true : { fence },
    props: NOTE_A,
  });
}

/** A file for the authority's database, removed as the test ends. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-reasons-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

describe('why a kept render is evaluated in its turn', () => {
  it('counts a first ask as no view kept, and nothing of a second answered of what is kept', async () => {
    const opened = await openedOf();
    const alice = asserted();
    const before = await opened.stats();

    await opened.kept(alice, note, NOTE_A);
    const first = await opened.stats();
    await opened.kept(alice, note, NOTE_A);
    const second = await opened.stats();

    expect(moved(before, first)).toStrictEqual(only('personalEvaluatedUnkept', 0, 1));
    expect(moved(first, second)).toStrictEqual(only(undefined, 1, 0));
  });

  it('counts a render that presents another fence than the view was kept under', async () => {
    const opened = await openedOf();
    const alice = asserted();
    await presenting(opened, alice, 'fence-one');
    const before = await opened.stats();

    await presenting(opened, alice, 'fence-two');
    const after = await opened.stats();

    expect(moved(before, after)).toStrictEqual(only('personalEvaluatedFence', 0, 1));
  });

  it('counts a view a commit marked, asked for before the pump evaluated it', async () => {
    const opened = await openedOf();
    const alice = asserted();
    await opened.kept(alice, note, NOTE_A);
    await opened.operate(asserted('bob'), 'write', 'a', 'A2');
    const before = await opened.stats();

    const dirty = await opened.kept(alice, note, NOTE_A);
    const after = await opened.stats();

    expect(shown(dirty)).toContain('alice: A2');
    expect(moved(before, after)).toStrictEqual(only('personalEvaluatedDirty', 0, 1));
  });

  it('counts a view past the day of its evaluation, and none a moment short of it', async () => {
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 3 * DAY_MS);
    await opened.kept(alice, note, NOTE_A);
    const before = await opened.stats();

    opened.advance(DAY_MS - 1);
    await opened.kept(alice, note, NOTE_A);
    const short = await opened.stats();
    opened.advance(1);
    await opened.kept(alice, note, NOTE_A);
    const after = await opened.stats();

    expect(moved(before, short)).toStrictEqual(only(undefined, 1, 0));
    expect(moved(short, after)).toStrictEqual(only('personalEvaluatedAged', 0, 1));
  });

  it('counts a render of no fence past thirty seconds of the view, and none within them', async () => {
    const opened = await openedOf();
    const alice = asserted();
    await opened.kept(alice, note, NOTE_A);
    const before = await opened.stats();

    opened.advance(29_000);
    await presenting(opened, alice, undefined);
    const within = await opened.stats();
    opened.advance(2000);
    await presenting(opened, alice, undefined);
    const after = await opened.stats();

    expect(moved(before, within)).toStrictEqual(only(undefined, 1, 0));
    expect(moved(within, after)).toStrictEqual(only('personalEvaluatedUnfenced', 0, 1));
  });

  it('counts a view evaluated after now, the clock set back', async () => {
    const opened = await openedOf();
    const alice = asserted();
    await opened.kept(alice, note, NOTE_A);
    const before = await opened.stats();

    opened.advance(-1000);
    await opened.kept(alice, note, NOTE_A);
    const after = await opened.stats();

    expect(moved(before, after)).toStrictEqual(only('personalEvaluatedAhead', 0, 1));
  });

  it('counts each kept render of a demo session, which keeps nothing', async () => {
    const opened = await openedOf({ sessions: 'demo' });
    const { sessionId } = await opened.engine.login('alice');
    const before = await opened.stats();

    await opened.kept(sessionId, note, NOTE_A);
    const first = await opened.stats();
    await opened.kept(sessionId, note, NOTE_A);
    const second = await opened.stats();

    expect(moved(before, first)).toStrictEqual(only('personalEvaluatedDemo', 0, 1));
    expect(moved(first, second)).toStrictEqual(only('personalEvaluatedDemo', 0, 1));
  });

  it('counts a view of a store’s table whose read of the log failed', async () => {
    const app = await application();
    const { advance, kept, stats } = await engineOf(app);
    const alice = asserted();
    await kept(alice, 'one');
    advance(FRESH_MS + 1);
    vi.spyOn(console, 'error').mockImplementation(() => {
      /* The read's failure is asserted by what is counted. */
    });
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    app.reads.fail = true;
    const before = await stats();

    await kept(alice, 'one');
    const after = await stats();

    expect(moved(before, after)).toStrictEqual(only('personalEvaluatedStale', 0, 1));
  });

  it('counts nothing of the pump’s evaluation behind a commit, nor of a check behind an answer past 20 s', async () => {
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + DAY_MS);
    await opened.kept(alice, note, NOTE_A);
    const before = await opened.stats();

    await opened.operate(asserted('bob'), 'write', 'a', 'A2');
    // The pump's evaluation behind the commit's mark.
    await opened.elapse(10);
    opened.advance(21_000);
    // Answered, and its check asked for: due at once.
    await opened.kept(alice, note, NOTE_A);
    await opened.elapse(0);
    const after = await opened.stats();

    expect(counted(before, after, ['personalPumped', 'personalVerified'])).toStrictEqual({
      personalPumped: 2,
      personalVerified: 1,
    });
    expect(counted(before, after, [...REASONS, 'personalAnswers'])).toStrictEqual({
      ...Object.fromEntries(REASONS.map((each) => [each, 0])),
      personalAnswers: 1,
    });
  });

  it('counts a view whose row holds no body it can read, after a start', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await openedOf({ filename }, clock);
    const alice = asserted();
    await first.kept(alice, note, NOTE_A);
    await first.stats();
    await first.engine.close();
    const raw = new DatabaseSync(filename);
    raw.exec("UPDATE personal_views SET body = 'not JSON'");
    raw.close();

    const second = await openedOf({ filename }, clock);
    const before = await second.stats();
    const evaluated = await second.kept(alice, note, NOTE_A);
    const between = await second.stats();
    await second.kept(alice, note, NOTE_A);
    const after = await second.stats();

    expect(before.personalViews).toBe(1);
    expect(shown(evaluated)).toContain('alice: A');
    expect(moved(before, between)).toStrictEqual(only('personalEvaluatedBodiless', 0, 1));
    expect(moved(between, after)).toStrictEqual(only(undefined, 1, 0));
  });
});
