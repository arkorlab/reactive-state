import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { type SQL, sql as raw } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { Client, Pool } from 'pg';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { OperationCall } from '../src/program.ts';
import { followDrizzle } from '../src/sql/index.ts';
import { engineOf, openedWith } from './support/drizzle.ts';

/**
 * A server operation whose read calls a function of the application's own that writes. Only a
 * volatile function can, so a statement that names one is told to the operation as it tells a
 * write: its record is made before the statement goes, and a fault after it — its time, the
 * storage — is answered as unsettled and kept, where it was sent again and the function ran twice.
 * A read that calls none, or only functions PostgreSQL has or that cannot write, is as it was.
 */

const tasks = pgTable('tasks', { id: text().primaryKey(), title: text().notNull() });
const schema = { tasks };
const DDL = `
  CREATE TABLE tasks (id text PRIMARY KEY, title text NOT NULL);
  CREATE TABLE bumps (n int NOT NULL);
  CREATE FUNCTION bump() RETURNS int LANGUAGE plpgsql AS $$ BEGIN INSERT INTO bumps VALUES (1); RETURN 1; END $$;
  CREATE FUNCTION "Bump"() RETURNS int LANGUAGE plpgsql AS $$ BEGIN INSERT INTO bumps VALUES (1); RETURN 1; END $$;
  CREATE FUNCTION shown() RETURNS int LANGUAGE sql STABLE AS $$ SELECT 1 $$;
`;
const BUILD = 'b_drizzle';
const MODULE = 'actions/functions';
/** How long a call may run in a test of its time, and how long one waits that runs past it. */
const TIME = { pastMs: 600, timeoutMs: 200 } as const;
/** Each test makes a PGlite of its own, as long as a second and more under load. */
const TEST_TIMEOUT_MS = 30_000;
/** A pool's connections, and those of the store's client and of the socket's spare. */
const CONNECTIONS = { pool: 3, served: 5 } as const;

/** What a test's Drizzle runs: a statement, and a transaction of statements. */
interface Orm {
  readonly execute: (query: SQL) => Promise<unknown>;
  readonly transaction: <T>(body: (tx: Orm) => Promise<T>) => Promise<T>;
}

/** The ways the application's Drizzle reaches PostgreSQL that the clients follow. */
const WAYS = ['a PGlite', 'a pg.Pool'] as const;

/** What `promise` was rejected with; a test fails when it was not. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('It was not rejected.');
}

/** Waits `ms` on a timer. */
async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** A PGlite of the tasks, served to a `pg.Pool` and to a client the store reads through. */
async function pooled() {
  const db = await PGlite.create();
  await db.exec(DDL);
  const server = new PGLiteSocketServer({
    db,
    host: '127.0.0.1',
    maxConnections: CONNECTIONS.served,
    port: 0,
  });
  await server.start();
  const port = Number(server.getServerConn().split(':').at(-1));
  const config = { database: 'postgres', host: '127.0.0.1', port, ssl: false, user: 'postgres' };
  const connections = new Pool({ ...config, max: CONNECTIONS.pool });
  const store = new Client(config);
  await store.connect();
  const follow = followDrizzle(schema);
  for (const statement of follow.captureSql()) await store.query(statement);
  onTestFinished(async () => {
    await connections.end();
    await store.end();
    await server.stop();
    await db.close();
  });
  const tracked = follow.client(connections);
  return { follow, orm: drizzle({ client: tracked, schema }), pg: store, tracked };
}

/** The application's database in the way `way` reaches it, with its Drizzle. */
async function opened(way: (typeof WAYS)[number]) {
  const setup = way === 'a PGlite' ? await openedWith(schema, DDL) : await pooled();
  return { ...setup, orm: setup.orm as unknown as Orm };
}

type Opened = Awaited<ReturnType<typeof opened>>;

/** What each operation of `texts` does: sends its statement, and then waits past its time or throws. */
function operationsOf(
  setup: Opened,
  tally: { runs: number },
  texts: Readonly<Record<string, string>>,
  then: 'throw' | 'wait',
) {
  return Object.fromEntries(
    Object.entries(texts).map(([name, statement]) => {
      return [
        name,
        async (): Promise<void> => {
          tally.runs += 1;
          await setup.orm.execute(raw.raw(statement));
          if (then === 'wait') await wait(TIME.pastMs);
          else throw new Error('after the function');
        },
      ];
    }),
  );
}

/** The call of `name` of the test's module, of an id of its own. */
function callOf(name: string): OperationCall {
  return { args: [], build: BUILD, module: MODULE, name, operationId: `op-${name}` };
}

/** How many times the functions of the tests wrote. */
async function bumped(setup: { readonly pg: unknown }): Promise<unknown> {
  const { pg } = setup as {
    readonly pg: {
      readonly query: (statement: string) => Promise<{ readonly rows: readonly { n: number }[] }>;
    };
  };
  const { rows } = await pg.query('SELECT count(*)::int AS n FROM bumps');
  return rows[0]?.n;
}

