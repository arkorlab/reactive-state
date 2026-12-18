import { env } from 'cloudflare:workers';
import { type SQL, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { beforeAll, describe, expect, it } from 'vitest';

import { type Evaluation, evaluate } from '../../src/server/context.ts';
import { followDrizzle } from '../../src/sql/index.ts';

/**
 * A statement that reads D1's own clock or chance, run in workerd against its D1: the bytecode D1
 * answers names each function a statement calls, by its name (`EXPLAIN`'s `p4`), as the local file
 * in D1's shape does, so a render of `datetime('now')`, `CURRENT_TIMESTAMP`, `random()` and a view of
 * one is noted of it — a session's render by the kind of read alone, a render every visitor shares
 * bound to the request — and one of a date of a column is not.
 */

const cards = sqliteTable('sql_clock_cards', {
  due: text(),
  id: text().primaryKey(),
  now: text(),
});
const schema = { cards };
const db = env.REACTIVE_D1;
/** What a session's render of such a statement is timed by: its kind, and nothing of its text. */
const CLOCK = "a statement that reads the database's own clock or chance";

/** What a render of `read`, a session's or one every visitor shares, notes on its channel. */
async function notedOf(
  read: () => Promise<unknown>,
  of: 'session' | 'shared',
): Promise<readonly string[]> {
  const noted: string[] = [];
  const note = (what: string): void => {
    noted.push(what);
  };
  const channel =
    of === 'session'
      ? { untracked: { readUntracked: note } }
      : { shared: { boundToRequest: note } };
  const evaluation = {
    ...channel,
    readTables: async (reads: () => Promise<unknown>) => {
      await reads();
    },
  } as unknown as Evaluation;
  await evaluate(evaluation, async () => {
    await read();
  });
  return noted;
}

/** A render's statement of `statement`, through the Drizzle of a follow of its own. */
function run(statement: string | SQL): () => Promise<unknown> {
  const follow = followDrizzle(schema, { store: 'sql_clock' });
  const orm = drizzle(follow.client(db), { schema });
  return async () => orm.all(typeof statement === 'string' ? sql.raw(statement) : statement);
}

describe("a render of a statement of D1's own clock or chance, in workerd", () => {
  beforeAll(async () => {
    const follow = followDrizzle(schema, { store: 'sql_clock' });
    await db.batch(
      [
        'DROP VIEW IF EXISTS sql_clock_overdue',
        'DROP VIEW IF EXISTS sql_clock_stamped',
        'DROP TABLE IF EXISTS sql_clock_cards',
        'CREATE TABLE sql_clock_cards (id TEXT PRIMARY KEY, due TEXT, now TEXT)',
        "CREATE VIEW sql_clock_overdue AS SELECT id FROM sql_clock_cards WHERE due < datetime('now')",
        "CREATE VIEW sql_clock_stamped AS SELECT strftime('%s') AS ts FROM sql_clock_cards",
        "INSERT INTO sql_clock_cards VALUES ('c1', '2020-01-01', 'n')",
        ...follow.captureSql(),
      ].map((statement) => db.prepare(statement)),
    );
  });

  it('is answered a bytecode that names each function a statement calls', async () => {
    const { results } = await db.prepare("EXPLAIN SELECT datetime('now'), random()").all();

    expect(results).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({ opcode: 'Function', p4: 'datetime(-1)' }),
        expect.objectContaining({ opcode: 'Function', p4: 'random(0)' }),
        expect.objectContaining({ opcode: 'String8', p4: 'now' }),
      ]),
    );
  });

  it.each([
    ["datetime('now')", "SELECT id FROM sql_clock_cards WHERE due < datetime('now')"],
    ['CURRENT_TIMESTAMP', 'SELECT CURRENT_TIMESTAMP AS v FROM sql_clock_cards'],
    ['random()', 'SELECT random() AS v FROM sql_clock_cards'],
    ["strftime('%Y')", "SELECT strftime('%Y') AS v FROM sql_clock_cards"],
    ["a view of datetime('now')", 'SELECT id FROM sql_clock_overdue'],
    ["unixepoch('subsec')", "SELECT unixepoch('subsec') AS v FROM sql_clock_cards"],
    ["datetime('subsecond')", "SELECT datetime('subsecond') AS v FROM sql_clock_cards"],
    [
      "a view's strftime('%s') beside one of a time value the code writes",
      "SELECT ts, strftime('%s', '2020-01-01') AS fixed FROM sql_clock_stamped",
    ],
    [
      "a time value computed of a column, due || ''",
      "SELECT datetime(due || '') AS v FROM sql_clock_cards",
    ],
    [
      'a constant time value its register is loaded with in more than one way',
      sql`SELECT datetime(CASE WHEN ${1} THEN 'SUB' || 'SEC' ELSE 1700000000 END) AS v FROM ${cards}`,
    ],
  ])('notes %s on both channels', async (_, statement) => {
    await expect(notedOf(run(statement), 'session')).resolves.toStrictEqual([CLOCK]);
    await expect(notedOf(run(statement), 'shared')).resolves.toStrictEqual([
      expect.stringContaining(CLOCK),
    ]);
  });

  it.each([
    ["'subsec' as the time value", sql`SELECT unixepoch(${'subsec'}) AS v FROM ${cards}`],
    ["'now' as the time value", sql`SELECT datetime(${'now'}) AS v FROM ${cards}`],
  ])('notes a bound value of %s on both channels', async (_, statement) => {
    await expect(notedOf(run(statement), 'session')).resolves.toStrictEqual([CLOCK]);
    await expect(notedOf(run(statement), 'shared')).resolves.toStrictEqual([
      expect.stringContaining(CLOCK),
    ]);
  });

  it('notes a numbered value given both as a time value and as a modifier', async () => {
    const follow = followDrizzle(schema, { store: 'sql_clock' });
    const binding = follow.client(db);
    const statement =
      'SELECT unixepoch(coalesce(due, ?1)) AS a, unixepoch(due, ?1) AS b FROM sql_clock_cards';
    const reading = async () => binding.prepare(statement).bind('subsec').all();

    await expect(notedOf(reading, 'session')).resolves.toStrictEqual([CLOCK]);
  });

  it.each([
    ['alone', sql`SELECT datetime(${'2020-01-02'}) AS v FROM ${cards}`],
    [
      'beside columns',
      sql`SELECT ${cards.due}, ${cards.now}, datetime(${'2020-01-02'}) AS v FROM ${cards}`,
    ],
  ])('notes nothing of a bound date as the time value, %s', async (_, statement) => {
    await expect(notedOf(run(statement), 'session')).resolves.toStrictEqual([]);
    await expect(notedOf(run(statement), 'shared')).resolves.toStrictEqual([]);
  });

  it('notes nothing of a bound modifier of subsec', async () => {
    const statement = sql`SELECT unixepoch(${cards.due}, ${'subsec'}) AS v FROM ${cards}`;

    await expect(notedOf(run(statement), 'session')).resolves.toStrictEqual([]);
    await expect(notedOf(run(statement), 'shared')).resolves.toStrictEqual([]);
  });

  it.each([
    ['datetime(due)', 'SELECT datetime(due) AS v FROM sql_clock_cards'],
    ["strftime('%Y', due)", "SELECT strftime('%Y', due) AS v FROM sql_clock_cards"],
    ['a column named now', 'SELECT "now" AS v FROM sql_clock_cards'],
    ["unixepoch(due, 'subsec')", "SELECT unixepoch(due, 'subsec') AS v FROM sql_clock_cards"],
  ])('notes nothing of %s', async (_, statement) => {
    await expect(notedOf(run(statement), 'session')).resolves.toStrictEqual([]);
    await expect(notedOf(run(statement), 'shared')).resolves.toStrictEqual([]);
  });
});
