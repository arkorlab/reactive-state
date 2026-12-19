import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { type SQL, sql as raw } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { Client, Pool } from 'pg';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { OperationCall } from '../src/program.ts';
import { forbidden } from '../src/server/index.ts';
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
/** Long enough that a statement sent beside a transaction has asked for what it waits for. */
const SETTLE_MS = 50;
/** How long an operation may run where none is meant to be cut short, and what a poll waits for. */
const PATIENT_MS = 10_000;
/** How many times a start whose first read of the log ran past its limit is made again. */
const STARTS = 10;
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

/** What a statement the code does not wait for is let end with: nothing, of its outcome. */
function ignored(): void {
  // The test asks what the database holds, not what the statement answered.
}

/** Waits `ms` on a timer. */
async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitPastDeadline(): Promise<void> {
  await wait(TIME.pastMs);
}

function throwAfterRead(): never {
  throw new Error('after the function');
}

/**
 * `engineOf`, made again where the one read of the log its start makes ran past the limit of a
 * machine under load: the limit an operation has is the limit of that read too.
 */
async function engineSure(...made: Parameters<typeof engineOf>) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await engineOf(...made);
    } catch (error) {
      const late = String(error).includes('change log did not answer');
      if (!late || attempt >= STARTS) throw error;
    }
  }
}

/** `engine.poke()`, until a read of the log ends within its limit: the schema's change is read then. */
async function poked(engine: { readonly poke: () => Promise<void> }): Promise<void> {
  await vi.waitFor(
    async () => {
      await engine.poke();
    },
    { interval: 50, timeout: PATIENT_MS },
  );
}

