import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

import { pgTable, text } from 'drizzle-orm/pg-core';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ExternalStore } from '../src/authority/external.ts';
import { Engine } from '../src/authority/node-engine.ts';
import { definitionOf } from '../src/server/schema.ts';
import { DEFAULT_NAMESPACE, logOf } from '../src/sql/capture.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { ownStore, readingThrough } from './support/follow-store.ts';
import { databaseOf, poolOf, SERVER_TIMEOUT_MS, SERVER_URL } from './support/postgres.ts';

/**
 * The place an authority keeps of a followed store's log, over a real PostgreSQL: each start reads
 * the log through a pool of its own, of other sessions than the start before, and the log's epoch
 * — its own, the count of the schema's changes and the schema's digest, of the session that reads —
 * is the same to both, so the second reads on. PGlite has one session, which every start shares.
 */

const tasks = pgTable('tasks', { id: text().primaryKey(), title: text() });
const notes = pgTable('notes', { id: text().primaryKey(), body: text() });
const schema = { notes, tasks };
const DDL = `
  CREATE TABLE tasks (id text PRIMARY KEY, title text);
  CREATE TABLE notes (id text PRIMARY KEY, body text);
  INSERT INTO tasks VALUES ('t1', 'one');
  INSERT INTO notes VALUES ('n1', 'one');
`;
const BUILD = 'b_postgres_place';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** The store's name of a follow given none. */
const STORE = 'sql';
/** Past every entry a test wrote, as a prune's cutoff: a minute on. */
const PAST_NOW_MS = 60_000;
/** Long enough for the server's clock, read in milliseconds, to tell a later write from a read. */
const CLOCK_MOVES_MS = 20;

/** The place the authority's file `filename` keeps of the store's log. */
function placeIn(filename: string): { readonly epoch: string; readonly seq: number } | undefined {
  using file = new DatabaseSync(filename, { readOnly: true });
  const row = file.prepare('SELECT value FROM meta WHERE key = ?').get(`log_place:${STORE}`);
  return row === undefined
    ? undefined
    : (JSON.parse(String(row['value'])) as { readonly epoch: string; readonly seq: number });
}

/**
 * A database of the tables, their log made, and an authority's file: each `start` is an authority
 * over the file that reads the log through a pool of its own — its commits, as the tables and what
 * is not known of each row, and where each read of the log asked from.
 */
async function opened() {
  const { name, owner } = await databaseOf(DDL);
  const follow = followDrizzle(schema);
  for (const statement of follow.captureSql()) await owner.query(statement);
  const dir = mkdtempSync(path.join(tmpdir(), 'reactive-state-postgres-place-'));
  onTestFinished(() => {
    rmSync(dir, { force: true, recursive: true });
  });
  const filename = path.join(dir, 'authority.sqlite');
  const start = () => {
    follow.client(poolOf(name));
    const store = ownStore(follow);
    const read = vi.fn<ExternalStore['changes']>((since, limit) => store.changes(since, limit));
    const engine = new Engine({
      buildId: BUILD,
      database: readingThrough(followedDb(follow), { [STORE]: () => ({ changes: read }) }),
      externalPollMs: IDLE_POLL_MS,
      filename,
      programs: [],
    });
    const commits: (readonly (readonly string[])[])[] = [];
    engine.onCommit((event) => {
      commits.push(event.rows.map((row) => [row.table, row.unknown ?? 'known']));
    });
    let closing: Promise<void> | undefined;
    const close = (): Promise<void> => {
      closing ??= engine.close();
      return closing;
    };
    onTestFinished(close);
    return { askedFrom: () => read.mock.calls.map(([since]) => since), close, commits, engine };
  };
  /** An authority that read the log once and closed: the place it kept. */
  const startedOnce = async () => {
    const first = start();
    await first.engine.poke();
    await first.close();
    const place = placeIn(filename);
    if (place === undefined) throw new Error('The authority kept no place of the log.');
    return place;
  };
  return { filename, follow, owner, start, startedOnce };
}

/** What a commit of every table of the store names. */
const EVERY_TABLE = [...definitionOf(followedDb(followDrizzle(schema))).tables.keys()].map(
  (table) => [table, 'table'],
);

