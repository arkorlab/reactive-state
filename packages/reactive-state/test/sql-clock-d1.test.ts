import { desc, lt, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { Engine } from '../src/authority/node-engine.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { clockOfWords, readsClock } from '../src/sql/sqlite/clock.ts';
import { type LocalD1, localD1 } from '../src/sql/sqlite/local-d1.ts';

/**
 * A statement of SQLite's that reads the database's own clock or chance — `datetime('now')`,
 * `unixepoch()`, `CURRENT_TIMESTAMP`, `random()` and their kin — answers otherwise with no commit
 * of any row it read. A route every visitor shares that runs one is the request's, as one whose
 * code reads the clock is, and a session's render of one is timed by the kind of read alone, of no
 * text of the statement. A statement that only names such a word — a column, a string, a comment —
 * or reads a date of a value is as any other. Of a file in D1's shape (`localD1`), each test of a
 * follow of its own, whose plans no other test asked.
 */

const cards = sqliteTable('cards', {
  currentDate: text('current_date'),
  due: text(),
  id: text().primaryKey(),
  made: text(),
  now: text(),
  random: text(),
  title: text().notNull(),
});
const schema = { cards };
const DDL = [
  'CREATE TABLE cards (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, due TEXT, now TEXT, random TEXT, "current_date" TEXT, made TEXT DEFAULT CURRENT_TIMESTAMP)',
  "CREATE VIEW overdue AS SELECT id, title FROM cards WHERE due < datetime('now')",
  "CREATE VIEW stamped AS SELECT strftime('%s') AS ts FROM cards",
  "INSERT INTO cards (id, title, due, now, random, \"current_date\") VALUES ('c1', 'First', '2020-01-01', 'n', 'r', 'd')",
];
const BUILD = 'b_sql_clock_d1';
const COMPONENT = 'components/card';
/** Another root of the same statement, under a route of its own. */
const AGAIN = 'components/card-again';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** What a session's render of such a statement is timed by: its kind, and nothing of its text. */
const CLOCK = "a statement that reads the database's own clock or chance";

type Orm = ReturnType<typeof drizzle<typeof schema>>;
type Read = (orm: Orm) => Promise<readonly unknown[]>;

/** A statement of the application's own text, of no value. */
function raw(statement: string): Read {
  return async (orm) => orm.all(sql.raw(statement));
}

/** A statement of the application's own text, run on the tracked binding with `values`. */
function bound(statement: string, ...values: readonly unknown[]): Read {
  return async (orm) => {
    const binding = orm.$client as unknown as LocalD1;
    const { results } = await binding
      .prepare(statement)
      .bind(...values)
      .all();
    return results;
  };
}

/** What each root reads: the clock or chance of SQLite's, in each form a statement writes it. */
const CLOCKED: readonly (readonly [string, Read])[] = [
  ["datetime('now')", raw("SELECT title AS v FROM cards WHERE due < datetime('now')")],
  ["date('now')", raw("SELECT date('now') AS v FROM cards")],
  ["time('now')", raw("SELECT time('now') AS v FROM cards")],
  ["julianday('now')", raw("SELECT julianday('now') AS v FROM cards")],
  ['unixepoch()', raw('SELECT unixepoch() AS v FROM cards')],
  ["unixepoch('now')", raw("SELECT unixepoch('now') AS v FROM cards")],
  ["strftime('%Y')", raw("SELECT strftime('%Y') AS v FROM cards")],
  ["strftime('%Y', 'now')", raw("SELECT strftime('%Y', 'now') AS v FROM cards")],
  ['CURRENT_TIMESTAMP', raw('SELECT CURRENT_TIMESTAMP AS v FROM cards')],
  ['CURRENT_DATE', raw('SELECT CURRENT_DATE AS v FROM cards')],
  ['CURRENT_TIME', raw('SELECT CURRENT_TIME AS v FROM cards')],
  ['random()', raw('SELECT random() AS v FROM cards')],
  ['randomblob(4)', raw('SELECT hex(randomblob(4)) AS v FROM cards')],
  ["datetime('now', '-7 days')", raw("SELECT datetime('now', '-7 days') AS v FROM cards")],
  ["datetime('NOW')", raw("SELECT datetime('NOW') AS v FROM cards")],
  ["datetime(coalesce(due, 'now'))", raw("SELECT datetime(coalesce(due, 'now')) AS v FROM cards")],
  ['a quoted call, "random"()', raw('SELECT "random"() AS v FROM cards')],
  ["a view of datetime('now')", raw('SELECT title AS v FROM overdue')],
  [
    "a bound value of 'now'",
    async (orm) => orm.all(sql`SELECT datetime(${'now'}) AS v FROM ${cards}`),
  ],
  [
    "Drizzle's where of sql`datetime('now')`",
    async (orm) => {
      return orm
        .select({ v: cards.title })
        .from(cards)
        .where(lt(cards.due, sql`datetime('now')`));
    },
  ],
  [
    "Drizzle's orderBy of sql`random()`",
    async (orm) => {
      return orm
        .select({ v: cards.title })
        .from(cards)
        .orderBy(sql`random()`);
    },
  ],
  [
    "Drizzle's selected sql`CURRENT_TIMESTAMP`",
    async (orm) => orm.select({ v: sql<string>`CURRENT_TIMESTAMP` }).from(cards),
  ],
  // A modifier in the time value's place: of `subsec` and `subsecond`, SQLite reads the clock; of
  // another (`localtime`), it answers NULL, which a render is noted of all the same.
  ["unixepoch('subsec')", raw("SELECT unixepoch('subsec') AS v FROM cards")],
  ["datetime('subsecond')", raw("SELECT datetime('subsecond') AS v FROM cards")],
  ["strftime('%s', 'subsec')", raw("SELECT strftime('%s', 'subsec') AS v FROM cards")],
  ["timediff('subsec', due)", raw("SELECT timediff('subsec', due) AS v FROM cards")],
  ["date('start of month')", raw("SELECT date('start of month') AS v FROM cards")],
  ["datetime('localtime')", raw("SELECT datetime('localtime') AS v FROM cards")],
  [
    "datetime(coalesce(due, 'subsec'))",
    raw("SELECT datetime(coalesce(due, 'subsec')) AS v FROM cards"),
  ],
  [
    "datetime(lower('SUBSEC')), a time value computed",
    raw("SELECT datetime(lower('SUBSEC')) AS v FROM cards"),
  ],
  [
    "a bound value of 'subsec'",
    async (orm) => orm.all(sql`SELECT unixepoch(${'subsec'}) AS v FROM ${cards}`),
  ],
  [
    "a bound value of 'SUBSECOND' after a format",
    async (orm) => orm.all(sql`SELECT strftime('%s', ${'SUBSECOND'}) AS v FROM ${cards}`),
  ],
  // What the bytecode or the words tell not for certain: each is taken for a read of the clock.
  [
    "a numbered value 'subsec' given both as a time value's fallback and as a modifier",
    bound('SELECT unixepoch(coalesce(due, ?1)) AS a, unixepoch(due, ?1) AS b FROM cards', 'subsec'),
  ],
  [
    "a view's strftime('%s') beside a call of a time value the code writes",
    raw("SELECT ts, strftime('%s', '2020-01-01') AS fixed FROM stamped"),
  ],
  [
    'a constant time value its register is loaded with in more than one way',
    async (orm) => {
      return orm.all(
        sql`SELECT datetime(CASE WHEN ${1} THEN 'SUB' || 'SEC' ELSE 1700000000 END) AS v FROM ${cards}`,
      );
    },
  ],
  [
    'a time value of a bound date or a text, coalesced',
    async (orm) => {
      return orm.all(
        sql`SELECT datetime(coalesce(${'2020-01-02'}, '2020-01-01')) AS v FROM ${cards}`,
      );
    },
  ],
  [
    "a time value computed of a column, due || ''",
    raw("SELECT datetime(due || '') AS v FROM cards"),
  ],
  [
    "a time value of a WITH's column, trim(' now ')",
    raw("WITH x AS (SELECT trim(' now ') AS t FROM cards) SELECT datetime(t) AS v FROM x"),
  ],
  ["strftime('%s') of a subquery", raw("SELECT (SELECT strftime('%s')) AS v FROM cards")],
  [
    "strftime('%s') of a WITH",
    raw("WITH x AS (SELECT strftime('%s') AS t FROM cards) SELECT t AS v FROM x"),
  ],
];

/** What each root reads that is no read of the clock or chance: what stays every visitor's. */
const PLAIN: readonly (readonly [string, Read])[] = [
  [
    'columns named now, random and current_date',
    async (orm) => {
      return orm
        .select({ a: cards.now, b: cards.random, c: cards.currentDate })
        .from(cards)
        .orderBy(desc(cards.now));
    },
  ],
  [
    'the words inside a string and a comment',
    raw("SELECT 'datetime(''now''), random(), CURRENT_TIMESTAMP' AS v FROM cards -- random()"),
  ],
  ['datetime(due)', raw('SELECT datetime(due) AS v FROM cards')],
  ["strftime('%Y', due)", raw("SELECT strftime('%Y', due) AS v FROM cards")],
  ['unixepoch(due)', raw('SELECT unixepoch(due) AS v FROM cards')],
  ["date(due, '+1 day')", raw("SELECT date(due, '+1 day') AS v FROM cards")],
  ["the text 'now' beside no date", raw("SELECT 'now' AS v FROM cards")],
  ['a column of a default of CURRENT_TIMESTAMP', raw('SELECT made AS v FROM cards')],
  [
    'a bound value of a date',
    async (orm) => orm.all(sql`SELECT datetime(${'2020-01-02'}) AS v FROM ${cards}`),
  ],
  [
    "Drizzle's where of a value",
    async (orm) => orm.select({ v: cards.title }).from(cards).where(lt(cards.due, '2030-01-01')),
  ],
  ["unixepoch(due, 'subsec'), a modifier", raw("SELECT unixepoch(due, 'subsec') AS v FROM cards")],
  // No modifier of `now` is SQLite's: of a time value of the row's, it answers NULL.
  ["date(due, 'now'), a modifier", raw("SELECT date(due, 'now') AS v FROM cards")],
  ["datetime(due, 'localtime')", raw("SELECT datetime(due, 'localtime') AS v FROM cards")],
  [
    "datetime(1700000000, 'unixepoch')",
    raw("SELECT datetime(1700000000, 'unixepoch') AS v FROM cards"),
  ],
  ['datetime(NULL)', raw('SELECT datetime(NULL) AS v FROM cards')],
  [
    "a bound modifier of 'subsec'",
    async (orm) => orm.all(sql`SELECT unixepoch(${cards.due}, ${'subsec'}) AS v FROM ${cards}`),
  ],
  [
    'a bound number as a time value',
    async (orm) => orm.all(sql`SELECT datetime(${1_700_000_000}, 'unixepoch') AS v FROM ${cards}`),
  ],
  [
    'a date of an outer column in a correlated subquery',
    raw('SELECT (SELECT datetime(c.due)) AS v FROM cards AS c'),
  ],
  // `random` is the table's fifth column, read by `Column 0 4 …`; the date's register is 4 too.
  [
    'a bound date beside a column whose number is its register',
    async (orm) => {
      return orm.all(
        sql`SELECT ${cards.random} AS r, datetime(${'2020-01-02'}) AS v FROM ${cards}`,
      );
    },
  ],
];

/** Whether D1 refuses every `EXPLAIN`, of a statement of a table no database holds in its place. */
type Explains = 'answers' | 'refuses';

/** A database of memory alone of the card `c1` and the follow's log, closed as the test ends. */
async function databaseOf(
  follow: ReturnType<typeof followDrizzle<typeof schema>>,
  explains: Explains,
): Promise<LocalD1> {
  const local = localD1(':memory:');
  onTestFinished(() => {
    local.close();
  });
  const statements = [...DDL, ...follow.captureSql()];
  await local.batch(statements.map((statement) => local.prepare(statement)));
  if (explains === 'answers') return local;
  return {
    ...local,
    prepare: (statement) => {
      const refused = /^EXPLAIN\b/u.test(statement);
      return local.prepare(refused ? 'SELECT * FROM "refused EXPLAIN"' : statement);
    },
  };
}

/** A read of the rows due before a date the code makes, as a value: the code's read of the clock. */
async function datedByCode(orm: Orm) {
  return orm.select({ v: cards.title }).from(cards).where(lt(cards.due, new Date().toISOString()));
}
/** The root `component`, of what `read` answers, as text. */
function cardProgram(component: string, orm: Orm, read: Read): ComponentProgram {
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
 * An engine of two roots of `read`, each of a route every visitor shares: how a visitor of no
 * session is answered each, a session's render of each, and what the stats say timed them.
 */
async function opened(read: Read, explains: Explains = 'answers') {
  const follow = followDrizzle(schema, { store: 'cards' });
  const binding = await databaseOf(follow, explains);
  const orm = drizzle(follow.client(binding) as never, { schema });
  const engine = new Engine({
    buildId: BUILD,
    database: followedDb(follow),
    externalPollMs: IDLE_POLL_MS,
    programs: [cardProgram(COMPONENT, orm, read), cardProgram(AGAIN, orm, read)],
    routes: [routeOf('card', COMPONENT), routeOf('again', AGAIN)],
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  const { sessionId } = await engine.login('alice');
  return {
    render: async (component = COMPONENT) =>
      engine.render(sessionId, { build: BUILD, component, props: {} }),
    shared: async (route = '/card') =>
      engine.renderShared(null, { build: BUILD, props: {}, route }),
    timed: async () => (await engine.stats()).follow.timed,
  };
}

describe("a render of a statement that reads D1's own clock or chance", () => {
  it.each(CLOCKED)('is the request’s where every visitor shares it, of %s', async (_, read) => {
    const { shared } = await opened(read);

    await expect(shared()).resolves.toMatchObject({ kind: 'session' });
  });

  it.each(CLOCKED)('times a session’s render by no text of it, of %s', async (_, read) => {
    const { render, timed } = await opened(read);
    await render();

    const counted = await timed();

    expect(counted).toStrictEqual({ [COMPONENT]: { [CLOCK]: 1 } });
    expect(JSON.stringify(counted)).not.toContain('cards');
  });

  it('notes it of each render that takes the plan another render kept', async () => {
    const { render, shared, timed } = await opened(raw("SELECT datetime('now') AS v FROM cards"));

    const answers = [await shared('/card'), await shared('/again')];
    await render(COMPONENT);
    await render(AGAIN);

    expect(answers.map((answer) => answer.kind)).toStrictEqual(['session', 'session']);
    // Each root's render as the request's, for the visitor of none, is counted beside the session's.
    await expect(timed()).resolves.toStrictEqual({
      [AGAIN]: { [CLOCK]: 2 },
      [COMPONENT]: { [CLOCK]: 2 },
    });
  });

  it('notes it by the words of a statement whose plan D1 answers not', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // The client's warning of a D1 that answers no plan, which this one does on purpose.
    });
    // A text read plainly, its table named with the schema `main`, whose words say it reads followed
    // tables alone.
    const read = raw(
      `SELECT "cards"."title" AS "v" FROM main."cards" WHERE "cards"."due" < datetime('now')`,
    );
    const { render, shared, timed } = await opened(read, 'refuses');

    await expect(shared()).resolves.toMatchObject({ kind: 'session' });

    await render();

    // The render as the request's, for the visitor of none, is counted beside the session's.
    await expect(timed()).resolves.toStrictEqual({ [COMPONENT]: { [CLOCK]: 2 } });
  });

  it('notes a time value computed by the words of a statement whose plan D1 answers not', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // The client's warning of a D1 that answers no plan, which this one does on purpose.
    });
    const read = raw(`SELECT datetime(trim(' now ')) AS "v" FROM main."cards"`);
    const { render, shared, timed } = await opened(read, 'refuses');

    await expect(shared()).resolves.toMatchObject({ kind: 'session' });

    await render();

    await expect(timed()).resolves.toStrictEqual({ [COMPONENT]: { [CLOCK]: 2 } });
  });

  it('notes subsec by the words of a statement whose plan D1 answers not', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // The client's warning of a D1 that answers no plan, which this one does on purpose.
    });
    const read = raw(`SELECT unixepoch('subsec') AS "v" FROM "cards"`);
    const { shared } = await opened(read, 'refuses');

    await expect(shared()).resolves.toMatchObject({ kind: 'session' });
  });
});

