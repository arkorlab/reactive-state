import { PGlite } from '@electric-sql/pglite';
import { desc, lt, sql } from 'drizzle-orm';
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';

import { Engine } from '../src/authority/node-engine.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';

/**
 * A statement of PostgreSQL's that reads the database's own clock or chance — `now()`,
 * `CURRENT_TIMESTAMP`, `clock_timestamp()`, `random()`, `gen_random_uuid()`, a special value of a
 * date (`'today'::date`), a function PostgreSQL holds `VOLATILE` — answers otherwise with no commit
 * of any row it read. A route every visitor shares that runs one is the request's, as one whose code
 * reads the clock is, and a session's render of one is timed by the kind of read alone, of no text
 * of the statement. A statement that only names such a word — a column, a string, a comment — or
 * reads a date of a value is as any other. Of one PGlite, each test of a client of its own, whose
 * plans no other test asked.
 */

const tasks = pgTable('tasks', {
  currentDate: text('current_date'),
  due: timestamp({ mode: 'string', withTimezone: true }),
  id: text().primaryKey(),
  made: timestamp({ mode: 'string', withTimezone: true }),
  now: text(),
  random: text(),
  title: text().notNull(),
});
const schema = { tasks };
const DDL = `
  CREATE TABLE tasks (
    id text PRIMARY KEY, title text NOT NULL, due timestamptz, now text, random text,
    "current_date" text, made timestamptz DEFAULT now()
  );
  INSERT INTO tasks (id, title, due, now, random, "current_date")
    VALUES ('t1', 'First', '2020-01-01', 'n', 'r', 'd');
  CREATE VIEW overdue AS SELECT id, title FROM tasks WHERE due < now();
  CREATE VIEW sampled AS SELECT title FROM tasks TABLESAMPLE bernoulli(50);
  CREATE VIEW seeded AS SELECT title FROM tasks TABLESAMPLE bernoulli(50) REPEATABLE (7);
  CREATE FUNCTION stamped() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT now() $$;
  CREATE DOMAIN day_of AS date;
  CREATE FUNCTION chance() RETURNS double precision LANGUAGE plpgsql AS $$
  BEGIN
    RETURN 0.5;
  END
  $$;
  CREATE FUNCTION steady(x text) RETURNS text LANGUAGE plpgsql STABLE AS $$
  BEGIN
    RETURN x;
  END
  $$;
  -- PostgreSQL holds an aggregate IMMUTABLE whatever its support functions are: lucky accumulates
  -- by random(), shuffled finishes by it, and kept declares every function of it IMMUTABLE.
  CREATE FUNCTION lucky_step(state text, next text) RETURNS text LANGUAGE sql AS $$
    SELECT CASE WHEN random() < 0.5 THEN next ELSE state END
  $$;
  CREATE AGGREGATE lucky(text) (SFUNC = lucky_step, STYPE = text);
  CREATE FUNCTION first_step(state text, next text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT coalesce(state, next)
  $$;
  CREATE FUNCTION shuffled_end(state text) RETURNS text LANGUAGE sql AS $$
    SELECT state || random()::text
  $$;
  CREATE AGGREGATE shuffled(text) (SFUNC = first_step, STYPE = text, FINALFUNC = shuffled_end);
  CREATE FUNCTION plain_end(state text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT state || '!'
  $$;
  CREATE AGGREGATE kept(text) (SFUNC = first_step, STYPE = text, FINALFUNC = plain_end);
`;
const BUILD = 'b_sql_clock_postgres';
const COMPONENT = 'components/task';
/** Another root of the same statement, under a route of its own. */
const AGAIN = 'components/task-again';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** What a session's render of such a statement is timed by: its kind, and nothing of its text. */
const CLOCK = "a statement that reads the database's own clock or chance";

const follow = followDrizzle(schema);
/** The PGlite of the file's tests, made before them. */
const database: { pg?: PGlite } = {};

