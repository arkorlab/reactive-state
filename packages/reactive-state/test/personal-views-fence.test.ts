import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it, onTestFinished } from 'vitest';

import type { ComponentProgram, RenderResult } from '../src/program.ts';
import {
  aroundGuarded,
  asserted,
  BUILD,
  counted,
  moduleGuarded,
  moduleState,
  note,
  type Opened,
  openedOf,
  shown,
  START,
} from './support/personal-views.ts';

/**
 * The fence a kept render presents (`RootRequest.kept`, `{ fence }`): a value of the deployment's
 * cache, by the user and tagged by the user's bucket (`keptFence`), the same for every session of
 * the user, made anew where `expireKeptRootsOfUser` — or `expireKeptRoots`, where the authority
 * could not be told — expired that tag, whether or not the authority was told. A view is kept under
 * the fence its render presented, and answered of what is kept only to the same: a render that
 * presents another is evaluated in its turn, as a dirty view is, and kept under its own. The pump,
 * a check and a stream's render keep the view's; an operation of the reader's expires the
 * session's bucket alone, and leaves it. A render of no fence (`kept: true`) — a root the host
 * keeps private, whose entry reads none — is answered of a view no older than thirty seconds, as every
 * answer once was.
 */

const NOTE_A = { id: 'a' };
const DAY_MS = 86_400_000;
const F1 = 'fence-one';
const F2 = 'fence-two';

/** A kept render of `opened`'s that presents `fence`, or `kept: true` of none. */
function presenting(
  opened: Opened,
  fence: string | undefined,
): (
  session: unknown,
  root: ComponentProgram,
  props?: Readonly<Record<string, string>>,
) => Promise<RenderResult> {
  return async (session, root, props = {}) => {
    return opened.engine.render(session, {
      build: BUILD,
      component: root.component,
      kept: fence === undefined ? true : { fence },
      props,
    });
  };
}

