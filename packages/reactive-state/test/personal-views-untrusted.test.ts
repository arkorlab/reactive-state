import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { nodeSql } from '../src/authority/node-sql.ts';
import type { SqlDriver } from '../src/authority/sql.ts';
import { asserted, counted, note, openedOf, START } from './support/personal-views.ts';

/**
 * The registry of personal views where a mark of its rows could not be written — an expiry's
 * (`expireKept`), whose statement the storage refused: the views stay dirty in memory, answered no
 * more in this life; the registry forgets the revision its rows were trusted by, so that a start
 * reads none of them where that small write lands; and it writes every row dirty behind the failure,
 * 1 s, 2 s, 4 s … on, 30 s at most, until that lands, which has it trusted again. What is left is
 * storage that refuses every write, then a start of the object, within the day of the views.
 */

const NOTE_A = { id: 'a' };
const NOTE_B = { id: 'b' };
/** The statement that marks the user's rows dirty (`PersonalStore.dirtyOf`). */
const MARK_USER = /^UPDATE personal_views SET status = 'dirty' WHERE user = \?$/u;
/** The one that marks every row dirty, as the registry is trusted again (`PersonalStore.retrust`). */
const MARK_ALL = /^UPDATE personal_views SET status = 'dirty'$/u;
/** The one that forgets the revision the rows are trusted by (`PersonalStore.forgetRevision`). */
const FORGET = /^DELETE FROM meta WHERE key = \?$/u;

/** A file for the authority's database, removed as the test ends. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-untrusted-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

/** `sql`, of which a write of a statement `failing` holds a pattern of is refused, as storage may. */
function refusing(sql: SqlDriver): { readonly driver: SqlDriver; readonly failing: RegExp[] } {
  const failing: RegExp[] = [];
  const driver: SqlDriver = {
    all: (query, ...parameters) => sql.all(query, ...parameters),
    close: () => {
      sql.close();
    },
    get: (query, ...parameters) => sql.get(query, ...parameters),
    run: (query, ...parameters) => {
      if (failing.some((pattern) => pattern.test(query))) {
        throw new Error('The storage refused the write.');
      }
      sql.run(query, ...parameters);
    },
    transaction: (body) => sql.transaction(body),
  };
  return { driver, failing };
}

/** Keeps what the registry tells of the writes it could not make out of the test's output. */
function quietLog(): void {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {
    /* The test asserts what the registry answers. */
  });
  onTestFinished(() => {
    errors.mockRestore();
  });
}

/**
 * An authority over a file whose storage refuses what `failing` says, Alice's view of the note `a`
 * kept and written; and one opened again over the same file, as the object starts again.
 */
async function openedAgain() {
  quietLog();
  const filename = await databaseFile();
  const clock = { now: START };
  const { driver, failing } = refusing(nodeSql(filename));
  const first = await openedOf({ sql: driver }, clock);
  const alice = asserted();
  await first.kept(alice, note, NOTE_A);
  // The turn after the answer writes the view's row.
  await first.stats();
  const again = async () => {
    await first.engine.close();
    return openedOf({ sql: nodeSql(filename) }, clock);
  };
  return { again, alice, failing, first };
}

describe('an expiry whose mark of the user’s rows the storage refused', () => {
  it('is written behind the failure with no further call: after a start the views evaluate, and the views kept since are answered', async () => {
    const { again, alice, failing, first } = await openedAgain();
    failing.push(MARK_USER);

    expect(() => {
      first.engine.expireKept({ user: 'alice' });
    }).toThrow('The storage refused the write.');

    failing.length = 0;
    const due = first.timers.delays();
    // The pump's evaluation of the view the expiry marked, 10 ms on, while the rows are untrusted:
    // it writes no row. (One after the retry landed writes its own, of after the expiry.)
    await first.elapse(10);
    await first.elapse(990);
    // Trusted again: a view kept from now on is written, and answered after a start.
    await first.kept(alice, note, NOTE_B);
    await first.stats();
    const second = await again();
    const before = await second.stats();
    await second.kept(alice, note, NOTE_A);
    const between = await second.stats();
    await second.kept(alice, note, NOTE_B);
    const after = await second.stats();

    expect(due).toContain(1000);
    expect(counted(before, between, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(counted(between, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
  });

  it('tries it again 1 s, 2 s, 4 s … on, 30 s at most, until it lands, and then no more', async () => {
    const { failing, first } = await openedAgain();
    failing.push(MARK_USER, MARK_ALL);

    expect(() => {
      first.engine.expireKept({ user: 'alice' });
    }).toThrow('The storage refused the write.');

    // The pump's evaluation of the view the expiry marked, 10 ms on, and its turn of what is left
    // once nothing is due: then the retry's wait alone.
    await first.elapse(10);
    await first.elapse(0);
    const waits: number[] = [];
    for (let tries = 0; tries < 7; tries += 1) {
      const [next = 0] = first.timers.delays();
      waits.push(next);
      await first.elapse(next);
    }
    failing.length = 0;
    const [last = 0] = first.timers.delays();
    await first.elapse(last);

    expect(waits).toStrictEqual([990, 2000, 4000, 8000, 16_000, 30_000, 30_000]);
    expect(first.timers.delays()).toStrictEqual([]);
  });

  it('forgets the revision the rows are trusted by where the mark and its tries are refused: a start reads no row', async () => {
    const { again, alice, failing, first } = await openedAgain();
    failing.push(MARK_USER, MARK_ALL);

    expect(() => {
      first.engine.expireKept({ user: 'alice' });
    }).toThrow('The storage refused the write.');

    await first.elapse(1000);
    await first.elapse(2000);
    const second = await again();
    const started = await second.stats();
    await second.kept(alice, note, NOTE_A);
    const after = await second.stats();

    expect(started.personalViews).toBe(0);
    expect(counted(started, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('answers nothing of what was kept of the user in this life where every write is refused (pin)', async () => {
    const { alice, failing, first } = await openedAgain();
    failing.push(MARK_USER, MARK_ALL, FORGET);

    expect(() => {
      first.engine.expireKept({ user: 'alice' });
    }).toThrow('The storage refused the write.');

    const before = await first.stats();
    await first.kept(alice, note, NOTE_A);

    expect(counted(before, await first.stats(), ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('reads no row after a start where a commit came while the registry was untrusted (pin)', async () => {
    const { again, alice, failing, first } = await openedAgain();
    failing.push(MARK_USER, MARK_ALL, FORGET);

    expect(() => {
      first.engine.expireKept({ user: 'alice' });
    }).toThrow('The storage refused the write.');

    await first.operate(asserted('bob', 'k-bob'), 'write', 'b', 'B2');
    const second = await again();
    const started = await second.stats();
    await second.kept(alice, note, NOTE_A);

    expect(started.personalViews).toBe(0);
  });

  it('answers the view of before the expiry after a start where every write was refused and no commit came: the known limit (pin)', async () => {
    const { again, alice, failing, first } = await openedAgain();
    failing.push(MARK_USER, MARK_ALL, FORGET);

    expect(() => {
      first.engine.expireKept({ user: 'alice' });
    }).toThrow('The storage refused the write.');

    const second = await again();
    const before = await second.stats();
    await second.kept(alice, note, NOTE_A);

    expect(counted(before, await second.stats(), ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
  });
});