/** Waits until the functions of the tests have written once: a statement may be late. */
async function bumpedOnce(setup: { readonly pg: unknown }): Promise<void> {
  await vi.waitFor(
    async () => {
      await expect(bumped(setup)).resolves.toBe(1);
    },
    { interval: 50, timeout: PATIENT_MS },
  );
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

/** Each operation sends its statement, then runs `afterRead`. The test can await the body itself. */
function operationsOf(
  setup: Opened,
  tally: { body: Promise<void>; runs: number },
  texts: Readonly<Record<string, string>>,
  afterRead: () => Promise<void>,
) {
  return Object.fromEntries(
    Object.entries(texts).map(([name, statement]) => {
      const run = async (): Promise<void> => {
        await setup.orm.execute(raw.raw(statement));
        await afterRead();
      };
      return [
        name,
        (): Promise<void> => {
          tally.runs += 1;
          tally.body = run();
          return tally.body;
        },
      ];
    }),
  );
}

/** The call of `name` of the test's module, of an id of its own. */
function callOf(name: string, operationId = `op-${name}`): OperationCall {
  return { args: [], build: BUILD, module: MODULE, name, operationId };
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

/** How many functions of `name` the database holds: one where a drop was rolled back. */
async function functionsNamed(setup: { readonly pg: unknown }, name: string): Promise<unknown> {
  const { pg } = setup as {
    readonly pg: {
      readonly query: (
        statement: string,
        values: string[],
      ) => Promise<{ readonly rows: readonly { n: number }[] }>;
    };
  };
  const { rows } = await pg.query('SELECT count(*)::int AS n FROM pg_proc WHERE proname = $1', [
    name,
  ]);
  return rows[0]?.n;
}

/** An engine of the operations of `texts`, each with a short time to answer in. */
async function engineWith(
  setup: Opened,
  texts: Readonly<Record<string, string>>,
  afterRead: () => Promise<void>,
) {
  const tally = { body: Promise.resolve(), runs: 0 };
  const rendering = await engineSure(
    setup,
    (_props, $) => $.h('p', null, 'shown'),
    {
      [MODULE]: {
        ...operationsOf(setup, tally, texts, afterRead),
        probe: async (): Promise<void> => {
          await setup.orm.execute(raw`select count(*) from tasks`);
          throw new Error('The probe asks what the set says of a read.');
        },
      },
    },
    { timeoutMs: TIME.timeoutMs },
  );
  // The set is asked beside the first statement, which is taken for one that may write meanwhile:
  // a refusal of the probe, a read of no function that writes, says it is known.
  await vi.waitFor(
    async () => {
      const call = callOf('probe', crypto.randomUUID());
      const probed = await rejection(rendering.engine.operate(rendering.session, call));

      expect(probed).toMatchObject({ code: 'OPERATION_REJECTED' });
    },
    { interval: 50, timeout: PATIENT_MS },
  );
  return { ...rendering, tally };
}

const WRITING = {
  plain: 'select bump()',
  qualified: 'select public.bump()',
  quoted: 'select "Bump"()',
  values: 'values (bump())',
  withed: 'with r as (select bump()) select * from r',
  afterDistinctOn: 'select distinct on (1) bump()',
  afterOperator: 'select 1 operator(pg_catalog.+) bump()',
} as const;

describe.each(WAYS)('an operation that reads through a function that writes, through %s', (way) => {
  it.each(Object.keys(WRITING))(
    'is not sent again after a fault of its time, as `%s`',
    async (name) => {
      const setup = await opened(way);
      const { engine, session, tally } = await engineWith(setup, WRITING, waitPastDeadline);

      const first = await rejection(engine.operate(session, callOf(name)));
      const again = await rejection(engine.operate(session, callOf(name)));

      expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED' });
      expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED' });
      expect(tally.runs).toBe(1);

      await bumpedOnce(setup);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'answers a failure, not a refusal, where its code throws after it, and keeps it',
    async () => {
      const setup = await opened(way);
      const { engine, session, tally } = await engineWith(setup, WRITING, throwAfterRead);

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
      const { engine, session } = await engineSure(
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
        { timeoutMs: PATIENT_MS },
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
  joined: 'with r as (select id from tasks) select * from r join tasks on (tasks.id = r.id)',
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
        const thrown = await engineWith(setup, READING, throwAfterRead);
        const refused = await rejection(thrown.engine.operate(thrown.session, callOf(name)));

        expect(refused).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });

        let read = Promise.withResolvers<undefined>();
        let finish = Promise.withResolvers<undefined>();
        const waited = await engineWith(setup, READING, () => {
          read.resolve(undefined);
          return finish.promise;
        });
        const call = callOf(name);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
          for (const runs of [1, 2]) {
            read = Promise.withResolvers<undefined>();
            finish = Promise.withResolvers<undefined>();
            const answer = rejection(waited.engine.operate(waited.session, call));

            await expect(Promise.race([read.promise, answer])).resolves.toBeUndefined();

            await vi.advanceTimersByTimeAsync(TIME.timeoutMs);

            await expect(answer).resolves.toMatchObject({
              message: expect.stringContaining(
                `did not settle within ${String(TIME.timeoutMs)} ms`,
              ),
            });
            expect(waited.tally.runs).toBe(runs);

            // The operation id remains reserved until the promise returned by the body settles.
            finish.resolve(undefined);
            await waited.tally.body;
          }
        } finally {
          finish.resolve(undefined);
          vi.useRealTimers();
        }
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe('an operation that calls a function by a name of Unicode escapes with an UESCAPE clause, through a PGlite', () => {
  it(
    'is not sent again after a fault of its time',
    async () => {
      const setup = await opened('a PGlite');
      const texts = { escaped: 'select U&"b!0075mp" UESCAPE \'!\'()' };
      const { engine, session, tally } = await engineWith(setup, texts, waitPastDeadline);

      const first = await rejection(engine.operate(session, callOf('escaped')));
      const again = await rejection(engine.operate(session, callOf('escaped')));

      expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED' });
      expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED' });
      expect(tally.runs).toBe(1);

      await bumpedOnce(setup);
    },
    TEST_TIMEOUT_MS,
  );
});

describe.each(WAYS)(
  'an operation that reads through syntax that is no call, before the functions are known, through %s',
  (way) => {
    it.each([
      "select id from tasks where id in ('a', 'b')",
      "select id from tasks where id = any (array['a'])",
      "select id from tasks where exists (select 1 from tasks where id = 'a')",
      "select coalesce(title, 'none') from tasks",
      'with r as (select id from tasks) select * from r join tasks using (id)',
    ])(
      'answers a refusal where its code throws after it, not a failure: `%s`',
      async (statement) => {
        const setup = await opened(way);
        const { engine, session } = await engineSure(
          setup,
          (_props, $) => $.h('p', null, 'shown'),
          {
            [MODULE]: {
              read: async (): Promise<void> => {
                await setup.orm.execute(raw.raw(statement));
                throw new Error('after the read');
              },
            },
          },
          { timeoutMs: PATIENT_MS },
        );

        const refused = await rejection(engine.operate(session, callOf('read')));

        expect(refused).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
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
        const { engine, session, tally } = await engineWith(setup, texts, waitPastDeadline);
        await rejection(engine.operate(session, callOf('count')));
        await (setup.pg as { query: (statement: string) => Promise<unknown> }).query(
          'CREATE FUNCTION later_bump() RETURNS int LANGUAGE plpgsql AS $$ BEGIN INSERT INTO bumps VALUES (1); RETURN 1; END $$',
        );
        await poked(engine);
        tally.runs = 0;

        const first = await rejection(engine.operate(session, callOf('later')));
        const again = await rejection(engine.operate(session, callOf('later')));

        expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED' });
        expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED' });
        expect(tally.runs).toBe(1);

        await bumpedOnce(setup);
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe.each(WAYS)(
  'an operation whose transaction calls a function before the functions are asked, through %s',
  (way) => {
    it(
      'keeps the refusal after a timestamp read and reports a possible write after a committed function call',
      async () => {
        const setup = await opened(way);
        async function refuseAfterCommit(statement: SQL): Promise<void> {
          await setup.orm.transaction((tx) => tx.execute(statement));
          forbidden();
        }
        const { engine, session } = await engineSure(
          setup,
          (_props, $) => $.h('p', null, 'shown'),
          {
            [MODULE]: {
              aggregate: () => refuseAfterCommit(raw`select count(*) from tasks`),
              clock: () => refuseAfterCommit(raw`select now()`),
              timestamp: () => refuseAfterCommit(raw`select current_timestamp`),
            },
          },
          { timeoutMs: PATIENT_MS },
        );

        for (const name of ['aggregate', 'clock']) {
          await expect(engine.operate(session, callOf(name))).rejects.toMatchObject({
            code: 'OPERATION_FAILED',
            status: 500,
          });
        }

        await expect(engine.operate(session, callOf('timestamp'))).rejects.toMatchObject({
          code: 'FORBIDDEN',
          status: 403,
        });
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'sends the statement at once, and is answered as a write where its code throws after it',
      async () => {
        const setup = await opened(way);
        const { engine, session } = await engineSure(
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
            },
          },
          { timeoutMs: PATIENT_MS },
        );

        const committed = await rejection(engine.operate(session, callOf('committed')));

        expect(committed).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
        await expect(bumped(setup)).resolves.toBe(1);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'is not held by what another statement of the connection asks of the functions',
      async () => {
        const setup = await opened(way);
        const { engine, session } = await engineSure(
          setup,
          (_props, $) => $.h('p', null, 'shown'),
          {
            [MODULE]: {
              meanwhile: async (): Promise<void> => {
                let beside: Promise<unknown> | undefined;
                await setup.orm.transaction(async (tx) => {
                  // Asked of the connection, which a PGlite's transaction holds until it ends.
                  beside = Promise.resolve(setup.orm.execute(raw`select count(*) from tasks`));
                  await wait(SETTLE_MS);
                  await tx.execute(raw`select bump()`);
                });
                await beside;
                throw new Error('after the commit');
              },
            },
          },
          { timeoutMs: PATIENT_MS },
        );

        const meanwhile = await rejection(engine.operate(session, callOf('meanwhile')));

        expect(meanwhile).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
        expect((meanwhile as Error).message).toContain('may have written');
        await expect(bumped(setup)).resolves.toBe(1);
      },
      TEST_TIMEOUT_MS,
    );

    it(
      'rolls back a statement that its code does not wait for, where it throws',
      async () => {
        const setup = await opened(way);
        const { engine, session } = await engineSure(
          setup,
          (_props, $) => $.h('p', null, 'shown'),
          {
            [MODULE]: {
              unawaited: async (): Promise<void> => {
                await setup.orm.transaction((tx) => {
                  void tx.execute(raw`select bump()`).catch(ignored);
                  return Promise.reject(new Error('no room'));
                });
              },
            },
          },
          { timeoutMs: PATIENT_MS },
        );

        const unawaited = await rejection(engine.operate(session, callOf('unawaited')));
        // A statement the rollback overtook runs after it; give it the time it takes.
        await wait(TIME.timeoutMs);

        expect(unawaited).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
        await expect(bumped(setup)).resolves.toBe(0);
      },
      TEST_TIMEOUT_MS,
    );
  },
);

describe('an operation whose statements are sent together before the functions are asked', () => {
  it(
    'is answered by each in the order it was called in, a setting set and then shown',
    async () => {
      const setup = await opened('a PGlite');
      const { engine, session } = await engineSure(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            together: async (): Promise<unknown> => {
              const shown = (
                await Promise.all([
                  setup.orm.execute(raw`select count(*) from tasks`),
                  setup.orm.execute(raw`select set_config('app.mode', 'on', false)`),
                  setup.orm.execute(raw`show "app.mode"`),
                ])
              )[2];
              return (shown as { readonly rows: readonly unknown[] }).rows;
            },
          },
        },
        { timeoutMs: PATIENT_MS },
      );

      const receipt = await engine.operate(session, callOf('together'));

      expect(receipt.result).toStrictEqual([{ 'app.mode': 'on' }]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('an operation that sends a transaction of a form the pool does not read, through a pg.Pool', () => {
  it(
    'rolls back a statement sent after a read that names a function, whatever the functions are yet',
    async () => {
      const setup = await opened('a pg.Pool');
      const tracked = (setup as unknown as Awaited<ReturnType<typeof pooled>>).tracked;
      const { engine, session } = await engineSure(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            unread: async (): Promise<void> => {
              const client = await tracked.connect();
              try {
                await client.query('START TRANSACTION;');
                // Sent together, as `pg` queues them: the rollback is the fourth.
                await Promise.all([
                  client.query('select count(*) from tasks'),
                  client.query("INSERT INTO tasks VALUES ('t2', 'Undone')"),
                  client.query('ROLLBACK'),
                ]);
              } finally {
                client.release();
              }
            },
          },
        },
        { timeoutMs: PATIENT_MS },
      );

      await engine.operate(session, callOf('unread'));

      await expect(
        (setup.pg as { query: (statement: string) => Promise<unknown> }).query(
          'SELECT id FROM tasks',
        ),
      ).resolves.toMatchObject({ rows: [] });
    },
    TEST_TIMEOUT_MS,
  );
});

describe.each(WAYS)(
  'the functions of the application’s own that a transaction that rolled back left, through %s',
  (way) => {
    it(
      'are not taken from what the transaction saw: a function it dropped is told again',
      async () => {
        const setup = await opened(way);
        const tally = { runs: 0 };
        const { engine, session } = await engineSure(
          setup,
          (_props, $) => $.h('p', null, 'shown'),
          {
            [MODULE]: {
              dropped: async (): Promise<void> => {
                await setup.orm.transaction(async (tx) => {
                  await tx.execute(raw`drop function bump()`);
                  await tx.execute(raw`select count(*) from tasks`);
                  throw new Error('no room');
                });
              },
              later: async (): Promise<void> => {
                tally.runs += 1;
                await setup.orm.execute(raw`select bump()`);
                await wait(TIME.pastMs);
              },
            },
          },
          { timeoutMs: TIME.timeoutMs },
        );

        // The drop and the read ran, and the throw rolled them back: that is why it is rejected, not
        // a drop or a read that failed, nor its time. A run cut short by a loaded machine is made again.
        await vi.waitFor(
          async () => {
            const call = callOf('dropped', crypto.randomUUID());
            const dropped = await rejection(engine.operate(session, call));

            expect(dropped).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
            expect((dropped as Error).message).toContain('no room');
          },
          { interval: 50, timeout: PATIENT_MS },
        );

        await expect(functionsNamed(setup, 'bump')).resolves.toBe(1);

        const first = await rejection(engine.operate(session, callOf('later')));
        const again = await rejection(engine.operate(session, callOf('later')));

        expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED' });
        expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED' });
        expect(tally.runs).toBe(1);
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
      const { engine, session } = await engineSure(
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