describe("the words of a statement of no plan, of D1's clock", () => {
  it('note a numbered value given both as a time value and as a modifier, of its value', () => {
    const clock = clockOfWords(
      'SELECT unixepoch(coalesce("cards"."due", ?1)) AS "a", unixepoch("cards"."due", ?1) AS "b" FROM "cards"',
    );

    // A time value computed — `coalesce` of a column and a value — is a read whatever the value.
    expect(readsClock(clock, ['subsec'])).toBe(true);
    expect(readsClock(clock, ['+1 day'])).toBe(true);
  });

  it.each([
    ["trim(' now ')", `SELECT datetime(trim(' now ')) AS "v" FROM "cards"`],
    ['a concatenation', `SELECT datetime('n' || 'ow') AS "v" FROM "cards"`],
    ['a CASE', `SELECT datetime(CASE WHEN "cards"."id" = ?1 THEN 'x' END) AS "v" FROM "cards"`],
    ['a cast', `SELECT datetime(CAST("cards"."due" AS TEXT)) AS "v" FROM "cards"`],
    ['a subquery', `SELECT datetime((SELECT 'now')) AS "v" FROM "cards"`],
    ['parentheses', `SELECT datetime(("cards"."due")) AS "v" FROM "cards"`],
    [
      'a column of a statement of a subquery',
      `SELECT datetime("t"."d") AS "v" FROM (SELECT 'now' AS "d") AS "t"`,
    ],
  ])('note a time value of %s, computed, whatever the values', (_, statement) => {
    expect(readsClock(clockOfWords(statement), ['2020-01-01'])).toBe(true);
  });

  it.each([
    ['a column', 'SELECT datetime("cards"."due") AS "v" FROM "cards"'],
    ['a number', 'SELECT datetime(-1700000000.5) AS "v" FROM "cards"'],
    ['NULL', 'SELECT datetime(NULL) AS "v" FROM "cards"'],
    ['a text of a date', `SELECT datetime('2020-01-01', 'subsec') AS "v" FROM "cards"`],
  ])('note no time value of %s', (_, statement) => {
    expect(readsClock(clockOfWords(statement), [])).toBe(false);
  });

  it('note no value given as a modifier alone', () => {
    const clock = clockOfWords('SELECT unixepoch("cards"."due", ?1) AS "b" FROM "cards"');

    expect(readsClock(clock, ['subsec'])).toBe(false);
  });
});

