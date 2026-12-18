import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { drizzle } from 'drizzle-orm/node-postgres';
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { Engine } from '../src/authority/node-engine.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import { watchUntracked } from '../src/server/untracked.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { openedWith } from './support/drizzle.ts';
import { notedOf, renderOf } from './support/untracked-noted.ts';

/**
 * What the database client reads as the framework's client runs a statement for a render — PGlite's
 * runtime reads the clock as its backend runs each one, a `pg` pool chance as it signs a connection
 * in — is the client's own, of nothing a render answers: a session's render is not timed by it, and
 * a render every visitor shares is not the request's for it. What the application's code reads is
 * noted as ever: of another render, while the statement is under way; of the body of a
 * transaction, a statement's own callback and a column's default, which the client runs; and of a
 * statement the code sends its PGlite itself, past the framework's client.
 */

const tasks = pgTable('tasks', { id: text().primaryKey(), title: text().notNull() });
/** A table whose key a column's default makes, reading the clock as the application's code. */
const stamped = pgTable('stamped', {
  id: text()
    .primaryKey()
    .$defaultFn(() => `s${String(Date.now())}`),
});
const schema = { stamped, tasks };
const DDL = `
  CREATE TABLE tasks (id text PRIMARY KEY, title text NOT NULL);
  INSERT INTO tasks VALUES ('t1', 'First');
  CREATE TABLE stamped (id text PRIMARY KEY);
  -- STABLE: a statement of a VOLATILE function, a function's default, is one of the database's
  -- clock or chance, which a render is noted of beside its own reads (\`clock-plans.ts\`).
  CREATE FUNCTION noisy() RETURNS integer LANGUAGE plpgsql STABLE AS $$
  BEGIN
    RAISE NOTICE 'noisy';
    RETURN 1;
  END
  $$;
`;
const BUILD = 'b_client_own';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** Each test makes a PGlite of its own, as long as a second and more under load. */
const TEST_TIMEOUT_MS = 20_000;

type Opened = Awaited<ReturnType<typeof openedWith<typeof schema>>>;