type Orm = ReturnType<typeof drizzle<typeof schema>>;
type Read = (orm: Orm) => Promise<unknown>;

/** A statement of the application's own text, of no value. */
function raw(statement: string): Read {
  return async (orm) => (await orm.execute(sql.raw(statement))).rows;
}

/** A statement of the application's own text, run on the tracked PGlite with `values`. */
function bound(statement: string, ...values: readonly unknown[]): Read {
  return async (orm) => (await orm.$client.query(statement, [...values])).rows;
}

/** What each root reads: the clock or chance of PostgreSQL's, in each form a statement writes it. */
const CLOCKED: readonly (readonly [string, Read])[] = [
  ['now()', raw('SELECT title AS v FROM tasks WHERE due < now()')],
  ['CURRENT_TIMESTAMP', raw('SELECT CURRENT_TIMESTAMP AS v FROM tasks')],
  ['CURRENT_DATE', raw('SELECT CURRENT_DATE AS v FROM tasks')],
  ['CURRENT_TIME', raw('SELECT CURRENT_TIME AS v FROM tasks')],
  ['LOCALTIME', raw('SELECT LOCALTIME AS v FROM tasks')],
  ['LOCALTIMESTAMP', raw('SELECT LOCALTIMESTAMP(2) AS v FROM tasks')],
  ['transaction_timestamp()', raw('SELECT transaction_timestamp() AS v FROM tasks')],
  ['statement_timestamp()', raw('SELECT statement_timestamp() AS v FROM tasks')],
  ['clock_timestamp()', raw('SELECT clock_timestamp() AS v FROM tasks')],
  ['timeofday()', raw('SELECT timeofday() AS v FROM tasks')],
  ['random()', raw('SELECT random() AS v FROM tasks')],
  ['gen_random_uuid()', raw('SELECT gen_random_uuid() AS v FROM tasks')],
  ['age(due), of one argument', raw('SELECT age(due) AS v FROM tasks')],
  ["'now'::timestamptz", raw("SELECT title AS v FROM tasks WHERE due < 'now'::timestamptz")],
  ["'today'::date", raw("SELECT 'today'::date AS v FROM tasks")],
  ["date 'tomorrow'", raw("SELECT date 'tomorrow' AS v FROM tasks")],
  ["'yesterday' compared to a date", raw("SELECT title AS v FROM tasks WHERE due > 'yesterday'")],
  ['a quoted call, "now"()', raw('SELECT "now"() AS v FROM tasks')],
  ['pg_catalog.now()', raw('SELECT pg_catalog.now() AS v FROM tasks')],
  ['random() in a LIMIT', raw('SELECT title AS v FROM tasks LIMIT (random() * 2)::int + 1')],
  [
    'now() in a VALUES list',
    raw('SELECT t.title AS v FROM tasks AS t, (VALUES (now())) AS x(at) WHERE t.due < x.at'),
  ],
  ['a view of now()', raw('SELECT title AS v FROM overdue')],
  ['a SQL function of now() the plan inlines', raw('SELECT stamped() AS v FROM tasks')],
  ['a function of the default VOLATILE', raw('SELECT chance() AS v FROM tasks')],
  // PostgreSQL holds an aggregate IMMUTABLE: what its support functions read is the catalog's to say.
  ['an aggregate of a volatile transition function', raw('SELECT lucky(title) AS v FROM tasks')],
  ['an aggregate of a volatile final function', raw('SELECT shuffled(title) AS v FROM tasks')],
  [
    "Drizzle's where of sql`now()`",
    async (orm) => {
      return orm
        .select({ v: tasks.title })
        .from(tasks)
        .where(lt(tasks.due, sql`now()`));
    },
  ],
  [
    "Drizzle's orderBy of sql`random()`",
    async (orm) => {
      return orm
        .select({ v: tasks.title })
        .from(tasks)
        .orderBy(sql`random()`);
    },
  ],
  [
    "Drizzle's selected sql`CURRENT_TIMESTAMP`",
    async (orm) => orm.select({ v: sql<string>`CURRENT_TIMESTAMP` }).from(tasks),
  ],
  // PostgreSQL reads its date's punctuation as a space: `'now()'` is `'now'` where a date is read.
  ["'now()' compared to a date", raw("SELECT title AS v FROM tasks WHERE due < 'now()'")],
  // A value the code binds, which PostgreSQL reads as the clock where it reads a date of it.
  [
    "a bound 'now' compared to a timestamptz",
    async (orm) => orm.execute(sql`SELECT title AS v FROM ${tasks} WHERE due < ${'now'}`),
  ],
  [
    "a bound ' TODAY '",
    async (orm) => orm.execute(sql`SELECT title AS v FROM ${tasks} WHERE due > ${' TODAY '}`),
  ],
  [
    "a bound 'tomorrow 10:00'",
    async (orm) => orm.execute(sql`SELECT ${'tomorrow 10:00'}::timestamptz AS v FROM ${tasks}`),
  ],
  [
    "Drizzle's selected sql of a bound 'now' cast to timestamptz",
    async (orm) => orm.select({ v: sql<string>`${'now'}::timestamptz` }).from(tasks),
  ],
  [
    "Drizzle's where of a timestamp column and 'now'",
    async (orm) => orm.select({ v: tasks.title }).from(tasks).where(lt(tasks.due, 'now')),
  ],
  // What the plan tells not for certain: each is taken for a read of the clock or chance.
  [
    "'today' written as a text and as a date",
    raw("SELECT 'today' AS label, 'today'::date AS day FROM tasks"),
  ],
  [
    "a text 'today' beside a date the plan holds",
    raw("SELECT title AS v FROM tasks WHERE title <> 'today' AND due > '2020-01-01'"),
  ],
  ['a view that samples its table', raw('SELECT title AS v FROM sampled')],
  ['a sample of the statement', raw('SELECT title AS v FROM tasks TABLESAMPLE system(50)')],
  // A seeded sample picks rows by their place in the table, which no commit moves alone.
  ['a view that samples its table of a seed', raw('SELECT title AS v FROM seeded')],
  // A value bound read as a date of an array, a range, a composite: each text it holds, anywhere.
  ["a bound array of 'now'", bound('SELECT $1::timestamptz[] AS v FROM tasks', ['now'])],
  ["a bound array's text of now", bound('SELECT $1::timestamptz[] AS v FROM tasks', '{"now"}')],
  ["a bound range's text of now", bound('SELECT $1::tstzrange AS v FROM tasks', '[now,infinity)')],
  // A text PostgreSQL computes and converts to a date as it runs.
  ["('to' || 'day')::date", raw("SELECT ('to' || 'day')::date AS v FROM tasks")],
  [
    'a conversion to a date of a CASE',
    raw("SELECT (CASE WHEN title <> '' THEN '2020-01-01' END)::date AS v FROM tasks"),
  ],
  [
    'a CAST to a date of a concatenation',
    raw("SELECT CAST('2020-01-' || '01' AS date) AS v FROM tasks"),
  ],
  ["a bound 'now' converted through a text", bound('SELECT $1::text::date AS v FROM tasks', 'now')],
  [
    "extract(year FROM 'today'::date)",
    raw("SELECT extract(year FROM 'today'::date) AS v FROM tasks"),
  ],
  ["'today' as a domain over a date", raw("SELECT 'today'::day_of AS v FROM tasks")],
  [
    "COALESCE of a value and 'now'",
    async (orm) => {
      return orm.execute(
        sql`SELECT COALESCE(${'2020-01-01'}, 'now')::timestamptz AS v FROM ${tasks}`,
      );
    },
  ],
  ['interval arithmetic on now()', raw("SELECT now() - interval '1 day' AS v FROM tasks")],
  [
    "date's input function of a computed text",
    raw("SELECT date_in(('2020-01-' || '01')::cstring) AS v FROM tasks"),
  ],
  ['EXTRACT(EPOCH FROM now())', raw('SELECT EXTRACT(EPOCH FROM now()) AS v FROM tasks')],
  // Noted without need: no rule tells these for certain from a read of the clock.
  ["a text label 'today'", raw("SELECT title AS v FROM tasks WHERE title <> 'today'")],
  ['the word now inside a string', raw("SELECT 'now() or random()' AS v FROM tasks")],
  [
    'a bound text of the word now, beside a text column',
    async (orm) => orm.execute(sql`SELECT title AS v FROM ${tasks} WHERE title <> ${'back now'}`),
  ],
  ['a name of a keyword of the clock as an alias', raw('SELECT title AS current_date FROM tasks')],
];

