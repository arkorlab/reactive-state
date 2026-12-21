import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { pgTable, text as column } from 'drizzle-orm/pg-core';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { RowChange } from '../src/authority/dependencies.ts';
import { AuthorityEngine } from '../src/authority/engine.ts';
import { ExternalTail } from '../src/authority/external-tail.ts';
import type { ExternalChange, ExternalStore } from '../src/authority/external.ts';
import { startAuthority } from '../src/authority/index.ts';
import type { AuthorityEngineOptions, CommitEvent } from '../src/authority/model.ts';
import { Engine } from '../src/authority/node-engine.ts';
import { nodeSql } from '../src/authority/node-sql.ts';
import { HOST, type Hosting } from '../src/authority/parts.ts';
import type { SqlDriver, SqlParameter } from '../src/authority/sql.ts';
import { nextTurn } from '../src/authority/turns.ts';
import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../src/program.ts';
import { GENERATION_HEADER, type RouteRegistration } from '../src/routing.ts';
import { type AnyDatabase, definitionOf } from '../src/server/schema.ts';
import { DEFAULT_NAMESPACE, logOf } from '../src/sql/capture.ts';
import { reactiveDb } from '../src/sql/db.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { keyDigest } from '../src/sql/reads.ts';
import { type LocalD1, localD1 } from '../src/sql/sqlite/local-d1.ts';
import { openedWith } from './support/drizzle.ts';
import { logStore, readingThrough } from './support/follow-store.ts';
import { itemsReadThrough, itemTables } from './support/followed-items.ts';

/**
 * Where the authority is in a followed store's log, kept in its own database across a start: read
 * at the follower's first read of the log, and saved after each commit of what a read told. An
 * authority that starts again over its file reads on from there — nothing where the log did not
 * move, and what it gained while no authority ran — and takes every table of the store for changed
 * only where it kept no place, or the log is another: of another epoch, let go of past the place,
 * or behind it.
 */

const BUILD = 'b_external_place';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** Past the while a commit leaves a view before it is evaluated again. */
const SETTLED_MS = 150;
/** A page of the log, as the follower asks for one. */
const PAGE = 200;
/** What a first read of a log asks from: past every entry, for the head alone. */
const FROM_THE_HEAD = Number.MAX_SAFE_INTEGER;
/** The store's name of the one table of `support/followed-items.ts`. */
const STORE = 'remote';
/** How many entries a turn of the authority's reads reaches: ten pages. */
const A_TURN = 2000;
/** Long enough for a database's clock, of milliseconds, to tell a later write from an earlier read. */
const CLOCK_MOVES_MS = 20;
/** How far a database's clock of this machine may be from the test's own, at the very most. */
const A_MINUTE_MS = 60_000;

/**
 * A stand-in of a follow's store: a log of `table` the test writes, prunes, rewinds and makes anew.
 * Of a `clock`, it stamps each entry as it is written and each page as it is read, as a log that
 * keeps its own clock does; of none, it answers neither, as a store that tells no time.
 */
function log(table = 'items', clock?: { now: number }) {
  const state = { entries: [] as ExternalChange[], epoch: 'log', head: 0 };
  const read = vi.fn<ExternalStore['changes']>((since, limit) => {
    const [first] = state.entries;
    return Promise.resolve({
      changes: state.entries.filter((entry) => entry.seq > since).slice(0, limit),
      epoch: state.epoch,
      // The first entry kept, or past the head once none is: `0` of a log that never held one.
      floor: first?.seq ?? (state.head === 0 ? 0 : state.head + 1),
      head: state.head,
      ...(clock !== undefined && { now: clock.now }),
    });
  });
  return {
    /** The log made anew, of another epoch, numbered from its first again. */
    anew: (epoch: string) => {
      Object.assign(state, { entries: [], epoch, head: 0 });
    },
    /** Lets go of each entry up to `seq`, as a prune does: the head stays. */
    prune: (seq: number) => {
      state.entries = state.entries.filter((entry) => entry.seq > seq);
    },
    read,
    /** The log as it was at `seq`, as of a database restored: what came after is gone. */
    rewind: (seq: number) => {
      state.entries = state.entries.filter((entry) => entry.seq <= seq);
      state.head = seq;
    },
    store: logStore(read),
    /** An entry of the row `id`, deleted: what its key held before, as a follow's log keeps it. */
    write: (id: string) => {
      state.head += 1;
      state.entries.push({
        after: null,
        ...(clock !== undefined && { at: clock.now }),
        before: { k_id: keyDigest(id) },
        id,
        seq: state.head,
        table,
      });
    },
  };
}

/** A directory of the test's own, removed as it ends. */
function directory(): string {
  const made = mkdtempSync(path.join(tmpdir(), 'reactive-state-place-'));
  onTestFinished(() => {
    rmSync(made, { force: true, recursive: true });
  });
  return made;
}

/** A file of an authority's own, in a directory removed as the test ends. */
function authorityFile(): string {
  return path.join(directory(), 'authority.sqlite');
}

/** What a commit's rows name, each as its table, its record and what is not known of it. */
function namedBy(rows: readonly RowChange[]): readonly (readonly string[])[] {
  return rows.map((row) => [row.table, row.id, row.unknown ?? 'known']);
}

/** Every table of `tables`, as a commit names one whose records nothing tells of. */
function everyTableOf(tables: Iterable<string>): readonly (readonly string[])[] {
  return [...tables].map((table) => [table, '', 'table']);
}

/** What a commit of every table of the one store of `support/followed-items.ts` names. */
const EVERY_TABLE = everyTableOf(itemTables().keys());

/**
 * An authority of no program over `filename` — of memory alone, of none — following `database`:
 * each commit it announces, as what its rows name.
 */
function authorityOver(filename: string | undefined, database: AnyDatabase) {
  const engine = new Engine({
    buildId: BUILD,
    database,
    externalPollMs: IDLE_POLL_MS,
    ...(filename !== undefined && { filename }),
    programs: [],
  });
  const commits: (readonly (readonly string[])[])[] = [];
  engine.onCommit((event: CommitEvent) => {
    commits.push(namedBy(event.rows));
  });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= engine.close();
    return closing;
  };
  onTestFinished(close);
  return { close, commits, engine };
}

/** What the authority's file `filename` keeps under `key` of its `meta`, as it was written. */
function keptIn(filename: string, key: string): string | undefined {
  using file = new DatabaseSync(filename, { readOnly: true });
  const row = file.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row === undefined ? undefined : String(row['value']);
}

