import { env } from 'cloudflare:workers';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { beforeEach, describe, expect, it } from 'vitest';

import { followDrizzle } from '../../src/sql/index.ts';
import { ownChanges } from '../../src/sql/sqlite/own-changes.ts';

/**
 * What the D1 binding answers as Miniflare runs it, which is not production's D1, of a write that
 * wrote nothing: the `meta` the package reads, by `changes` and `rows_written` both 0 and
 * `changed_db` false, to end an operation's statement as unwritten. And of a read in a batch, whose
 * `meta` the package reads the same: its own counts, whatever wrote before it.
 */

describe('what D1 answers of a statement that wrote no row', () => {
  beforeEach(async () => {
    await env.REACTIVE_D1.exec('DROP TABLE IF EXISTS unwritten_tasks');
    await env.REACTIVE_D1.exec('CREATE TABLE unwritten_tasks (id TEXT PRIMARY KEY, title TEXT)');
    await env.REACTIVE_D1.prepare('INSERT INTO unwritten_tasks VALUES (?, ?)')
      .bind('a', 'one')
      .run();
  });

  it('answers 0 changes and 0 rows written of an update that matched no row', async () => {
    const { meta } = await env.REACTIVE_D1.prepare(
      'UPDATE unwritten_tasks SET title = ? WHERE id = ?',
    )
      .bind('two', 'absent')
      .run();

    expect(meta).toMatchObject({ changed_db: false, changes: 0, rows_written: 0 });
  });

  it('answers a row written of an update that matched one', async () => {
    const { meta } = await env.REACTIVE_D1.prepare(
      'UPDATE unwritten_tasks SET title = ? WHERE id = ?',
    )
      .bind('two', 'a')
      .run();

    expect(meta.changed_db).toBe(true);
    expect(meta.changes).toBe(1);
    expect(meta.rows_written).toBeGreaterThan(0);
  });

  it('answers no row from `raw` of an update with returning that matched no row', async () => {
    const rows = await env.REACTIVE_D1.prepare(
      'UPDATE unwritten_tasks SET title = ? WHERE id = ? RETURNING id',
    )
      .bind('two', 'absent')
      .raw();

    expect(rows).toStrictEqual([]);
  });
});

const unwrittenTasks = sqliteTable('unwritten_tasks', { id: text().primaryKey(), title: text() });
/** The counts the package reads of a result, as D1 answers them of a statement that wrote no row. */
const NONE = { changed_db: false, changes: 0, rows_written: 0 };
/** A read that answers what SQLite's own `changes()` holds as it runs: the last write's count. */
const READ = 'SELECT changes() AS last FROM unwritten_tasks';
const WRITE = "UPDATE unwritten_tasks SET title = 'two' WHERE id = ?";
/** A read of every row in an order no index holds. */
const SORTED = 'SELECT title FROM unwritten_tasks ORDER BY title';

/** What D1 answered of a statement of a batch: its rows, and its `meta`. */
function answerOf(answers: readonly D1Result[], at: number): D1Result {
  const answer = answers[at];
  if (answer === undefined) throw new Error(`D1 answered no result of the statement ${at}.`);
  return answer;
}

describe.each([
  ['the binding', false, false],
  ['the binding, of a table that logs its changes', true, false],
  ['`ownChanges` of the binding, of a table that logs its changes', true, true],
])('what D1 answers of a read in a batch, through %s', (_what, logged, counted) => {
  const db = counted ? ownChanges(env.REACTIVE_D1) : env.REACTIVE_D1;

  beforeEach(async () => {
    for (const table of ['unwritten_tasks', '_rs_changes', '_rs_meta']) {
      await env.REACTIVE_D1.exec(`DROP TABLE IF EXISTS ${table}`);
    }
    await env.REACTIVE_D1.exec('CREATE TABLE unwritten_tasks (id TEXT PRIMARY KEY, title TEXT)');
    await env.REACTIVE_D1.prepare("INSERT INTO unwritten_tasks VALUES ('a', 'one')").run();
    if (logged) {
      const capture = followDrizzle({ unwrittenTasks }).captureSql();
      await env.REACTIVE_D1.batch(capture.map((statement) => env.REACTIVE_D1.prepare(statement)));
    }
  });

  it('answers no change of a read after a statement of its batch that wrote a row', async () => {
    const answers = await db.batch([
      db.prepare(WRITE).bind('a'),
      db.prepare(READ),
      db.prepare(WRITE).bind('absent'),
    ]);

    expect(answerOf(answers, 0).meta.changed_db).toBe(true);
    // SQLite's own count is still the write's: `meta.changes` is not it.
    expect(answerOf(answers, 1).results).toStrictEqual([{ last: 1 }]);
    expect(answerOf(answers, 1).meta).toMatchObject(NONE);
    expect(answerOf(answers, 2).meta).toMatchObject(NONE);
    expect(answers).toHaveLength(3);
  });

  it('answers no change of a read after an earlier call that wrote a row', async () => {
    await db.prepare(WRITE).bind('a').run();

    const answers = await db.batch([db.prepare(READ), db.prepare(WRITE).bind('absent')]);

    expect(answerOf(answers, 0).results).toStrictEqual([{ last: 1 }]);
    expect(answerOf(answers, 0).meta).toMatchObject(NONE);
    expect(answerOf(answers, 1).meta).toMatchObject(NONE);
    expect(answers).toHaveLength(2);
  });

  it('answers no change of a read where the last write wrote no row', async () => {
    await db.prepare(WRITE).bind('absent').run();

    const answers = await db.batch([db.prepare(READ), db.prepare(WRITE).bind('absent')]);

    expect(answerOf(answers, 0).results).toStrictEqual([{ last: 0 }]);
    expect(answerOf(answers, 0).meta).toMatchObject(NONE);
    expect(answerOf(answers, 1).meta).toMatchObject(NONE);
  });

  it('answers no row written of a read that SQLite sorts through a transient table', async () => {
    await env.REACTIVE_D1.prepare("INSERT INTO unwritten_tasks VALUES ('b', 'another')").run();
    const plan = await env.REACTIVE_D1.prepare(`EXPLAIN QUERY PLAN ${SORTED}`).all();

    const answers = await db.batch([db.prepare(SORTED), db.prepare(WRITE).bind('absent')]);

    expect(JSON.stringify(plan.results)).toContain('USE TEMP B-TREE FOR ORDER BY');
    expect(answerOf(answers, 0).results).toStrictEqual([{ title: 'another' }, { title: 'one' }]);
    expect(answerOf(answers, 0).meta).toMatchObject(NONE);
  });
});