/** What each root reads that is no read of the clock or chance: what stays every visitor's. */
const PLAIN: readonly (readonly [string, Read])[] = [
  [
    'columns named now, random and current_date',
    async (orm) => {
      return orm
        .select({ a: tasks.now, b: tasks.random, c: tasks.currentDate })
        .from(tasks)
        .orderBy(desc(tasks.now));
    },
  ],
  [
    'the names of calls inside a string and comments',
    raw("SELECT 'random(), CURRENT_TIMESTAMP' AS v /* now() CURRENT_DATE */ FROM tasks -- now()"),
  ],
  ['extract(year from due)', raw('SELECT extract(year from due) AS v FROM tasks')],
  ['age(due, made), of two arguments', raw('SELECT age(due, made) AS v FROM tasks')],
  ["date_trunc('day', due)", raw("SELECT date_trunc('day', due) AS v FROM tasks")],
  ["to_char(due, 'YYYY')", raw("SELECT to_char(due, 'YYYY') AS v FROM tasks")],
  ['a column of a default of now()', raw('SELECT made AS v FROM tasks')],
  ['a function declared STABLE', raw('SELECT steady(title) AS v FROM tasks')],
  ['an aggregate of IMMUTABLE support functions', raw('SELECT kept(title) AS v FROM tasks')],
  [
    "Drizzle's where of a value",
    async (orm) => {
      return orm
        .select({ v: tasks.title })
        .from(tasks)
        .where(lt(tasks.due, '2030-01-01 00:00:00+00'));
    },
  ],
  [
    'a bound Date',
    async (orm) => orm.execute(sql`SELECT title AS v FROM ${tasks} WHERE due < ${new Date(0)}`),
  ],
  [
    "a bound 'epoch' and 'infinity', which read no clock",
    async (orm) => {
      return orm.execute(
        sql`SELECT title AS v FROM ${tasks} WHERE due > ${'epoch'} AND due < ${'infinity'}`,
      );
    },
  ],
  ['to_timestamp(1700000000)', raw('SELECT to_timestamp(1700000000) AS v FROM tasks')],
  ['make_date(2020, 1, 1)', raw('SELECT make_date(2020, 1, 1) AS v FROM tasks')],
  ["due AT TIME ZONE 'UTC'", raw("SELECT due AT TIME ZONE 'UTC' AS v FROM tasks")],
  [
    'a bound date converted through a text',
    bound('SELECT $1::text::date AS v FROM tasks', '2020-01-01'),
  ],
  ['a column converted to a text', raw('SELECT due::text AS a, CAST(due AS text) AS b FROM tasks')],
  ['a column converted to a date', raw('SELECT due::date AS v FROM tasks')],
];

