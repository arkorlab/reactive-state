import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { pgTable, text } from 'drizzle-orm/pg-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import { Engine } from '../src/authority/node-engine.ts';
import { type OperationCall, PROTOCOL_VERSION } from '../src/program.ts';
import { database, table, text as field } from '../src/server/schema.ts';
import { databaseFor, engineOf, openedWith } from './support/drizzle.ts';
import { followInternals } from './support/follow-store.ts';

/**
 * What the authority answers, and keeps, of an operation that writes the application's own tables
 * and the authority's records both, or that is answered before a statement of it has run: the
 * answer is unsettled at once where a write may have landed with a commit of the authority's, a
 * refusal that was kept lets no later statement through, and a refusal that could not be kept
 * leaves no record of a write that was refused.
 */

const tasks = pgTable('tasks', { id: text().primaryKey(), title: text().notNull() });
const schema = { tasks };
const DDL = `
  CREATE TABLE tasks (id text PRIMARY KEY, title text NOT NULL);
  INSERT INTO tasks VALUES ('t1', 'Write docs');
`;
const BUILD = 'b_drizzle';
const MODULE = 'actions/answers';
/** How long a call may run in a test of its time, and how long one waits that runs past it. */
const TIME = { pastMs: 600, timeoutMs: 200 } as const;
/** Each test makes a PGlite of its own, as long as a second and more under load. */
const TEST_TIMEOUT_MS = 30_000;
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;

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

/** The call of `name` of the test's module, under an id of its own. */
function callOf(name: string): OperationCall {
  return { args: [], build: BUILD, module: MODULE, name, operationId: crypto.randomUUID() };
}

/** The ids of the tasks the database holds, in order. */
async function heldIds(pg: {
  readonly query: (sql: string) => Promise<{ readonly rows: readonly unknown[] }>;
}): Promise<readonly unknown[]> {
  const { rows } = await pg.query('SELECT id FROM tasks ORDER BY id');
  return rows.map((row) => (row as { readonly id: unknown }).id);
}

/** What the message of `error` is, of an error or none. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What `error` says, with what caused it: Drizzle's error of a query holds the one it was refused with. */
function said(error: unknown): string {
  return error instanceof Error ? `${error.message} ${String(error.cause)}` : String(error);
}

/** What `insert` does once the operation has answered, with its refusal noted. */
async function later(
  answered: Promise<undefined>,
  insert: () => Promise<unknown>,
  noted: { error?: unknown },
): Promise<void> {
  await answered;
  try {
    await insert();
  } catch (error) {
    noted.error = error;
  }
}

/** A database of the tables a PGlite holds and a table of the authority's own. */
async function setupOf() {
  const setup = await openedWith(schema, DDL);
  const declared = database({
    ...followInternals(setup.follow).tables,
    notes: table({ body: field({ maxLength: 64 }) }),
  });
  return { declared, setup };
}

describe('an operation that wrote the application’s tables and committed the authority’s, and ran past its time', () => {
  it(
    'is answered as unsettled at once, as a resend is, where a write may have landed',
    async () => {
      const { declared, setup } = await setupOf();
      const noted: { id?: string } = {};
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            both: async (): Promise<void> => {
              await setup.orm.insert(tasks).values({ id: 't2', title: 'Written' });
              await declared.transaction(async () => {
                const record = await declared.notes.insert({ body: 'noted' });
                noted.id = record.id;
              });
              await wait(TIME.pastMs);
            },
            // What the authority holds of the record `both` committed, read by another operation.
            observed: async (): Promise<string | null> => {
              const record = await declared.notes.get(String(noted.id));
              return record?.body ?? null;
            },
          },
        },
        { database: declared, timeoutMs: TIME.timeoutMs },
      );
      const call = callOf('both');

      const first = await rejection(engine.operate(session, call));
      const again = await rejection(engine.operate(session, call));
      const observed = await engine.operate(session, callOf('observed'));

      // The commit landed: the record is there, so the record of the operation was settled into it.
      expect(noted.id).toBeTypeOf('string');
      expect(observed.result).toBe('noted');
      expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED', status: 500 });
      expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED', status: 500 });
      // What the record says is said the first time: it was made before the commit.
      expect(messageOf(first)).toBe(messageOf(again));
      expect(messageOf(first)).toContain("may have written the application's own tables");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'is answered as unsettled in the words of its resend where it committed the authority’s first',
    async () => {
      const { declared, setup } = await setupOf();
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            afterwards: async (): Promise<void> => {
              await declared.transaction(async () => {
                await declared.notes.insert({ body: 'noted' });
              });
              await setup.orm.insert(tasks).values({ id: 't2', title: 'Written' });
              await wait(TIME.pastMs);
            },
          },
        },
        { database: declared, timeoutMs: TIME.timeoutMs },
      );
      const call = callOf('afterwards');

      const first = await rejection(engine.operate(session, call));
      const again = await rejection(engine.operate(session, call));

      expect(first).toMatchObject({ code: 'OPERATION_UNSETTLED', status: 500 });
      expect(messageOf(first)).toBe(messageOf(again));
      expect(messageOf(first)).toContain('committed at revision');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'is answered as its fault where it committed the authority’s alone, and as unsettled on a resend',
    async () => {
      const { declared, setup } = await setupOf();
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            only: async (): Promise<void> => {
              await declared.transaction(async () => {
                await declared.notes.insert({ body: 'noted' });
              });
              await wait(TIME.pastMs);
            },
          },
        },
        { database: declared, timeoutMs: TIME.timeoutMs },
      );
      const call = callOf('only');

      const first = await rejection(engine.operate(session, call));
      const again = await rejection(engine.operate(session, call));

      expect(messageOf(first)).toContain('did not settle');
      expect(again).toMatchObject({ code: 'OPERATION_UNSETTLED', status: 500 });
    },
    TEST_TIMEOUT_MS,
  );
});