/** An engine of the operations of `texts`, sent as `then` says, of a short time to answer in. */
async function engineWith(
  setup: Opened,
  texts: Readonly<Record<string, string>>,
  then: 'throw' | 'wait',
) {
  const tally = { runs: 0 };
  const rendering = await engineOf(
    setup,
    (_props, $) => $.h('p', null, 'shown'),
    { [MODULE]: operationsOf(setup, tally, texts, then) },
    { timeoutMs: TIME.timeoutMs },
  );
  return { ...rendering, tally };
}

const WRITING = {
  plain: 'select bump()',
  qualified: 'select public.bump()',
  quoted: 'select "Bump"()',
  values: 'values (bump())',
  withed: 'with r as (select bump()) select * from r',
} as const;

describe.each(WAYS)('an operation that reads through a function that writes, through %s', (way) => {
  it.each(Object.keys(WRITING))(
    'is not sent again after a fault of its time, as `%s`',
    async (name) => {
      const setup = await opened(way);
      const { engine, session, tally } = await engineWith(setup, WRITING, 'wait');

      const first = await rejection(engine.operate(session, callOf(name)));
      const again = await rejection(engine.operate(session, callOf(name)));

      expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED' });
      expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED' });
      expect(tally.runs).toBe(1);
      await expect(bumped(setup)).resolves.toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'answers a failure, not a refusal, where its code throws after it, and keeps it',
    async () => {
      const setup = await opened(way);
      const { engine, session, tally } = await engineWith(setup, WRITING, 'throw');

      const first = await rejection(engine.operate(session, callOf('plain')));
      const again = await rejection(engine.operate(session, callOf('plain')));

      expect(first).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      expect((first as Error).message).toContain('may have written');
      expect(again).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      expect(tally.runs).toBe(1);
      await expect(bumped(setup)).resolves.toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'answers a failure of a transaction that committed it, and a refusal of one that rolled back',
    async () => {
      const setup = await opened(way);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            committed: async (): Promise<void> => {
              await setup.orm.transaction(async (tx) => {
                await tx.execute(raw`select bump()`);
              });
              throw new Error('after the commit');
            },
            rolledBack: async (): Promise<void> => {
              await setup.orm.transaction(async (tx) => {
                await tx.execute(raw`select bump()`);
                throw new Error('no room');
              });
            },
          },
        },
        { timeoutMs: TIME.timeoutMs },
      );

      const committed = await rejection(engine.operate(session, callOf('committed')));
      const rolledBack = await rejection(engine.operate(session, callOf('rolledBack')));

      expect(committed).toMatchObject({ code: 'OPERATION_FAILED' });
      expect(rolledBack).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
      await expect(bumped(setup)).resolves.toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});

const READING = {
  aggregate: 'select count(*) from tasks',
  builtin: 'select lower(title) from tasks',
  random: 'select gen_random_uuid()',
  stable: 'select shown()',
  values: "values (1, lower('A'))",
} as const;

describe.each(WAYS)(
  'an operation that reads through no function that writes, through %s',
  (way) => {
    it.each(Object.keys(READING))(
      'answers a refusal where its code throws after it, and is sent again after a fault of its time, as `%s`',
      async (name) => {
        const setup = await opened(way);
        const thrown = await engineWith(setup, READING, 'throw');
        const refused = await rejection(thrown.engine.operate(thrown.session, callOf(name)));
        const waited = await engineWith(setup, READING, 'wait');

        await rejection(waited.engine.operate(waited.session, callOf(name)));
        await rejection(waited.engine.operate(waited.session, callOf(name)));

        expect(refused).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
        expect(waited.tally.runs).toBe(2);
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe.each(WAYS)(
  'the functions of the application’s own that a schema’s change brings, through %s',
  (way) => {
    it(
      'are asked again as the schema’s generation moves, and then not sent again',
      async () => {
        const setup = await opened(way);
        const texts = { count: 'select count(*) from tasks', later: 'select later_bump()' };
        const { engine, session, tally } = await engineWith(setup, texts, 'wait');
        await rejection(engine.operate(session, callOf('count')));
        await (setup.pg as { query: (statement: string) => Promise<unknown> }).query(
          'CREATE FUNCTION later_bump() RETURNS int LANGUAGE plpgsql AS $$ BEGIN INSERT INTO bumps VALUES (1); RETURN 1; END $$',
        );
        await engine.poke();
        tally.runs = 0;

        const first = await rejection(engine.operate(session, callOf('later')));
        const again = await rejection(engine.operate(session, callOf('later')));

        expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED' });
        expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED' });
        expect(tally.runs).toBe(1);
        await expect(bumped(setup)).resolves.toBe(1);
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe('an operation that sends a statement through a callback before the functions are asked', () => {
  it(
    'is not sent again after a fault of its time, as any call may write until they are',
    async () => {
      const setup = await pooled();
      const tally = { runs: 0 };
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            called: async (): Promise<void> => {
              tally.runs += 1;
              const answered = Promise.withResolvers<undefined>();
              setup.tracked.query('select bump()', () => {
                answered.resolve(undefined);
              });
              await answered.promise;
              await wait(TIME.pastMs);
            },
          },
        },
        { timeoutMs: TIME.timeoutMs },
      );

      const first = await rejection(engine.operate(session, callOf('called')));
      const again = await rejection(engine.operate(session, callOf('called')));

      expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED' });
      expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED' });
      expect(tally.runs).toBe(1);
      await expect(bumped(setup)).resolves.toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});