/** The place the authority's file `filename` keeps of the log of `store`. */
function placeIn(filename: string, store = STORE): unknown {
  const kept = keptIn(filename, `log_place:${store}`);
  return kept === undefined ? undefined : JSON.parse(kept);
}

/** Writes `value` as the place the authority's file `filename` keeps of the store's log. */
function keepIn(filename: string, value: string): void {
  using file = new DatabaseSync(filename);
  file.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)').run(`log_place:${STORE}`, value);
}

/** Where each read of `source`'s log asked from, in order. */
function askedFrom(source: ReturnType<typeof log>): readonly number[] {
  return source.read.mock.calls.map(([since]) => since);
}

/**
 * An authority over `filename` that read `source`'s log of two entries once, and closed: its place
 * is the log's second entry.
 */
async function startedOnce(filename: string, source: ReturnType<typeof log>): Promise<void> {
  source.write('one');
  source.write('two');
  const first = authorityOver(filename, itemsReadThrough(source.store));
  await first.engine.poke();
  await first.close();
  source.read.mockClear();
}

describe('the place of a followed store’s log, kept across a start', () => {
  it('keeps where its first read of a log found it, a commit of every table as ever', async () => {
    const filename = authorityFile();
    const source = log();
    source.write('one');
    source.write('two');
    const { close, commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    // Of no place kept: from the head, every record of the store's tables taken for changed, once.
    expect(askedFrom(source)).toStrictEqual([FROM_THE_HEAD]);
    expect(commits).toStrictEqual([EVERY_TABLE]);

    await close();

    expect(placeIn(filename)).toStrictEqual({ epoch: 'log', seq: 2 });
  });

  it('reads on from the place it kept as it starts again, and commits nothing of a log that did not move', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));
    const revision = engine.revision();

    await engine.poke();

    expect(source.read.mock.calls).toStrictEqual([[2, PAGE]]);
    expect(commits).toStrictEqual([]);
    expect(engine.revision()).toBe(revision);
  });

  it('tells of what the log gained while no authority ran, and of that alone', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    source.write('three');
    const { close, commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    expect(askedFrom(source)).toStrictEqual([2]);
    expect(commits).toStrictEqual([[['items', 'three', 'known']]]);

    await close();

    expect(placeIn(filename)).toStrictEqual({ epoch: 'log', seq: 3 });
  });

  it('takes every table for changed where the log is of another epoch than the place it kept', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    // As long as the one before and longer, of every entry still: its epoch alone tells it apart.
    source.anew('made anew');
    source.write('other');
    source.write('another');
    source.write('a third');
    const { close, commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    // One read, from the place kept: the entry past it is another log's, and is told as no row.
    expect(askedFrom(source)).toStrictEqual([2]);
    expect(commits).toStrictEqual([EVERY_TABLE]);

    await close();

    expect(placeIn(filename)).toStrictEqual({ epoch: 'made anew', seq: 3 });
  });

  it('takes every table for changed where the log let go of entries past the place it kept', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    source.write('three');
    source.write('four');
    source.write('five');
    // The third and the fourth are gone: the floor is the fifth, past the place's next.
    source.prune(4);
    const { close, commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    expect(askedFrom(source)).toStrictEqual([2]);
    expect(commits).toStrictEqual([EVERY_TABLE]);

    await close();

    expect(placeIn(filename)).toStrictEqual({ epoch: 'log', seq: 5 });
  });

  it('reads on past entries a prune let go of up to the place it kept', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    // Every entry read is gone, and none came: the floor is the place's next.
    source.prune(2);
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    expect(askedFrom(source)).toStrictEqual([2]);
    expect(commits).toStrictEqual([]);
  });

  it('takes every table for changed where the log’s head is behind the place it kept', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    source.rewind(1);
    const { close, commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    expect(askedFrom(source)).toStrictEqual([2]);
    expect(commits).toStrictEqual([EVERY_TABLE]);

    await close();

    expect(placeIn(filename)).toStrictEqual({ epoch: 'log', seq: 1 });
  });

  it('reads the same page again where its place was not saved after the page’s commit', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    const before = keptIn(filename, `log_place:${STORE}`) ?? '';
    source.write('three');
    const second = authorityOver(filename, itemsReadThrough(source.store));
    await second.engine.poke();
    await second.close();
    // As of an authority that ended between the commit and the save: the place is the one before.
    keepIn(filename, before);
    source.read.mockClear();
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    // The page is told once more than it need be, and nothing of it is lost.
    expect(second.commits).toStrictEqual([[['items', 'three', 'known']]]);
    expect(askedFrom(source)).toStrictEqual([2]);
    expect(commits).toStrictEqual([[['items', 'three', 'known']]]);
  });

  it.each([
    ['no JSON', 'log@2'],
    ['a list', '[2]'],
    ['nothing', 'null'],
    ['a number', '2'],
    ['of no epoch', '{"seq":2}'],
    ['of an empty epoch', '{"epoch":"","seq":2}'],
    ['of an epoch that is no text', '{"epoch":7,"seq":2}'],
    ['of no entry', '{"epoch":"log"}'],
    ['of an entry before the first', '{"epoch":"log","seq":-1}'],
    ['of an entry that is no whole number', '{"epoch":"log","seq":1.5}'],
    ['of an entry that is text', '{"epoch":"log","seq":"2"}'],
    ['of an entry past a safe number', '{"epoch":"log","seq":9007199254740992}'],
  ])('takes what it kept for no place where it is %s', async (_what, value) => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    keepIn(filename, value);
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    expect(askedFrom(source)).toStrictEqual([FROM_THE_HEAD]);
    expect(commits).toStrictEqual([EVERY_TABLE]);
  });

  it('keeps the place of its first read in place of what it kept that is none', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    keepIn(filename, '{"epoch":"log"}');
    const { close, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();
    await close();

    expect(placeIn(filename)).toStrictEqual({ epoch: 'log', seq: 2 });
  });

  it('keeps no place of an authority of memory alone', async () => {
    const source = log();
    source.write('one');
    const first = authorityOver(undefined, itemsReadThrough(source.store));
    await first.engine.poke();
    await first.close();
    source.read.mockClear();
    const { commits, engine } = authorityOver(undefined, itemsReadThrough(source.store));

    await engine.poke();

    expect(askedFrom(source)).toStrictEqual([FROM_THE_HEAD]);
    expect(commits).toStrictEqual([EVERY_TABLE]);
  });
});

/** Two tables, each of a store of its own: what one authority follows two logs by. */
const drafts = pgTable('drafts', { id: column().primaryKey(), title: column() });
const notes = pgTable('notes', { id: column().primaryKey(), body: column() });