/** A file for the authority's database, removed as the test ends. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-fence-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

describe('the fence a kept render presents', () => {
  it('has the view answered to the fence it was kept under alone, at any age, and evaluated for another', async () => {
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    await presenting(opened, F1)(alice, note, NOTE_A);
    const before = await opened.stats();

    opened.advance(1000);
    await presenting(opened, F1)(alice, note, NOTE_A);
    const same = await opened.stats();
    await presenting(opened, F2)(alice, note, NOTE_A);
    const other = await opened.stats();
    await presenting(opened, F2)(alice, note, NOTE_A);
    const kept = await opened.stats();
    await presenting(opened, F1)(alice, note, NOTE_A);
    const after = await opened.stats();

    expect(counted(before, same, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    // Another fence: evaluated, and kept under it.
    expect(counted(same, other, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(counted(other, kept, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(counted(kept, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('has a revocation whose delivery to the authority failed shut out by the tag’s expiry alone: another session’s next render presents another fence, and is forbidden', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    const laptop = asserted('alice', 'k-alice-laptop', START + 3 * DAY_MS);
    moduleState.value = 'one';
    await presenting(opened, F1)(alice, moduleGuarded);
    // Taken away by what nothing notes; `expireKept` never reached the authority, and the
    // application's server expired the user's tag all the same: a new fence, of every session.
    moduleState.value = 'revoked';
    opened.advance(10 * 60_000);
    const before = await opened.stats();

    const after = await presenting(opened, F2)(laptop, moduleGuarded);

    expect(after.status).toBe('forbidden');
    expect(shown(after)).not.toContain('shown to alice');
    expect(counted(before, await opened.stats(), ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('keeps nothing the memo held from before a new fence under it: a revocation a second before is forbidden, and stays so', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    moduleState.value = 'one';
    await presenting(opened, F1)(alice, moduleGuarded);
    // Taken away by what nothing notes, within the memo's thirty seconds of the evaluation; the
    // user's tag expired, and the authority was not told.
    moduleState.value = 'revoked';
    opened.advance(1000);

    const after = await presenting(opened, F2)(alice, moduleGuarded);
    opened.advance(10 * 60_000);
    const later = await presenting(opened, F2)(alice, moduleGuarded);

    expect([after.status, later.status]).toStrictEqual(['forbidden', 'forbidden']);
    expect(shown(after)).not.toContain('shown to alice');
  });

  it('keeps nothing the memo held from before a new fence in a view of another root, of none kept before', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    moduleState.value = 'one';
    await presenting(opened, F1)(alice, moduleGuarded);
    moduleState.value = 'revoked';
    opened.advance(1000);

    // A root that was never kept, around the component the memo holds from before the expiry.
    const after = await presenting(opened, F2)(alice, aroundGuarded);
    opened.advance(10 * 60_000);
    const later = await presenting(opened, F2)(alice, aroundGuarded);

    expect(JSON.stringify([after, later])).not.toContain('shown to alice');
  });

  it('is the user’s: two sessions of one user, of other keys and expiries, present the same fence, and each is answered what the other kept', async () => {
    const opened = await openedOf();
    const phone = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    const laptop = asserted('alice', 'k-alice-laptop', START + 3 * DAY_MS);
    await presenting(opened, F1)(phone, note, NOTE_A);
    const kept = await opened.stats();
    await presenting(opened, F1)(laptop, note, NOTE_A);
    const crossed = await opened.stats();
    // A commit marks the view: the laptop's render evaluates it, and the phone is answered that.
    await opened.operate(asserted('bob', 'k-bob'), 'write', 'a', 'A2');
    await presenting(opened, F1)(laptop, note, NOTE_A);
    const evaluated = await opened.stats();
    const back = await presenting(opened, F1)(phone, note, NOTE_A);
    const after = await opened.stats();

    expect(counted(kept, crossed, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(counted(crossed, evaluated, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(shown(back)).toContain('alice: A2');
    expect(counted(evaluated, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
  });

  it('is left by an operation of the reader’s, which expires the session’s bucket alone: a view its commit marked nothing of is answered after it', async () => {
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    await presenting(opened, F1)(alice, note, NOTE_A);
    await opened.operate(alice, 'write', 'b', 'B2');
    await opened.elapse(10);
    const before = await opened.stats();

    const after = await presenting(opened, F1)(alice, note, NOTE_A);

    expect(shown(after)).toContain('alice: A');
    expect(counted(before, await opened.stats(), ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
  });

  it('answers a render of no fence, a root kept private’s, of a view no older than 30 s, and evaluates it past them', async () => {
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    await presenting(opened, F1)(alice, note, NOTE_A);
    const before = await opened.stats();

    opened.advance(29_000);
    await presenting(opened, undefined)(alice, note, NOTE_A);
    const within = await opened.stats();
    opened.advance(2000);
    await presenting(opened, undefined)(alice, note, NOTE_A);
    const past = await opened.stats();

    expect(counted(before, within, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(counted(within, past, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('keeps the fence the view was kept under through the pump’s evaluation behind a commit', async () => {
    const opened = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    await presenting(opened, F1)(alice, note, NOTE_A);
    await opened.operate(asserted('bob', 'k-bob'), 'write', 'a', 'A2');
    await opened.elapse(10);
    const pumped = await opened.stats();

    const same = await presenting(opened, F1)(alice, note, NOTE_A);
    const between = await opened.stats();
    await presenting(opened, F2)(alice, note, NOTE_A);
    const after = await opened.stats();

    expect(pumped.personalPumped).toBe(1);
    expect(shown(same)).toContain('alice: A2');
    expect(counted(pumped, between, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(counted(between, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('keeps the fence in the view’s row: after a start, answered to it and evaluated for another', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await openedOf({ filename }, clock);
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    await presenting(first, F1)(alice, note, NOTE_A);
    await first.stats();
    await first.engine.close();

    const second = await openedOf({ filename }, clock);
    const before = await second.stats();
    await presenting(second, F1)(alice, note, NOTE_A);
    const same = await second.stats();
    await presenting(second, F2)(alice, note, NOTE_A);
    const after = await second.stats();

    expect(counted(before, same, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(counted(same, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('opens a table of views an earlier build wrote, of no fence: its views are evaluated once, and kept under the fence', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await openedOf({ filename }, clock);
    const alice = asserted('alice', 'k-alice', START + 2 * DAY_MS);
    await presenting(first, F1)(alice, note, NOTE_A);
    await first.stats();
    await first.engine.close();
    // The table as the build before the fence wrote it: no such column.
    const raw = new DatabaseSync(filename);
    raw.exec('ALTER TABLE personal_views DROP COLUMN fence');
    raw.close();

    const second = await openedOf({ filename }, clock);
    const before = await second.stats();
    await presenting(second, F1)(alice, note, NOTE_A);
    const evaluated = await second.stats();
    await presenting(second, F1)(alice, note, NOTE_A);
    const after = await second.stats();

    expect(before.personalViews).toBe(1);
    expect(counted(before, evaluated, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(counted(evaluated, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
  });
});
