import { type SQL, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { type Evaluation, evaluate } from '../src/server/context.ts';
import { followDrizzle } from '../src/sql/index.ts';
import { databaseOf, poolOf, SERVER_TIMEOUT_MS, SERVER_URL } from './support/postgres.ts';

/**
 * A statement that reads PostgreSQL's own clock or chance, on a real server through a `pg.Pool`: its
 * plan writes back what it calls as PGlite's does, and the catalog holds the same volatility, so a
 * render of one is noted of it — a session's render by the kind of read alone, a render every
 * visitor shares bound to the request — and one of a date of a column is not.
 */

const tasks = pgTable('tasks', {
  due: timestamp({ mode: 'string', withTimezone: true }),
  id: text().primaryKey(),
  now: text(),
});
const schema = { tasks };
const DDL = `
  CREATE TABLE tasks (id text PRIMARY KEY, due timestamptz, now text);
  INSERT INTO tasks VALUES ('t1', '2020-01-01', 'n');
  CREATE VIEW overdue AS SELECT id FROM tasks WHERE due < now();
  CREATE VIEW sampled AS SELECT id FROM tasks TABLESAMPLE bernoulli(50);
  CREATE FUNCTION chance() RETURNS double precision LANGUAGE plpgsql AS $$
  BEGIN
    RETURN 0.5;
  END
  $$;
  CREATE FUNCTION lucky_step(state text, next text) RETURNS text LANGUAGE sql AS $$
    SELECT CASE WHEN random() < 0.5 THEN next ELSE state END
  $$;
  CREATE AGGREGATE lucky(text) (SFUNC = lucky_step, STYPE = text);
  CREATE FUNCTION first_step(state text, next text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT coalesce(state, next)
  $$;
  CREATE AGGREGATE kept(text) (SFUNC = first_step, STYPE = text);
`;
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

/** A render's statement of `statement` through the Drizzle of a pool of a database of its own. */
async function runOf(statement: string | SQL): Promise<() => Promise<unknown>> {
  const follow = followDrizzle(schema);
  const { name, owner } = await databaseOf(DDL);
  for (const each of follow.captureSql()) await owner.query(each);
  const orm = drizzle({ client: follow.client(poolOf(name)), schema });
  return async () => orm.execute(typeof statement === 'string' ? sql.raw(statement) : statement);
}

describe.skipIf(SERVER_URL === undefined)('a statement of the clock or chance, on a server', () => {
  it.each([
    ['now()', 'SELECT id FROM tasks WHERE due < now()'],
    ["'today'::date", "SELECT 'today'::date AS v FROM tasks"],
    ['random() in a LIMIT', 'SELECT id FROM tasks LIMIT (random() * 2)::int + 1'],
    ['a view of now()', 'SELECT id FROM overdue'],
    ['a function of the default VOLATILE', 'SELECT chance() AS v FROM tasks'],
    ['an aggregate of a volatile function', 'SELECT lucky(id) AS v FROM tasks'],
    ["a bound 'now'", sql`SELECT id FROM ${tasks} WHERE due < ${'now'}`],
    ["'now()' compared to a date", "SELECT id FROM tasks WHERE due < 'now()'"],
    ["'today' as a text and as a date", "SELECT 'today' AS label, 'today'::date AS day FROM tasks"],
    ['a view that samples its table', 'SELECT id FROM sampled'],
    ["('to' || 'day')::date", "SELECT ('to' || 'day')::date AS v FROM tasks"],
    ["a bound array's text of now", sql`SELECT ${'{"now"}'}::timestamptz[] AS v FROM ${tasks}`],
    // Noted without need: no rule tells it for certain from a read of the clock.
    ["a text label 'today'", "SELECT id FROM tasks WHERE now <> 'today'"],
  ])(
    'notes %s on both channels',
    async (_, statement) => {
      const run = await runOf(statement);

      await expect(notedOf(run, 'session')).resolves.toStrictEqual([CLOCK]);
      await expect(notedOf(run, 'shared')).resolves.toStrictEqual([expect.stringContaining(CLOCK)]);
    },
    SERVER_TIMEOUT_MS,
  );

  it.each([
    ['extract(year from due)', 'SELECT extract(year from due) AS v FROM tasks'],
    ['a column named now', 'SELECT now AS v FROM tasks'],
    ['the names of calls inside a string', "SELECT 'random(), CURRENT_TIMESTAMP' AS v FROM tasks"],
    ['a column converted to a date', 'SELECT due::date AS v FROM tasks'],
    ['an aggregate of IMMUTABLE functions', 'SELECT kept(id) AS v FROM tasks'],
    ['a bound date', sql`SELECT id FROM ${tasks} WHERE due < ${'2030-01-01 00:00:00+00'}`],
  ])(
    'notes nothing of %s',
    async (_, statement) => {
      const run = await runOf(statement);

      await expect(notedOf(run, 'session')).resolves.toStrictEqual([]);
      await expect(notedOf(run, 'shared')).resolves.toStrictEqual([]);
    },
    SERVER_TIMEOUT_MS,
  );
});