/** A database of `drafts`, of the store `first`, and of `notes`, of the store `second`, where asked. */
function declared(both = true) {
  const first = followDrizzle({ drafts }, { store: 'first' });
  return both
    ? followedDb(first, followDrizzle({ notes }, { store: 'second' }))
    : followedDb(first);
}

describe('the places of two stores', () => {
  it('keeps each store’s place by its name: of two logs, what the one that moved tells is told alone', async () => {
    const filename = authorityFile();
    const [first, second] = [log('drafts'), log('notes')];
    const stores = { first: () => first.store, second: () => second.store };
    first.write('a');
    second.write('b');
    second.write('c');
    const once = authorityOver(filename, readingThrough(declared(), stores));
    await once.engine.poke();
    await once.close();
    second.write('d');
    first.read.mockClear();
    second.read.mockClear();
    const { close, commits, engine } = authorityOver(filename, readingThrough(declared(), stores));

    await engine.poke();

    expect([askedFrom(first), askedFrom(second)]).toStrictEqual([[1], [2]]);
    expect(commits).toStrictEqual([[['notes', 'd', 'known']]]);

    await close();

    expect([placeIn(filename, 'first'), placeIn(filename, 'second')]).toStrictEqual([
      { epoch: 'log', seq: 1 },
      { epoch: 'log', seq: 3 },
    ]);
  });

  it('leaves the place of a store its database holds no more, and reads on from it once it is back', async () => {
    const filename = authorityFile();
    const [first, second] = [log('drafts'), log('notes')];
    const stores = { first: () => first.store, second: () => second.store };
    second.write('b');
    const both = authorityOver(filename, readingThrough(declared(), stores));
    await both.engine.poke();
    await both.close();
    const kept = placeIn(filename, 'second');
    second.read.mockClear();
    // An authority of the first store alone: the second's log gains an entry it never reads.
    const alone = authorityOver(filename, readingThrough(declared(false), stores));
    second.write('c');
    await alone.engine.poke();
    await alone.close();

    expect(kept).toStrictEqual({ epoch: 'log', seq: 1 });
    expect(askedFrom(second)).toStrictEqual([]);
    expect(placeIn(filename, 'second')).toStrictEqual(kept);

    const { commits, engine } = authorityOver(filename, readingThrough(declared(), stores));
    await engine.poke();

    expect(askedFrom(second)).toStrictEqual([1]);
    expect(commits).toStrictEqual([[['notes', 'c', 'known']]]);
  });
});

/**
 * An authority over `filename` that read `source`'s log of two entries once, by `clock`, and
 * closed: the entries stamped 10 and 20 and the read 30, which its place — the second entry — is
 * kept with.
 */
async function startedOnceBy(
  filename: string,
  source: ReturnType<typeof log>,
  clock: { now: number },
): Promise<void> {
  clock.now = 10;
  source.write('one');
  clock.now = 20;
  source.write('two');
  clock.now = 30;
  const first = authorityOver(filename, itemsReadThrough(source.store));
  await first.engine.poke();
  await first.close();
  source.read.mockClear();
}

