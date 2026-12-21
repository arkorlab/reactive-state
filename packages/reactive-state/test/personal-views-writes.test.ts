import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import { nodeSql } from '../src/authority/node-sql.ts';
import type { SqlDriver } from '../src/authority/sql.ts';
import { asserted, counted, note, openedOf, START } from './support/personal-views.ts';

/**
 * What the registry of personal views writes of an evaluation no request asked for: a view the
 * pump evaluated again alike, behind the commit that marked it, writes its row's status and clocks
 * alone — the revision its rows are held to is the one that commit kept already — and a start
 * after it answers the view, as its row is held to the database's revision still.
 */

const NOTE_A = { id: 'a' };

/** A file for the authority's database, removed as the test ends. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-writes-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

/** `sql`, of which each statement written is noted in `runs`. */
function noting(sql: SqlDriver): { readonly driver: SqlDriver; readonly runs: string[] } {
  const runs: string[] = [];
  const driver: SqlDriver = {
    all: (query, ...parameters) => sql.all(query, ...parameters),
    close: () => {
      sql.close();
    },
    get: (query, ...parameters) => sql.get(query, ...parameters),
    run: (query, ...parameters) => {
      runs.push(query);
      sql.run(query, ...parameters);
    },
    transaction: (body) => sql.transaction(body),
  };
  return { driver, runs };
}

describe('a view the pump evaluated again alike, behind the commit that marked it', () => {
  it('writes its row’s status and clocks alone, and a start after it answers the view', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const { driver, runs } = noting(nodeSql(filename));
    const first = await openedOf({ sql: driver }, clock);
    const alice = asserted();
    const bob = asserted('bob', 'k-bob');
    await first.kept(alice, note, NOTE_A);
    await first.stats();
    // Two commits that leave the note as it was: the pump's evaluation shows what it showed.
    await first.operate(bob, 'write', 'a', 'A2');
    await first.operate(bob, 'write', 'a', 'A');
    runs.length = 0;

    await first.elapse(10);
    const pumped = await first.stats();
    const written = {
      revisions: runs.filter((query) => query.startsWith('INSERT OR REPLACE INTO meta')).length,
      rows: runs.filter((query) => query.startsWith('UPDATE personal_views SET status = ?')).length,
    };
    await first.engine.close();
    const second = await openedOf({ sql: nodeSql(filename) }, clock);
    const before = await second.stats();
    await second.kept(alice, note, NOTE_A);

    expect(pumped.personalPumped).toBe(1);
    expect(written).toStrictEqual({ revisions: 0, rows: 1 });
    expect(counted(before, await second.stats(), ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
  });
});