describe('an operation whose refusal was kept before a statement of it ran', () => {
  it(
    'lets that statement through no more, and answers the refusal to a resend',
    async () => {
      const { declared, setup } = await setupOf();
      const late: { error?: unknown; done?: Promise<void> } = {};
      const answered = Promise.withResolvers<undefined>();
      onTestFinished(() => {
        answered.resolve(undefined);
      });
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            hurried: (): Promise<void> => {
              // Not awaited: it begins after the operation has answered.
              late.done = later(
                answered.promise,
                async () => setup.orm.insert(tasks).values({ id: 't2', title: 'Late' }),
                late,
              );
              return Promise.reject(new Error('no room'));
            },
          },
        },
        { database: declared, timeoutMs: TIME.timeoutMs },
      );
      const call = callOf('hurried');

      const first = await rejection(engine.operate(session, call));
      answered.resolve(undefined);
      await late.done;
      const again = await rejection(engine.operate(session, call));

      expect(first).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
      expect(said(late.error)).toContain('sends no more statements');
      expect(again).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
      await expect(heldIds(setup.pg)).resolves.toStrictEqual(['t1']);
    },
    TEST_TIMEOUT_MS,
  );
});

/** An engine of `operations` whose authority is the file `filename`, following `setup`'s tables. */
function engineAt(
  setup: Awaited<ReturnType<typeof setupOf>>['setup'],
  filename: string,
  operations: Readonly<Record<string, unknown>>,
): Engine {
  return new Engine({
    buildId: BUILD,
    database: databaseFor(setup),
    externalPollMs: IDLE_POLL_MS,
    filename,
    operations: { [MODULE]: operations },
    programs: [
      {
        buildId: BUILD,
        component: 'components/answers',
        evaluate: (_props, $) => $.h('p', null, 'shown'),
        protocolVersion: PROTOCOL_VERSION,
        updaters: {},
        writable: [],
      },
    ],
    timeoutMs: TIME.timeoutMs,
  });
}

describe('an operation whose statement was refused and whose refusal the authority could not keep', () => {
  it(
    'leaves no record of a write, and is run again by a resend once the storage recovers',
    async () => {
      const { setup } = await setupOf();
      const dir = await mkdtemp(path.join(tmpdir(), 'reactive-state-answers-'));
      onTestFinished(async () => {
        await rm(dir, { force: true, recursive: true });
      });
      const filename = path.join(dir, 'authority.sqlite');
      const tally = { runs: 0 };
      const engine = engineAt(setup, filename, {
        duplicate: async (): Promise<void> => {
          tally.runs += 1;
          await setup.orm.insert(tasks).values({ id: 't1', title: 'Again' });
        },
      });
      onTestFinished(async () => {
        await engine.close();
      });
      const { sessionId } = await engine.login('alice');
      const file = new DatabaseSync(filename);
      onTestFinished(() => {
        file.close();
      });
      // Settling a record fails, as a storage that is full does; making and letting go of one do not.
      file.exec(
        "CREATE TRIGGER no_room BEFORE UPDATE ON operations BEGIN SELECT RAISE(ABORT, 'no room'); END",
      );
      const call = callOf('duplicate');

      const first = await rejection(engine.operate(sessionId, call));
      file.exec('DROP TRIGGER no_room');
      const again = await rejection(engine.operate(sessionId, call));

      expect(messageOf(first)).toContain('no room');
      expect(again).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
      expect(tally.runs).toBe(2);
    },
    TEST_TIMEOUT_MS,
  );
});