describe.skipIf(SERVER_URL === undefined)('a followed store’s place on a real server', () => {
  it(
    'reads on from its place through a pool of another start, and commits nothing of a log that did not move',
    async () => {
      const { filename, start, startedOnce } = await opened();
      const place = await startedOnce();
      const { askedFrom, close, commits, engine } = start();
      const revision = engine.revision();

      await engine.poke();

      expect(askedFrom()).toStrictEqual([place.seq]);
      expect(commits).toStrictEqual([]);
      expect(engine.revision()).toBe(revision);

      await close();

      expect(placeIn(filename)).toStrictEqual(place);
    },
    SERVER_TIMEOUT_MS,
  );

  it(
    'tells of the rows other sessions wrote while no authority ran, and of no table whole',
    async () => {
      const { filename, owner, start, startedOnce } = await opened();
      const place = await startedOnce();
      await owner.query("INSERT INTO tasks VALUES ('t2', 'two')");
      await owner.query("UPDATE notes SET body = 'other' WHERE id = 'n1'");
      const { askedFrom, close, commits, engine } = start();

      await engine.poke();

      expect(askedFrom()).toStrictEqual([place.seq]);
      // The row inserted, and the note before its update and after it.
      expect(commits).toStrictEqual([
        [
          ['tasks', 'known'],
          ['notes', 'known'],
          ['notes', 'known'],
        ],
      ]);

      await close();

      expect(placeIn(filename)).toMatchObject({ epoch: place.epoch });
      expect(placeIn(filename)?.seq).toBeGreaterThan(place.seq);
    },
    SERVER_TIMEOUT_MS,
  );

  it(
    'takes every table for changed where the schema changed while no authority ran',
    async () => {
      const { filename, owner, start, startedOnce } = await opened();
      const place = await startedOnce();
      await owner.query('ALTER TABLE tasks ADD COLUMN extra text');
      const { askedFrom, close, commits, engine } = start();

      await engine.poke();

      // A log read under another schema is of another epoch: one read, from the place kept.
      expect(askedFrom()).toStrictEqual([place.seq]);
      expect(commits).toStrictEqual([EVERY_TABLE]);

      await close();

      expect(placeIn(filename)?.epoch).not.toBe(place.epoch);
    },
    SERVER_TIMEOUT_MS,
  );

  it(
    'takes every table for changed where a prune let go of entries past its place',
    async () => {
      const { follow, owner, start, startedOnce } = await opened();
      const place = await startedOnce();
      await owner.query("INSERT INTO tasks VALUES ('t2', 'two')");
      await owner.query("INSERT INTO tasks VALUES ('t3', 'three')");
      await follow.prune(owner, Date.now() + PAST_NOW_MS);
      const { askedFrom, commits, engine } = start();

      await engine.poke();

      expect(askedFrom()).toStrictEqual([place.seq]);
      expect(commits).toStrictEqual([EVERY_TABLE]);
    },
    SERVER_TIMEOUT_MS,
  );

  it(
    'reads on where a prune let go of every entry up to its place, and no more came',
    async () => {
      const { follow, owner, start, startedOnce } = await opened();
      await owner.query("INSERT INTO tasks VALUES ('t2', 'two')");
      const place = await startedOnce();
      await follow.prune(owner, Date.now() + PAST_NOW_MS);
      const { askedFrom, commits, engine } = start();

      await engine.poke();

      // One entry back, of a place kept with the log's clock: the entry at the place is gone, and
      // nothing is held to a clock.
      expect(askedFrom()).toStrictEqual([place.seq - 1]);
      expect(commits).toStrictEqual([]);
    },
    SERVER_TIMEOUT_MS,
  );

  it(
    'takes every table for changed where the log was rewound and written again past its place',
    async () => {
      const { filename, owner, start } = await opened();
      await owner.query("INSERT INTO tasks VALUES ('t2', 'two')");
      const first = start();
      await first.engine.poke();
      // The place its first read took from the log's head, kept with the server's clock of the read.
      const taken = placeIn(filename);
      await owner.query("INSERT INTO tasks VALUES ('t3', 'three')");
      await first.engine.poke();
      await first.close();
      const place = placeIn(filename);
      // What a restore to the log's first entry leaves of it — a restore itself being out of a
      // test's reach: the entries after it gone, and its numbers going on from it. Two rows are
      // written since, of other sessions: the first is numbered as the place is.
      const { changes, sequence } = logOf(DEFAULT_NAMESPACE);
      await owner.query(`DELETE FROM ${changes} WHERE "seq" > 1`);
      await owner.query(`SELECT setval('${sequence}', 1)`);
      await sleep(CLOCK_MOVES_MS);
      await owner.query("INSERT INTO notes VALUES ('n2', 'two')");
      await owner.query("INSERT INTO notes VALUES ('n3', 'three')");
      const { askedFrom, commits, engine } = start();

      await engine.poke();

      // One entry back: the entry at the place is stamped after the place was kept.
      expect(askedFrom()).toStrictEqual([1]);
      expect(commits).toStrictEqual([EVERY_TABLE]);
      expect(taken).toMatchObject({ at: expect.any(Number), seq: 1 });
      expect(place).toMatchObject({ at: expect.any(Number), seq: 2 });
    },
    SERVER_TIMEOUT_MS,
  );
});
