import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { personalKey } from '../src/authority/personal-entry.ts';
import { PersonalStore } from '../src/authority/personal-store.ts';
import {
  asserted,
  BUILD,
  counted,
  note,
  numbered,
  type Opened,
  openedOf,
  shown,
  sized,
  START,
} from './support/personal-views.ts';

/**
 * What the authority keeps of the personal views in its SQLite, and how much: a ready view is
 * answered once the authority starts again over its file, and a dirty one evaluated; none is
 * answered after a commit of an authority that held none to what it read — one that knows nothing
 * of them — has moved the database's revision past the one the views were held to. A user's
 * views are 64 at most, the one used longest ago let go of; a view whose body is over 256 KiB is
 * not kept.
 */

/** A file for an authority's database, removed as the test ends. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

/** The statuses the rows of `filename` hold of Alice's views, of an authority closed. */
function statusesOf(filename: string): readonly unknown[] {
  const raw = new DatabaseSync(filename, { readOnly: true });
  const rows = raw
    .prepare("SELECT status FROM personal_views WHERE user = 'alice' ORDER BY key")
    .all()
    .map((row) => ({ ...row }));
  raw.close();
  return rows;
}

/** An engine over `filename`, on the clock `clock`, which the next one opened over it shares. */
async function over(filename: string, clock: { now: number }): Promise<Opened> {
  return openedOf({ filename }, clock);
}

describe('the personal views an authority keeps in its database', () => {
  it('answers a ready view once it starts again, and evaluates a dirty one', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const alice = asserted();
    const first = await over(filename, clock);
    await first.kept(alice, note, { id: 'a' });
    await first.kept(alice, note, { id: 'b' });
    await first.operate(alice, 'write', 'b', 'B2');
    await first.engine.close();

    const second = await over(filename, clock);
    const ready = await second.kept(alice, note, { id: 'a' });
    const between = await second.stats();
    const dirty = await second.kept(alice, note, { id: 'b' });
    const after = await second.stats();

    expect({ answers: between.personalAnswers, renders: between.renders }).toStrictEqual({
      answers: 1,
      renders: 0,
    });
    expect(shown(ready)).toContain('alice: A');
    expect(counted(between, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(shown(dirty)).toContain('alice: B2');
  });

  it('answers none once an authority that kept none moved the revision past them', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const alice = asserted();
    const first = await over(filename, clock);
    await first.kept(alice, note, { id: 'a' });
    await first.engine.close();
    // A commit of an authority that knows nothing of the views: the revision moves, and no view is
    // held to what it changed.
    const raw = new DatabaseSync(filename);
    raw.exec(
      "UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'revision'",
    );
    raw.close();

    const second = await over(filename, clock);
    const opened = await second.stats();
    await second.kept(alice, note, { id: 'a' });
    const after = await second.stats();

    expect(opened.personalViews).toBe(0);
    expect(
      counted(opened, after, ['personalAnswers', 'personalRecorded', 'renders']),
    ).toStrictEqual({ personalAnswers: 0, personalRecorded: 1, renders: 1 });
  });
});