/** A root of the tasks' titles, as the application's Drizzle reads them; `also` beside it. */
function tasksRoot(setup: Opened, component: string, also: () => unknown): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate: async (_props: Readonly<Record<string, unknown>>, $: RenderScope) => {
      const rows = await setup.orm.select().from(tasks);
      also();
      return $.h('p', null, rows.map((row) => row.title).join(','));
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

/**
 * An engine of a root that reads the tasks, and of one that reads the clock besides, each of a
 * route every visitor shares: a session's render of each, and what its stats say timed it.
 */
async function app() {
  const setup = await openedWith(schema, DDL);
  const plain = tasksRoot(setup, 'components/tasks', () => null);
  const clocked = tasksRoot(setup, 'components/clocked', () => Date.now());
  const engine = new Engine({
    buildId: BUILD,
    database: followedDb(setup.follow),
    externalPollMs: IDLE_POLL_MS,
    programs: [plain, clocked],
    routes: [plain, clocked].map((root) => {
      return {
        blocking: true,
        middleware: [],
        page: `${root.component}/page.tsx`,
        params: [],
        props: {},
        root: root.component,
        route: `/${root.component}`,
        shared: true,
      };
    }),
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  const { sessionId } = await engine.login('alice');
  return {
    clocked,
    plain,
    render: async (root: ComponentProgram) => {
      const asked = { build: BUILD, component: root.component, props: {} };
      return engine.render(sessionId, asked);
    },
    shared: async (root: ComponentProgram) => {
      const asked = { build: BUILD, props: {}, route: `/${root.component}` };
      return engine.renderShared(null, asked);
    },
    timed: async () => (await engine.stats()).follow.timed,
  };
}

/**
 * A pool of `pg`'s shape over `pg`, which runs a text of no values as `pg`'s simple protocol does,
 * of each of its statements, and reads chance as it runs each — as `pg` reads the nonce of SCRAM as
 * it signs a new connection in, in the context the pool connects in.
 */
function poolOver(pg: PGlite) {
  const answered = async (statement: string, values: unknown): Promise<unknown> => {
    if (Array.isArray(values)) return pg.query(statement, values);
    const results = await pg.exec(statement);
    return results.length === 1 ? results[0] : results;
  };
  return {
    connect: () => Promise.reject(new Error('No checkout of this pool.')),
    query: async (first: unknown, values?: unknown) => {
      await Promise.resolve();
      crypto.getRandomValues(new Uint8Array(1));
      if (typeof first === 'string') return answered(first, values);
      const config = first as { readonly text: string; readonly values?: unknown };
      return answered(config.text, config.values ?? values);
    },
    totalCount: 0,
  };
}

/** A table of a timestamp and a number, which `pg` parses of their text by a parser of each type. */
const marks = pgTable('marks', {
  at: timestamp({ mode: 'string' }).notNull(),
  id: text().primaryKey(),
  n: integer().notNull(),
});
const pooledSchema = { marks, tasks };

/**
 * A `pg.Pool` of real `pg` over a PGlite of the tasks and the marks, served by PostgreSQL's
 * protocol, and the client a render's statements are followed by: `pg` calls a statement's own
 * `types.getTypeParser` as each answer comes, and the parser it answers of each value, in the
 * context of the connection's socket.
 */
async function pooled() {
  const db = await PGlite.create();
  await db.exec(`
    CREATE TABLE tasks (id text PRIMARY KEY, title text NOT NULL);
    INSERT INTO tasks VALUES ('t1', 'First');
    CREATE TABLE marks (id text PRIMARY KEY, at timestamp NOT NULL, n integer NOT NULL);
    INSERT INTO marks VALUES ('m1', '2020-01-02 03:04:05', 7);
  `);
  const follow = followDrizzle(pooledSchema);
  for (const statement of follow.captureSql()) await db.query(statement);
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0 });
  await server.start();
  const port = Number(server.getServerConn().split(':').at(-1));
  const pool = new Pool({
    database: 'postgres',
    host: '127.0.0.1',
    max: 1,
    port,
    user: 'postgres',
  });
  onTestFinished(async () => {
    await pool.end();
    await server.stop();
    await db.close();
  });
  const client = follow.client(pool);
  return { client, orm: drizzle({ client, schema: pooledSchema }) };
}

/** A parser of a value's text that reads the clock: the render's own code. */
function clockedParser(value: string): string {
  return `${value} at ${String(Date.now())}`;
}

/**
 * A statement of the tasks' one title whose own `types.getTypeParser` answers a parser that reads
 * the clock as `pg` parses the title, which `pg` calls as the client's.
 */
function clockedParse(client: Awaited<ReturnType<typeof pooled>>['client']) {
  return client.query({
    text: 'SELECT title FROM tasks',
    types: { getTypeParser: () => clockedParser },
  });
}

describe('what the render hands a pool of its own', () => {
  beforeAll(() => {
    watchUntracked();
  });

  it(
    'notes once the clock a parser reads that a statement’s `getTypeParser` answers',
    async () => {
      const { client } = await pooled();

      await expect(notedOf(async () => clockedParse(client))).resolves.toStrictEqual([
        'Date.now()',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'binds a render every visitor shares of such a parser to the request',
    async () => {
      const { client } = await pooled();

      await expect(notedOf(async () => clockedParse(client), 'shared')).resolves.toStrictEqual([
        'Date.now()',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'parses a render’s values by Drizzle’s own parsers of each query, of no read noted',
    async () => {
      const { orm } = await pooled();
      let rows: unknown;

      const noted = await notedOf(async () => {
        rows = await orm.select().from(marks);
      });

      // Drizzle's parser of a timestamp answers its text, and `pg`'s own of an integer a number.
      expect(rows).toStrictEqual([{ at: '2020-01-02 03:04:05', id: 'm1', n: 7 }]);
      expect(noted).toStrictEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('what the database client reads as it runs a render’s statement', () => {
  beforeAll(() => {
    watchUntracked();
  });

  it(
    'times no session’s render over PGlite',
    async () => {
      const { plain, render, timed } = await app();

      await render(plain);

      await expect(timed()).resolves.toStrictEqual({});
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'keeps a route over PGlite every visitor’s',
    async () => {
      const { plain, shared } = await app();

      await expect(shared(plain)).resolves.toMatchObject({ kind: 'shared' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'binds no render every visitor shares to the request, of a statement and its plan',
    async () => {
      const setup = await openedWith(schema, DDL);

      await expect(
        notedOf(async () => setup.orm.select().from(tasks), 'shared'),
      ).resolves.toStrictEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'notes nothing a pool reads as it runs a render’s statement',
    async () => {
      const setup = await openedWith(schema, DDL);
      const client = followDrizzle(schema).client(poolOver(setup.pg));

      await expect(
        notedOf(async () => client.query('SELECT title FROM tasks')),
      ).resolves.toStrictEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'notes the clock another render reads while a statement of the first is under way',
    async () => {
      const setup = await openedWith(schema, DDL);
      const query = vi.spyOn(setup.pg, 'query');
      // What holds PGlite's turn, so that the first render's statement waits under way.
      const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
      const holding = setup.pg.transaction(async () => released);
      const first = renderOf();
      const second = renderOf();

      const reading = first.run(async () => setup.orm.select().from(tasks));
      await vi.waitFor(() => {
        expect(query.mock.calls.length).toBeGreaterThan(0);
      });
      await second.run(async () => {
        await Promise.resolve();
        return Date.now();
      });
      release(undefined);
      await Promise.all([holding, reading]);

      expect(second.noted).toStrictEqual(['Date.now()']);
      expect(first.noted).toStrictEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'notes the clock the body of a render’s transaction reads, once',
    async () => {
      const setup = await openedWith(schema, DDL);

      const noted = await notedOf(async () => {
        return setup.orm.transaction(async (tx) => {
          Date.now();
          return tx.select().from(tasks);
        });
      });

      expect(noted).toStrictEqual(['Date.now()']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'notes the clock a statement’s own callback reads as the client calls it, once',
    async () => {
      const setup = await openedWith(schema, DDL);
      const onNotice = vi.fn(() => Date.now());

      const noted = await notedOf(async () =>
        setup.orm.$client.query('SELECT noisy() AS n', [], { onNotice }),
      );

      expect(onNotice).toHaveBeenCalledTimes(1);
      expect(noted).toStrictEqual(['Date.now()']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'notes the clock a column’s default reads, once',
    async () => {
      const setup = await openedWith(schema, DDL);

      const noted = await notedOf(async () => {
        // A write, which a render may not send: the default ran as the code built it.
        await expect(setup.orm.insert(stamped).values({})).rejects.toThrow('Failed query');
      });

      expect(noted).toStrictEqual(['Date.now()']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'notes what PGlite reads of a statement the code sends it past the framework’s client',
    async () => {
      const setup = await openedWith(schema, DDL);

      await expect(notedOf(async () => setup.pg.query('SELECT 1'))).resolves.toContain(
        'Date.now()',
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'times a session’s render over PGlite that reads the clock itself',
    async () => {
      const { clocked, render, timed } = await app();

      await render(clocked);

      await expect(timed()).resolves.toStrictEqual({ [clocked.component]: { 'Date.now()': 1 } });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'binds a route over PGlite whose code reads the clock to the request',
    async () => {
      const { clocked, shared } = await app();

      await expect(shared(clocked)).resolves.toMatchObject({ kind: 'session' });
    },
    TEST_TIMEOUT_MS,
  );
});