describe('a log written again past the place it kept', () => {
  it('keeps the log’s clock with its place: a read’s own, or the stamp of the last entry it read where that is later', async () => {
    const filename = authorityFile();
    const clock = { now: 0 };
    const source = log('items', clock);
    await startedOnceBy(filename, source, clock);
    const first = placeIn(filename);
    // An entry stamped after the clock of the read that tells of it, as a replica's runs behind.
    clock.now = 50;
    source.write('three');
    clock.now = 40;
    const second = authorityOver(filename, itemsReadThrough(source.store));
    await second.engine.poke();
    await second.close();
    const behind = placeIn(filename);
    clock.now = 60;
    source.write('four');
    clock.now = 70;
    const third = authorityOver(filename, itemsReadThrough(source.store));
    await third.engine.poke();
    await third.close();

    expect([first, behind, placeIn(filename)]).toStrictEqual([
      { at: 30, epoch: 'log', seq: 2 },
      { at: 50, epoch: 'log', seq: 3 },
      { at: 70, epoch: 'log', seq: 4 },
    ]);
    expect([second.commits, third.commits]).toStrictEqual([
      [[['items', 'three', 'known']]],
      [[['items', 'four', 'known']]],
    ]);
  });

  it('asks one entry back at its first read alone, and tells nothing of the entry at its place', async () => {
    const filename = authorityFile();
    const clock = { now: 0 };
    const source = log('items', clock);
    await startedOnceBy(filename, source, clock);
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();
    await engine.poke();

    expect(askedFrom(source)).toStrictEqual([1, 2]);
    expect(commits).toStrictEqual([]);
  });

  it('takes every table for changed where the entry at its place was written after the place was kept', async () => {
    const filename = authorityFile();
    const clock = { now: 0 };
    const source = log('items', clock);
    await startedOnceBy(filename, source, clock);
    // As of a database restored to its first entry, and written past the place since.
    source.rewind(1);
    clock.now = 50;
    source.write('again');
    source.write('more');
    clock.now = 60;
    const { close, commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    // The entry numbered as the place is another history's, and so is whatever stands before it.
    expect(askedFrom(source)).toStrictEqual([1]);
    expect(commits).toStrictEqual([EVERY_TABLE]);

    await close();

    expect(placeIn(filename)).toStrictEqual({ at: 60, epoch: 'log', seq: 3 });
  });

  it('tells nothing of the entry at its place where it is stamped as the place is', async () => {
    const filename = authorityFile();
    // One clock for the entries and the read: the place is kept with the stamp of its own entry.
    const source = log('items', { now: 30 });
    source.write('one');
    source.write('two');
    const first = authorityOver(filename, itemsReadThrough(source.store));
    await first.engine.poke();
    await first.close();
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    expect(commits).toStrictEqual([]);
  });

  it('holds nothing to a stamp where the entry at its place was let go of', async () => {
    const filename = authorityFile();
    const clock = { now: 0 };
    const source = log('items', clock);
    await startedOnceBy(filename, source, clock);
    // The floor is the place's next: no entry numbered as the place is there to read.
    source.prune(2);
    clock.now = 50;
    source.write('three');
    clock.now = 60;
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    expect(commits).toStrictEqual([[['items', 'three', 'known']]]);
  });

  it('reads on from a place kept with no clock, and holds no entry to one', async () => {
    const filename = authorityFile();
    const clock = { now: 0 };
    const source = log('items', clock);
    await startedOnceBy(filename, source, clock);
    // As an authority of before the clock was kept wrote its place: of no stamp to hold an entry to.
    keepIn(filename, '{"epoch":"log","seq":2}');
    source.rewind(1);
    clock.now = 50;
    source.write('again');
    source.write('more');
    clock.now = 60;
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    // Asked from the place itself, and read on from: what was written again under it goes untold.
    expect(askedFrom(source)).toStrictEqual([2]);
    expect(commits).toStrictEqual([[['items', 'more', 'known']]]);
  });

  it('keeps the clock with a place kept with none, once a read has told of the log', async () => {
    const filename = authorityFile();
    const clock = { now: 0 };
    const source = log('items', clock);
    await startedOnceBy(filename, source, clock);
    keepIn(filename, '{"epoch":"log","seq":2}');
    clock.now = 50;
    source.write('three');
    const { close, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();
    await close();

    expect(placeIn(filename)).toStrictEqual({ at: 50, epoch: 'log', seq: 3 });
  });

  it('asks a log of no entry from its first, of a place before any', async () => {
    const filename = authorityFile();
    const source = log('items', { now: 30 });
    const first = authorityOver(filename, itemsReadThrough(source.store));
    await first.engine.poke();
    await first.close();
    source.read.mockClear();
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    // No entry is numbered before the first: nothing is asked back of a place of none.
    expect(placeIn(filename)).toStrictEqual({ at: 30, epoch: 'log', seq: 0 });
    expect(askedFrom(source)).toStrictEqual([0]);
    expect(commits).toStrictEqual([]);
  });

  it('keeps the stamp of the entry at its place through a later page read by a clock behind it', async () => {
    const filename = authorityFile();
    const clock = { now: 0 };
    const source = log('items', clock);
    await startedOnceBy(filename, source, clock);
    // With the entry asked back, a first page exactly full: the read goes on to a page of none.
    clock.now = 100;
    for (let written = 1; written < PAGE; written += 1) source.write(`later-${String(written)}`);
    const page = source.read.getMockImplementation();
    source.read.mockImplementationOnce(async (since, limit) => {
      const answered = await page?.(since, limit);
      // The next page is read by a clock behind the one that stamped the entries.
      clock.now = 35;
      return answered ?? Promise.reject(new Error('No log is read.'));
    });
    const second = authorityOver(filename, itemsReadThrough(source.store));
    await second.engine.poke();
    await second.close();
    const kept = placeIn(filename);
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    // The place is the last entry, stamped 100: kept with that, not with the clock of the page of
    // none read after it, which the entry would be taken for written after.
    expect(kept).toStrictEqual({ at: 100, epoch: 'log', seq: PAGE + 1 });
    expect(commits).toStrictEqual([]);
  });

  it('reads a full page on from the entry it asked back, each entry told once', async () => {
    const filename = authorityFile();
    const clock = { now: 0 };
    const source = log('items', clock);
    await startedOnceBy(filename, source, clock);
    clock.now = 40;
    const written = Array.from({ length: PAGE }, (_, index) => `later-${String(index)}`);
    for (const id of written) source.write(id);
    clock.now = 50;
    const { commits, engine } = authorityOver(filename, itemsReadThrough(source.store));

    await engine.poke();

    // The first page is full of the entry asked back and 199 after it: the next goes on from its last.
    expect(askedFrom(source)).toStrictEqual([1, PAGE + 1]);
    expect(commits).toHaveLength(1);
    expect(commits[0]?.map(([, id]) => id)).toStrictEqual(written);
  });
});

/** A root that reads no table: what a page's first render is, of an authority that follows a store. */
const plain: ComponentProgram = {
  buildId: BUILD,
  component: 'components/plain',
  evaluate: (_props: unknown, $: RenderScope) => Promise.resolve($.h('p', null, 'plain')),
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/** A statement the authority ran of its own SQLite: whether it wrote, and what it was bound with. */
interface Statement {
  readonly writes: boolean;
  readonly parameters: readonly SqlParameter[];
}

/** Node's driver over `filename`, each statement the authority runs through it noted in `ran`. */
function noting(filename: string): { readonly driver: SqlDriver; readonly ran: Statement[] } {
  const node = nodeSql(filename);
  const ran: Statement[] = [];
  return {
    driver: {
      all: (query, ...parameters) => {
        ran.push({ parameters, writes: false });
        return node.all(query, ...parameters);
      },
      close: () => {
        node.close();
      },
      get: (query, ...parameters) => {
        ran.push({ parameters, writes: false });
        return node.get(query, ...parameters);
      },
      run: (query, ...parameters) => {
        ran.push({ parameters, writes: true });
        node.run(query, ...parameters);
      },
      transaction: (body) => node.transaction(body),
    },
    ran,
  };
}

describe('what a start reads and writes of the place', () => {
  it('reads its place at its first read of the log alone, and writes nothing where the log did not move', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    const { driver, ran } = noting(filename);
    const ofThePlace = (): readonly Statement[] =>
      ran.filter((each) => each.parameters.includes(`log_place:${STORE}`));
    const written = (): number => ran.filter((each) => each.writes).length;
    const engine = new AuthorityEngine({
      buildId: BUILD,
      database: itemsReadThrough(source.store),
      externalPollMs: IDLE_POLL_MS,
      programs: [plain],
      sql: driver,
    });
    onTestFinished(async () => {
      await engine.close();
    });
    const { sessionId } = await engine.login('alice');
    await engine.render(sessionId, { build: BUILD, component: plain.component, props: {} });

    // A start, and a first render: nothing of the place is read yet, nor any log.
    expect(ofThePlace()).toStrictEqual([]);
    expect(askedFrom(source)).toStrictEqual([]);

    const before = written();
    await engine.poke();

    expect(ofThePlace()).toStrictEqual([{ parameters: [`log_place:${STORE}`], writes: false }]);
    expect(written()).toBe(before);

    await engine.poke();

    // Read once, of a life: the place is the follower's from then on.
    expect(ofThePlace()).toHaveLength(1);
    expect(written()).toBe(before);
    expect(askedFrom(source)).toStrictEqual([2, 2]);
  });
});

const SUSPENSE = moduleRef('react', 'Suspense');
/** What the page of the case below waits for before it renders: the save of the place, there. */
const pageWaits: { for: Promise<void> | undefined } = { for: undefined };

/** A part inside a `<Suspense>`, which a render asked to defer leaves to its second step. */
const visitPart: ComponentProgram = {
  buildId: BUILD,
  component: 'components/visit-part',
  evaluate: (_props: unknown, $: RenderScope) => Promise.resolve($.h('p', null, 'the part')),
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/**
 * A page of that part, of the visit its props number, which reads no table and writes nothing: a
 * render of another visit is one the memo holds no part of, so it defers again.
 */
const visitPage: ComponentProgram = {
  buildId: BUILD,
  component: 'components/visit-page',
  evaluate: async (props: unknown, $: RenderScope) => {
    await pageWaits.for;
    const { visit } = props as { readonly visit: number };
    const fallback = $.h('p', null, 'Loading');
    const deferred = $.h(componentRef(visitPart.component), { visit });
    return $.h('main', null, $.h(SUSPENSE, { fallback }, deferred));
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

describe('a place saved while another call holds the queue', () => {
  it('answers a render queued behind the commit, and runs its second step once the save is confirmed', async () => {
    const filename = authorityFile();
    const source = log();
    await startedOnce(filename, source);
    const { driver, ran } = noting(filename);
    const saved = Promise.withResolvers<undefined>();
    const noted: SqlDriver = {
      ...driver,
      run: (query, ...parameters) => {
        driver.run(query, ...parameters);
        if (parameters.includes(`log_place:${STORE}`)) saved.resolve(undefined);
      },
    };
    const confirmed = vi.fn<() => Promise<void>>(() => Promise.resolve());
    // As a Durable Object hands its engine a host: what confirms a write, and keeps what runs on.
    const hosted: AuthorityEngineOptions & Hosting = {
      buildId: BUILD,
      database: itemsReadThrough(source.store),
      externalPollMs: IDLE_POLL_MS,
      [HOST]: {
        confirmed,
        keep: () => {
          // A host of a test, which lets go of nothing.
        },
      },
      programs: [visitPage, visitPart],
      sql: noted,
    };
    const engine = new AuthorityEngine(hosted);
    onTestFinished(async () => {
      await engine.close();
    });
    const { sessionId } = await engine.login('alice');
    const visitOf = (visit: number) => {
      const props = { visit };
      return { build: BUILD, component: visitPage.component, defer: true, props };
    };
    // A render of its own, with no commit before it: its turn wrote nothing, and waits for none.
    const alone = await engine.render(sessionId, visitOf(1));
    await alone.parts;
    const waited = confirmed.mock.calls.length;
    // The next render enters the queue inside the commit's turn, so directly behind it, and holds
    // its turn until the place is saved: the save lands inside the render's turn.
    pageWaits.for = saved.promise;
    onTestFinished(() => {
      pageWaits.for = undefined;
    });
    const queued: { render?: ReturnType<AuthorityEngine['render']> } = {};
    engine.onCommit(() => {
      queued.render ??= engine.render(sessionId, visitOf(2));
    });
    source.write('three');

    await engine.poke();
    const rendered = await queued.render;
    const parts = await rendered?.parts;

    // Its turn takes the save for a write of its own: it answers as ever, and its second step runs
    // once the host has confirmed what was written.
    expect([alone.frame.deferred, waited]).toStrictEqual([true, 0]);
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(rendered?.frame.deferred).toBe(true);
    expect(parts).toMatchObject({ ok: true });
    expect(JSON.stringify(parts)).toContain('the part');
    expect(
      ran.filter((each) => each.writes && each.parameters.includes(`log_place:${STORE}`)),
    ).toHaveLength(1);
  });
});

/** A tail of `source`'s log of `items`, whose commits `ingest` stands in for and places `places`. */
function tailOf(
  source: ReturnType<typeof log>,
  ingest: (rows: readonly RowChange[]) => Promise<void>,
  kept?: { readonly epoch: string; readonly seq: number },
) {
  const places = {
    keep: vi.fn<(store: string, place: { readonly epoch: string; readonly seq: number }) => void>(),
    of: vi.fn<(store: string) => { readonly epoch: string; readonly seq: number } | undefined>(
      () => kept,
    ),
  };
  const tail = new ExternalTail({
    ingest,
    places,
    // What a failed read is told through: the test reads its rejection.
    report: vi.fn(),
    stores: new Map([['items', source.store]]),
    tables: itemTables(),
  });
  onTestFinished(() => {
    tail.stop();
  });
  return { places, tail };
}

describe('saving the place of a store’s log', () => {
  it('saves the place a read reached once what it told is committed, and not before', async () => {
    const source = log();
    const order: string[] = [];
    const { places, tail } = tailOf(source, async () => {
      await nextTurn();
      order.push('committed');
    });
    places.keep.mockImplementation((store, place) => {
      order.push(`saved ${store} ${place.epoch}@${String(place.seq)}`);
    });

    await tail.read();
    source.write('one');
    await tail.read();

    expect(order).toStrictEqual([
      'committed',
      `saved ${STORE} log@0`,
      'committed',
      `saved ${STORE} log@1`,
    ]);
  });

  it('asks for the place it kept at its first read alone, by the store’s name', async () => {
    const source = log();
    source.write('one');
    source.write('two');
    const told: (readonly (readonly string[])[])[] = [];
    const { places, tail } = tailOf(
      source,
      (rows) => {
        told.push(namedBy(rows));
        return Promise.resolve();
      },
      { epoch: 'log', seq: 1 },
    );

    expect(places.of).not.toHaveBeenCalled();

    await tail.read();
    await tail.read();

    expect(places.of.mock.calls).toStrictEqual([[STORE]]);
    expect(askedFrom(source)).toStrictEqual([1, 2]);
    expect(told).toStrictEqual([[['items', 'two', 'known']]]);
    expect(places.keep.mock.calls).toStrictEqual([[STORE, { epoch: 'log', seq: 2 }]]);
  });

  it('saves nothing of a commit that failed, and reads the page again', async () => {
    const source = log();
    const ingest = vi.fn<(rows: readonly RowChange[]) => Promise<void>>(() => Promise.resolve());
    const { places, tail } = tailOf(source, ingest, { epoch: 'log', seq: 0 });
    source.write('one');
    ingest.mockRejectedValueOnce(new Error('The local commit failed.'));

    await expect(tail.read()).rejects.toThrow('local commit failed');

    expect(places.keep).not.toHaveBeenCalled();

    await tail.read();

    expect(askedFrom(source)).toStrictEqual([0, 0]);
    expect(ingest.mock.calls.map(([rows]) => namedBy(rows))).toStrictEqual([
      [['items', 'one', 'known']],
      [['items', 'one', 'known']],
    ]);
    expect(places.keep.mock.calls).toStrictEqual([[STORE, { epoch: 'log', seq: 1 }]]);
  });

  it('takes a save that failed for a failed read: the page is read and committed again', async () => {
    const source = log();
    const ingest = vi.fn<(rows: readonly RowChange[]) => Promise<void>>(() => Promise.resolve());
    const { places, tail } = tailOf(source, ingest, { epoch: 'log', seq: 0 });
    source.write('one');
    places.keep.mockImplementationOnce(() => {
      throw new Error('The place could not be written.');
    });

    await expect(tail.read()).rejects.toThrow('could not be written');

    await tail.read();

    expect(askedFrom(source)).toStrictEqual([0, 0]);
    expect(ingest).toHaveBeenCalledTimes(2);
    expect(places.keep).toHaveBeenLastCalledWith(STORE, { epoch: 'log', seq: 1 });
  });

  it('saves nothing of a tail stopped while what a read told is committed', async () => {
    const source = log();
    const stopping: { tail?: ExternalTail } = {};
    const { places, tail } = tailOf(
      source,
      () => {
        stopping.tail?.stop();
        return Promise.resolve();
      },
      { epoch: 'log', seq: 0 },
    );
    source.write('one');
    stopping.tail = tail;

    await tail.read();

    expect(askedFrom(source)).toStrictEqual([0]);
    expect(places.keep).not.toHaveBeenCalled();
  });

  it('saves nothing of a tail stopped while it read the log, whose page is committed no more', async () => {
    const source = log();
    const ingest = vi.fn<(rows: readonly RowChange[]) => Promise<void>>(() => Promise.resolve());
    const { places, tail } = tailOf(source, ingest, { epoch: 'log', seq: 0 });
    source.write('one');
    const page = source.read.getMockImplementation();
    source.read.mockImplementationOnce(async (since, limit) => {
      tail.stop();
      return (await page?.(since, limit)) ?? Promise.reject(new Error('No log is read.'));
    });

    await tail.read();

    expect(askedFrom(source)).toStrictEqual([0]);
    expect(ingest).not.toHaveBeenCalled();
    expect(places.keep).not.toHaveBeenCalled();
  });
});

const cards = sqliteTable('cards', { id: text().primaryKey(), title: text().notNull() });
const labels = sqliteTable('labels', { id: text().primaryKey(), name: text().notNull() });
const d1Schema = { cards, labels };
const D1_DDL = [
  'CREATE TABLE cards (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)',
  'CREATE TABLE labels (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL)',
];
const D1_SEED = [
  "INSERT INTO cards VALUES ('c1', 'First')",
  "INSERT INTO labels VALUES ('l1', 'Urgent')",
];
/** The deployment of the stand-in site that renders the routes' pages. */
const DEPLOYMENT = 'dpl_place';

/** A route every visitor shares of the root `components/<name>`, at `/<name>`. */
function routeOf(name: string): RouteRegistration {
  return {
    blocking: true,
    middleware: [],
    page: `${name}/page.tsx`,
    params: [],
    props: {},
    root: `components/${name}`,
    route: `/${name}`,
    shared: true,
  };
}

/** Resolves once a view a commit changed would have been evaluated again behind it. */
async function settled(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, SETTLED_MS);
  });
}

/**
 * An application of two routes every visitor shares over a database of memory alone in D1's shape,
 * followed by its own log: `/card`, which reads the card `c1`, and `/label`, which reads the label
 * `l1`. Each start is an authority over `filename`, its site rendering each page as its root does;
 * `evaluated` counts each root's evaluations.
 */
async function sharedOverD1(filename: string) {
  const follow = followDrizzle(d1Schema, { store: 'app' });
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  const statements = [...D1_DDL, ...D1_SEED, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  const orm = drizzle(follow.client(binding) as never, { schema: d1Schema });
  const evaluated = { card: 0, label: 0 };
  const programOf = (name: 'card' | 'label'): ComponentProgram => {
    return {
      buildId: BUILD,
      component: `components/${name}`,
      evaluate: async (_props: unknown, $: RenderScope) => {
        evaluated[name] += 1;
        if (name === 'card') {
          const [card] = await orm.select().from(cards).where(eq(cards.id, 'c1'));
          return $.h('p', null, card?.title ?? 'none');
        }
        const [label] = await orm.select().from(labels).where(eq(labels.id, 'l1'));
        return $.h('p', null, label?.name ?? 'none');
      },
      protocolVersion: PROTOCOL_VERSION,
      updaters: {},
      writable: [],
    };
  };
  const start = () => {
    const engine = new Engine({
      buildId: BUILD,
      database: followedDb(follow),
      externalPollMs: IDLE_POLL_MS,
      filename,
      programs: [programOf('card'), programOf('label')],
      routes: [routeOf('card'), routeOf('label')],
    });
    engine.site(async (page, headers) => {
      const answer = await engine.renderShared(null, {
        build: BUILD,
        generation: headers[GENERATION_HEADER],
        props: {},
        route: page,
      });
      const view = answer.kind === 'shared' ? `g${String(answer.view.generation)}` : 'session';
      return new Response(`${JSON.stringify(answer.result.tree)}|${view}`, {
        headers: {
          'content-type': headers['rsc'] === '1' ? 'text/x-component' : 'text/html; charset=utf-8',
          'x-nextjs-deployment-id': DEPLOYMENT,
        },
      });
    });
    let closing: Promise<void> | undefined;
    const close = (): Promise<void> => {
      closing ??= engine.close();
      return closing;
    };
    onTestFinished(close);
    const ask = (url: string) =>
      engine.gate({ deployment: DEPLOYMENT, headers: {}, method: 'GET', route: url, url });
    return { ask, close, engine };
  };
  return { evaluated, orm, start };
}

/** Resolves once a database's clock has moved on: as a restore is no instant. */
async function clockMoved(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, CLOCK_MOVES_MS);
  });
}