describe('a mark a commit or an expiry could not write', () => {
  it('is written by the next commit of what the view read, though the view is dirty already', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const alice = asserted();
    const first = await over(filename, clock);
    await first.kept(alice, note, { id: 'a' });
    const dirty = vi.spyOn(PersonalStore.prototype, 'dirty').mockImplementationOnce(() => {
      throw new Error('The storage failed.');
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {
      /* The test asserts the failure by what is reported. */
    });
    onTestFinished(() => {
      vi.restoreAllMocks();
    });

    // The commit that marks the view fails, and is let go of whole. Of a table the authority kept,
    // that commit was the operation's own, and the operation failed with it. Of a followed table,
    // the write is the database's, and the commit is of the read of the log after the operation:
    // the read fails and is reported, its place in the log kept where it was, and the operation
    // answers (`committedRevision: null`). The same write again lands, and its read commits both.
    await expect(first.operate(alice, 'write', 'a', 'A2')).resolves.toMatchObject({
      committedRevision: null,
    });

    expect(dirty.mock.results.map((result) => result.type)).toStrictEqual(['throw']);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('The storage failed.'));

    await first.operate(alice, 'write', 'a', 'A2');
    await first.engine.close();
    // Written by that commit, before the authority starts again: no read of the log as it starts
    // marks it in its place.
    const marked = statusesOf(filename);
    const second = await over(filename, clock);
    const rendered = await second.kept(alice, note, { id: 'a' });
    const after = await second.stats();

    expect(marked).toStrictEqual([{ status: 'dirty' }]);
    expect(shown(rendered)).toContain('alice: A2');
    expect({ answers: after.personalAnswers, renders: after.renders }).toStrictEqual({
      answers: 0,
      renders: 1,
    });
  });

  it('is written by the next commit of what the view read, after an expiry that failed', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const alice = asserted();
    const first = await over(filename, clock);
    await first.kept(alice, note, { id: 'a' });
    // After the render's turn, which wrote the view's row ready after its answer.
    await first.stats();
    vi.spyOn(PersonalStore.prototype, 'dirtyOf').mockImplementationOnce(() => {
      throw new Error('The storage failed.');
    });
    onTestFinished(() => {
      vi.restoreAllMocks();
    });

    expect(() => {
      first.engine.expireKept({ user: 'alice' });
    }).toThrow('The storage failed.');

    await first.operate(alice, 'write', 'a', 'A2');
    await first.engine.close();
    // Written by that commit, before the authority starts again, as above.
    const marked = statusesOf(filename);
    const second = await over(filename, clock);
    const rendered = await second.kept(alice, note, { id: 'a' });

    expect(marked).toStrictEqual([{ status: 'dirty' }]);
    expect(shown(rendered)).toContain('alice: A2');
  });
});

describe('a row an authority reads as it starts', () => {
  it('is let go of where its key is not of its own build, user, root and props', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await over(filename, clock);
    await first.kept(asserted(), note, { id: 'a' });
    await first.engine.close();
    // Alice's row, under the key Bob's view of the same root would be kept by.
    const raw = new DatabaseSync(filename);
    raw
      .prepare('UPDATE personal_views SET key = ?')
      .run(personalKey(BUILD, 'bob', { component: note.component, props: { id: 'a' } }));
    raw.close();

    const second = await over(filename, clock);
    const opened = await second.stats();
    const bob = await second.kept(asserted('bob'), note, { id: 'a' });

    expect(opened.personalViews).toBe(0);
    expect(shown(bob)).toContain('bob: A');
    expect(shown(bob)).not.toContain('alice');
  });
});

describe('how many personal views are kept', () => {
  it('keeps 64 of a user, letting go of the one used longest ago', async () => {
    const { kept, stats } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    for (let n = 0; n <= 64; n += 1) {
      await kept(alice, numbered, { n });
    }
    await kept(bob, numbered, { n: 0 });
    const before = await stats();

    await kept(alice, numbered, { n: 1 });
    const used = await stats();
    await kept(alice, numbered, { n: 0 });
    const after = await stats();

    expect(before.personalViews).toBe(65);
    expect(counted(before, used, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(counted(used, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    // Alice's view of 0 again in place of the one she used longest ago, of 2; Bob's kept.
    expect(after.personalViews).toBe(65);

    await kept(alice, numbered, { n: 3 });
    await kept(bob, numbered, { n: 0 });
    const last = await stats();
    await kept(alice, numbered, { n: 2 });

    expect(counted(after, last, ['personalAnswers'])).toStrictEqual({ personalAnswers: 2 });
    expect(counted(last, await stats(), ['renders'])).toStrictEqual({ renders: 1 });
  });

  it('keeps no view whose body is over 256 KiB', async () => {
    const { kept, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, sized, { size: 300_000 });
    await kept(alice, sized, { size: 1000 });
    const before = await stats();

    await kept(alice, sized, { size: 300_000 });
    await kept(alice, sized, { size: 1000 });
    const after = await stats();

    expect(counted(before, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 1,
    });
    expect(after.personalViews).toBe(1);
  });
});