/** A read of the rows due before a date the code makes, as a value: the code's read of the clock. */
async function datedByCode(orm: Orm) {
  return orm.select({ v: tasks.title }).from(tasks).where(lt(tasks.due, new Date().toISOString()));
}
/** The root `component`, of what `read` answers, as text. */
function taskProgram(component: string, orm: Orm, read: Read): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate: async (_props: unknown, $: RenderScope) => {
      const rows = await read(orm);
      return $.h('p', null, JSON.stringify(rows));
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

/** A route every visitor shares of the root `component`, at `/<name>`. */
function routeOf(name: string, component: string): RouteRegistration {
  return {
    blocking: true,
    middleware: [],
    page: `${name}/page.tsx`,
    params: [],
    props: {},
    root: component,
    route: `/${name}`,
    shared: true,
  };
}

/**
 * An engine of two roots of `read`, each of a route every visitor shares, over a client of the
 * PGlite of its own: how a visitor of no session is answered each, a session's render of each, and
 * what the stats say timed them.
 */
async function opened(read: Read) {
  const { pg } = database;
  if (pg === undefined) throw new Error('The PGlite of the tests is made before them.');
  const orm = drizzle({ client: follow.client(pg), schema });
  const engine = new Engine({
    buildId: BUILD,
    database: followedDb(follow),
    externalPollMs: IDLE_POLL_MS,
    programs: [taskProgram(COMPONENT, orm, read), taskProgram(AGAIN, orm, read)],
    routes: [routeOf('task', COMPONENT), routeOf('again', AGAIN)],
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  const { sessionId } = await engine.login('alice');
  return {
    render: async (component = COMPONENT) =>
      engine.render(sessionId, { build: BUILD, component, props: {} }),
    shared: async (route = '/task') =>
      engine.renderShared(null, { build: BUILD, props: {}, route }),
    timed: async () => (await engine.stats()).follow.timed,
  };
}

describe("the clock and chance of PostgreSQL's own", () => {
  beforeAll(async () => {
    const pg = await PGlite.create();
    await pg.exec(DDL);
    for (const statement of follow.captureSql()) await pg.query(statement);
    database.pg = pg;
  });

  afterAll(async () => {
    await database.pg?.close();
  });

  describe('a render of a statement that reads it', () => {
    it.each(CLOCKED)('is the request’s where every visitor shares it, of %s', async (_, read) => {
      const { shared } = await opened(read);

      await expect(shared()).resolves.toMatchObject({ kind: 'session' });
    });

    it.each(CLOCKED)('times a session’s render by no text of it, of %s', async (_, read) => {
      const { render, timed } = await opened(read);
      await render();

      const counted = await timed();

      expect(counted).toStrictEqual({ [COMPONENT]: { [CLOCK]: 1 } });
      expect(JSON.stringify(counted)).not.toContain('tasks');
    });

    it('notes it of each render that takes the plan another render kept', async () => {
      const { render, shared, timed } = await opened(raw('SELECT now() AS v FROM tasks'));

      const answers = [await shared('/task'), await shared('/again')];
      await render(COMPONENT);
      await render(AGAIN);

      expect(answers.map((answer) => answer.kind)).toStrictEqual(['session', 'session']);
      // Each root's render as the request's, for the visitor of none, is counted beside the session's.
      await expect(timed()).resolves.toStrictEqual({
        [AGAIN]: { [CLOCK]: 2 },
        [COMPONENT]: { [CLOCK]: 2 },
      });
    });
  });

  describe('a render of a statement that names it but reads neither', () => {
    it.each(PLAIN)('is every visitor’s, of %s', async (_, read) => {
      const { shared } = await opened(read);

      await expect(shared()).resolves.toMatchObject({ kind: 'shared' });
    });

    it.each(PLAIN)('times no session’s render, of %s', async (_, read) => {
      const { render, timed } = await opened(read);
      await render();

      await expect(timed()).resolves.toStrictEqual({});
    });

    it('times a session’s render of a date the code makes by that read, not the statement', async () => {
      const { render, timed } = await opened(datedByCode);
      await render();

      await expect(timed()).resolves.toStrictEqual({ [COMPONENT]: { 'new Date()': 1 } });
    });
  });
});