/**
 * A database of memory alone in D1's shape, of the cards and the labels and their log, followed as
 * the store `app`: each start is an authority of no program over `filename`. `rewound` puts the log
 * back as it was at an entry — what a restore of the database to a past time leaves of it: the
 * entries after it gone, and the head back at it.
 */
async function overD1(filename: string) {
  const follow = followDrizzle(d1Schema, { store: 'app' });
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  const statements = [...D1_DDL, ...D1_SEED, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  follow.client(binding as never);
  const run = async (statement: string): Promise<void> => {
    await binding.prepare(statement).run();
  };
  return {
    everyTable: everyTableOf(definitionOf(followedDb(follow)).tables.keys()),
    head: async (): Promise<number> => {
      const last = binding.prepare("SELECT seq FROM sqlite_sequence WHERE name = '_rs_changes'");
      return Number(await last.first('seq'));
    },
    rewound: async (seq: number): Promise<void> => {
      await run(`DELETE FROM _rs_changes WHERE seq > ${String(seq)}`);
      await run(`UPDATE sqlite_sequence SET seq = ${String(seq)} WHERE name = '_rs_changes'`);
    },
    run,
    start: () => authorityOver(filename, followedDb(follow)),
  };
}

describe('a start over the application’s own database', () => {
  it('evaluates none of the views it kept of D1’s tables as it reads the log again, and the one a write changed meanwhile alone', async () => {
    const { evaluated, orm, start } = await sharedOverD1(authorityFile());
    const first = start();
    await first.engine.poke();
    await first.ask('/card');
    await first.ask('/label');
    const revision = first.engine.revision();
    await first.close();
    Object.assign(evaluated, { card: 0, label: 0 });
    const second = start();

    await second.engine.poke();
    await settled();

    // The log did not move: no commit, and no view evaluated of none asked for.
    expect(second.engine.revision()).toBe(revision);
    expect(evaluated).toStrictEqual({ card: 0, label: 0 });

    await second.close();
    await orm.update(labels).set({ name: 'Later' }).where(eq(labels.id, 'l1'));
    const third = start();
    await third.engine.poke();

    await vi.waitFor(() => {
      expect(evaluated.label).toBe(1);
    });
    await settled();

    // The label's row, written while no authority ran: its view alone is evaluated again.
    expect(third.engine.revision()).toBe(revision + 1);
    expect(evaluated).toStrictEqual({ card: 0, label: 1 });
  });

  it('reads on over PostgreSQL’s log, as a store of another start reads it', async () => {
    const filename = authorityFile();
    const tasks = pgTable('tasks', { id: column().primaryKey(), title: column() });
    const { follow, pg } = await openedWith(
      { tasks },
      'CREATE TABLE tasks (id text PRIMARY KEY, title text)',
    );
    await pg.query("INSERT INTO tasks VALUES ('t1', 'one')");
    const first = authorityOver(filename, followedDb(follow));
    await first.engine.poke();
    const revision = first.engine.revision();
    await first.close();
    const second = authorityOver(filename, followedDb(follow));

    await second.engine.poke();

    expect(second.commits).toStrictEqual([]);
    expect(second.engine.revision()).toBe(revision);

    await second.close();
    await pg.query("INSERT INTO tasks VALUES ('t2', 'two')");
    const third = authorityOver(filename, followedDb(follow));
    await third.engine.poke();

    // The row inserted while no authority ran, by its key: no table whole.
    expect(third.commits).toStrictEqual([[['tasks', 'row', 'known']]]);
  });

  it('takes every table of D1’s for changed where its log was rewound and written again past the place', async () => {
    const { everyTable, head, rewound, run, start } = await overD1(authorityFile());
    const first = start();
    await first.engine.poke();
    const restoredTo = await head();
    await run("UPDATE cards SET title = 'Second' WHERE id = 'c1'");
    await run("UPDATE cards SET title = 'Third' WHERE id = 'c1'");
    await first.engine.poke();
    await first.close();
    // The database restored to before both updates, and three rows written since: the second of
    // them is numbered as the place is, and the third past it.
    await rewound(restoredTo);
    await clockMoved();
    await run("UPDATE labels SET name = 'One' WHERE id = 'l1'");
    await run("UPDATE labels SET name = 'Two' WHERE id = 'l1'");
    await run("UPDATE labels SET name = 'Three' WHERE id = 'l1'");
    const { commits, engine } = start();

    await engine.poke();

    expect(first.commits).toStrictEqual([
      everyTable,
      [
        ['cards', 'row', 'known'],
        ['cards', 'row', 'known'],
      ],
    ]);
    expect(commits).toStrictEqual([everyTable]);
  });

  it('holds an entry of D1’s to the clock of a place its first read took from the log’s head', async () => {
    const filename = authorityFile();
    const { everyTable, head, rewound, run, start } = await overD1(filename);
    await run("UPDATE cards SET title = 'Second' WHERE id = 'c1'");
    const last = await head();
    const first = start();
    await first.engine.poke();
    await first.close();
    const place = placeIn(filename, 'app') as { readonly at: number; readonly seq: number };
    // The entry at the head was never read: the place is kept with the clock of the read alone. The
    // database is restored to before that entry, and two rows are written since.
    await rewound(place.seq - 1);
    await clockMoved();
    await run("UPDATE labels SET name = 'One' WHERE id = 'l1'");
    await run("UPDATE labels SET name = 'Two' WHERE id = 'l1'");
    const { commits, engine } = start();

    await engine.poke();

    expect(place).toStrictEqual({ at: expect.any(Number), epoch: expect.any(String), seq: last });
    expect(Math.abs(place.at - Date.now())).toBeLessThan(A_MINUTE_MS);
    expect(commits).toStrictEqual([everyTable]);
  });

  it('reads the tables 2,000 entries past its place changed, the entry it asked back counted among them', async () => {
    const { run, start } = await overD1(authorityFile());
    const first = start();
    await first.engine.poke();
    await run("UPDATE labels SET name = 'Kept' WHERE id = 'l1'");
    await first.engine.poke();
    await first.close();
    // As many entries as a turn of the authority's reads reaches: with the one asked back, one more.
    await run(
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${String(A_TURN)}) INSERT INTO cards SELECT 'more-' || i, 'More' FROM n`,
    );
    const { commits, engine } = start();

    await engine.poke();

    // The cards whole, and nothing of the labels, whose last entry is the one at the place.
    expect(commits).toStrictEqual([[['cards', '', 'table']]]);
  });

  it('takes every table of PostgreSQL’s for changed where its log was rewound and written again past the place', async () => {
    const filename = authorityFile();
    const tasks = pgTable('tasks', { id: column().primaryKey(), title: column() });
    const { follow, pg } = await openedWith(
      { tasks },
      'CREATE TABLE tasks (id text PRIMARY KEY, title text)',
    );
    const everyTable = everyTableOf(definitionOf(followedDb(follow)).tables.keys());
    await pg.query("INSERT INTO tasks VALUES ('t1', 'one')");
    const first = authorityOver(filename, followedDb(follow));
    await first.engine.poke();
    await pg.query("INSERT INTO tasks VALUES ('t2', 'two')");
    await first.engine.poke();
    await first.close();
    // The log as a restore to its first entry leaves it, its numbers going on from there: then
    // two rows written, the first of them numbered as the place is.
    const { changes, sequence } = logOf(DEFAULT_NAMESPACE);
    await pg.query(`DELETE FROM ${changes} WHERE "seq" > 1`);
    await pg.query(`SELECT setval('${sequence}', 1)`);
    await clockMoved();
    await pg.query("INSERT INTO tasks VALUES ('t3', 'three')");
    await pg.query("INSERT INTO tasks VALUES ('t4', 'four')");
    const { commits, engine } = authorityOver(filename, followedDb(follow));

    await engine.poke();

    expect(first.commits).toStrictEqual([everyTable, [['tasks', 'row', 'known']]]);
    expect(commits).toStrictEqual([everyTable]);
  });

  it('holds an entry of PostgreSQL’s to the clock of a place its first read took from the log’s head', async () => {
    const filename = authorityFile();
    const tasks = pgTable('tasks', { id: column().primaryKey(), title: column() });
    const { follow, pg } = await openedWith(
      { tasks },
      'CREATE TABLE tasks (id text PRIMARY KEY, title text)',
    );
    const everyTable = everyTableOf(definitionOf(followedDb(follow)).tables.keys());
    await pg.query("INSERT INTO tasks VALUES ('t1', 'one')");
    const first = authorityOver(filename, followedDb(follow));
    await first.engine.poke();
    await first.close();
    const place = placeIn(filename, 'sql') as { readonly at: number; readonly seq: number };
    // The log as a restore to before its one entry leaves it, numbered from its first again: then
    // two rows written, the first of them numbered as the place is.
    const { changes, sequence } = logOf(DEFAULT_NAMESPACE);
    await pg.query(`DELETE FROM ${changes}`);
    await pg.query(`SELECT setval('${sequence}', 1, false)`);
    await clockMoved();
    await pg.query("INSERT INTO tasks VALUES ('t2', 'two')");
    await pg.query("INSERT INTO tasks VALUES ('t3', 'three')");
    const { commits, engine } = authorityOver(filename, followedDb(follow));

    await engine.poke();

    expect(place).toStrictEqual({ at: expect.any(Number), epoch: expect.any(String), seq: 1 });
    expect(Math.abs(place.at - Date.now())).toBeLessThan(A_MINUTE_MS);
    expect(commits).toStrictEqual([everyTable]);
  });

  it('replaces its place by that of a store of no binding, and takes every table for changed once the binding is back', async () => {
    const filename = authorityFile();
    const follow = followDrizzle(d1Schema, { store: 'late' });
    const binding = localD1(':memory:');
    onTestFinished(() => {
      binding.close();
    });
    const statements = [...D1_DDL, ...D1_SEED, ...follow.captureSql()];
    await binding.batch(statements.map((statement) => binding.prepare(statement)));
    const connection: { binding: LocalD1 | undefined } = { binding };
    follow.client((() => connection.binding) as never);
    const everyTable = everyTableOf(definitionOf(followedDb(follow)).tables.keys());
    const start = () => authorityOver(filename, followedDb(follow));
    const first = start();
    await first.engine.poke();
    await first.close();
    const connected = placeIn(filename, 'late') as { readonly epoch: string; readonly seq: number };
    // An authority whose follow's function answers no binding: its store reads no log, of an epoch
    // no D1 log's is.
    connection.binding = undefined;
    const second = start();
    await second.engine.poke();
    await second.close();
    const unconnected = placeIn(filename, 'late');
    connection.binding = binding;
    const third = start();
    await third.engine.poke();
    await third.engine.poke();
    await third.close();

    expect(connected.epoch).toContain(':');
    expect(second.commits).toStrictEqual([everyTable]);
    expect(unconnected).toStrictEqual({ epoch: 'unconnected', seq: 0 });
    // The log is another than the place is of: every table, once, and the place the log's again.
    expect(third.commits).toStrictEqual([everyTable]);
    expect(placeIn(filename, 'late')).toMatchObject({ epoch: connected.epoch, seq: connected.seq });
  });
});

const hosted = sqliteTable('tasks', { id: text().primaryKey(), title: text().notNull() });
const HOSTED_DDL = 'CREATE TABLE tasks (id text PRIMARY KEY, title text NOT NULL)';
/** What a process has of where `reactiveDb`'s file is, before a test says. */
const environment = { file: process.env['D1_FILE'], url: process.env['DATABASE_URL'] };

describe('a start of `reactiveDb` over D1', () => {
  afterEach(() => {
    if (environment.file === undefined) delete process.env['D1_FILE'];
    else process.env['D1_FILE'] = environment.file;
    if (environment.url !== undefined) process.env['DATABASE_URL'] = environment.url;
  });

  /**
   * The host of `reactiveDb` reads what the database holds of the log as it opens (`d1Hosted`), and
   * writes nothing where that is what `captureSql()` makes: the triggers stand as they were, no
   * entry is logged, and the place kept reads on to nothing — no commit of a start over a log that
   * did not move, as of `followedDb` above.
   */
  it('commits nothing as it starts again, its host having written nothing where the log stands', async () => {
    const dir = directory();
    process.env['D1_FILE'] = path.join(dir, 'd1.sqlite');
    delete process.env['DATABASE_URL'];
    const stateDir = path.join(dir, 'state');
    const starting = async (ddl?: string) => {
      const { db, orm } = await reactiveDb({ tasks: hosted });
      // The table is the application's migrations' to make, before the host makes its log.
      if (ddl !== undefined) await orm.run(sql.raw(ddl));
      const authority = await startAuthority({
        buildId: BUILD,
        database: db,
        externalPollMs: IDLE_POLL_MS,
        programs: [],
        stateDir,
      });
      let closing: Promise<void> | undefined;
      const close = (): Promise<void> => {
        closing ??= authority.close();
        return closing;
      };
      onTestFinished(close);
      const commits: (readonly (readonly string[])[])[] = [];
      authority.engine.onCommit((event) => {
        commits.push(namedBy(event.rows));
      });
      return { close, commits, engine: authority.engine };
    };
    const first = await starting(HOSTED_DDL);
    await first.engine.poke();
    const revision = first.engine.revision();
    await first.close();
    const place = placeIn(path.join(stateDir, 'app.sqlite'), 'sql');
    const second = await starting();

    await second.engine.poke();
    const again = second.engine.revision();
    await second.close();

    expect(first.commits).toHaveLength(1);
    expect(first.commits[0]).toContainEqual(['tasks', '', 'table']);
    expect(second.commits).toStrictEqual([]);
    expect(again).toBe(revision);
    expect(place).toMatchObject({ epoch: expect.stringContaining(':'), seq: 1 });
    expect(placeIn(path.join(stateDir, 'app.sqlite'), 'sql')).toStrictEqual(place);
  });
});