describe("a render of a statement that names D1's clock or chance but reads neither", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(PLAIN)('is every visitor’s, of %s', async (_, read) => {
    const { shared } = await opened(read);

    await expect(shared()).resolves.toMatchObject({ kind: 'shared' });
  });

  it.each(PLAIN)('times no session’s render, of %s', async (_, read) => {
    const { render, timed } = await opened(read);
    await render();

    await expect(timed()).resolves.toStrictEqual({});
  });

  it('is every visitor’s of a modifier subsec, by the words of a statement of no plan', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // The client's warning of a D1 that answers no plan, which this one does on purpose.
    });
    const read = raw(`SELECT unixepoch("cards"."due", 'subsec') AS "v" FROM main."cards"`);
    const { shared } = await opened(read, 'refuses');

    await expect(shared()).resolves.toMatchObject({ kind: 'shared' });
  });

  it('is every visitor’s of datetime(due), by the words of a statement of no plan', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // The client's warning of a D1 that answers no plan, which this one does on purpose.
    });
    const read = raw('SELECT datetime("cards"."due") AS "v" FROM main."cards"');
    const { shared } = await opened(read, 'refuses');

    await expect(shared()).resolves.toMatchObject({ kind: 'shared' });
  });

  it('times a session’s render of a date the code makes by that read, not the statement', async () => {
    const { render, timed } = await opened(datedByCode);
    await render();

    await expect(timed()).resolves.toStrictEqual({ [COMPONENT]: { 'new Date()': 1 } });
  });
});
