import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { and, eq, exists, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import { hostOf } from '../src/authority/database-host.ts';
import { startAuthority } from '../src/authority/index.ts';
import { Engine } from '../src/authority/node-engine.ts';
import { forbidden } from '../src/server/index.ts';
import { reactiveDb } from '../src/sql/db.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { localD1 } from '../src/sql/sqlite/local-d1.ts';
import { changesOf } from './support/own-changes-cases.ts';

/**
 * A server operation's batch of a read beside a write, of tables in a file in D1's shape that log
 * their changes — through `reactiveDb`, whose `orm` counts each statement's own changes
 * (`ownChanges`), and through a follow given the binding itself: a batch whose every statement D1
 * answered as of no row written leaves the operation's own refusal as it is, and any other batch
 * leaves it a failure.
 */

const members = sqliteTable('members', { userId: text('user_id').primaryKey() });
const tasks = sqliteTable('tasks', { id: text().primaryKey(), title: text().notNull() });
const schema = { members, tasks };
const DDL = [
  'CREATE TABLE members (user_id text PRIMARY KEY)',
  'CREATE TABLE tasks (id text PRIMARY KEY, title text NOT NULL)',
];
/** The tables, an index of one, and a view of no row whose read runs `pragma_optimize`. */
const PRAGMA_VIEW = [
  ...DDL,
  'CREATE INDEX tasks_title ON tasks (title)',
  "CREATE VIEW opt AS SELECT 'x' AS id FROM pragma_optimize(65538)",
];
const BUILD = 'b_d1_batch_reads';
const MODULE = 'actions/tasks';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** How long an operation sleeps past its time in a test of its time, and its time. */
const SLOW = { pastMs: 600, timeoutMs: 200 } as const;
const FORBIDDEN = { code: 'FORBIDDEN', status: 403 };
const FAILED = { code: 'OPERATION_FAILED', status: 500 };

/** What a process has of where the file is: none, unless a test says. */
const environment = { file: process.env['D1_FILE'] };

/** A database of `schema` in a file of the test's own, its host closed as the test ends. */
async function opened() {
  const directory = mkdtempSync(path.join(tmpdir(), 'reactive-d1-batch-'));
  onTestFinished(() => {
    rmSync(directory, { force: true, recursive: true });
  });
  process.env['D1_FILE'] = path.join(directory, 'd1.sqlite');
  const opening = await reactiveDb(schema);
  onTestFinished(async () => {
    await hostOf(opening.db)?.close();
  });
  return opening;
}

/** The application's Drizzle over the file, as an operation's code writes through it. */
type Orm = Awaited<ReturnType<typeof opened>>['orm'];

/** Waits `ms` on a timer. */
async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The member `user`'s row, as a permission's check reads it. */
function memberOf(orm: Orm, user: string) {
  return orm.select({ userId: members.userId }).from(members).where(eq(members.userId, user));
}

/** The task `id` retitled, where `user` is a member: the write the permission conditions. */
function retitled(orm: Orm, user: string, id: string) {
  const mayEdit = exists(memberOf(orm, user));
  return orm
    .update(tasks)
    .set({ title: 'two' })
    .where(and(eq(tasks.id, id), mayEdit));
}

/**
 * Retitles the task `id` for `user`, as an operation of an application does in one round trip: the
 * read of the membership beside the write it conditions, then refused of one that is no member.
 */
async function retitle(orm: Orm, user: string, id: string): Promise<string> {
  const [found, updated] = await orm.batch([memberOf(orm, user), retitled(orm, user, id)]);
  if (found.length === 0) forbidden();
  const [changes] = changesOf([updated]);
  return changes === 1 ? 'written' : 'absent';
}

/**
 * Retitles the task `a` whoever asks, beside the read of a membership there is none of, and then
 * refuses: a refusal after a batch that wrote a row.
 */
async function retitleThenRefuse(orm: Orm): Promise<void> {
  const [found] = await orm.batch([
    memberOf(orm, 'mallory'),
    orm.update(tasks).set({ title: 'two' }).where(eq(tasks.id, 'a')),
  ]);
  if (found.length === 0) forbidden();
}

/** What an operation's file is made of in place of `DDL`, and how long a call may run. */
interface Setting {
  readonly ddl?: readonly string[];
  readonly timeoutMs?: number;
}

/**
 * The authority of `operations` over a file of the member `alice` and the task `a`: what sends the
 * one named, under the operation id given or a new one, and answers its receipt, or what it was
 * rejected with.
 */
async function operating(
  operations: Readonly<Record<string, (orm: Orm) => Promise<unknown>>>,
  setting: Setting = {},
) {
  const { db, orm } = await opened();
  const statements = setting.ddl ?? DDL;
  for (const statement of statements) await orm.run(sql.raw(statement));
  await orm.insert(members).values({ userId: 'alice' });
  await orm.insert(tasks).values({ id: 'a', title: 'one' });
  const authority = await startAuthority({
    buildId: BUILD,
    database: db,
    operations: {
      [MODULE]: Object.fromEntries(
        Object.entries(operations).map(([name, run]) => [name, async () => run(orm)]),
      ),
    },
    programs: [],
    ...(setting.timeoutMs !== undefined && { timeoutMs: setting.timeoutMs }),
  });
  onTestFinished(() => authority.close());
  const { sessionId } = await authority.engine.login('alice');
  const operate = async (name: string, id = crypto.randomUUID()): Promise<unknown> => {
    try {
      return await authority.engine.operate(sessionId, {
        args: [],
        build: BUILD,
        module: MODULE,
        name,
        operationId: id,
      });
    } catch (error) {
      return error;
    }
  };
  /** The title the task `a` holds. */
  const title = async (): Promise<unknown> => {
    const [row] = await orm.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, 'a'));
    return row?.title;
  };
  return { operate, orm, title };
}

/**
 * What sends the operation `write`, of an engine over a database of memory alone whose follow is
 * given the binding itself, as a host that opens its own connection gives it: the batch reaches D1
 * as the operation wrote it, of no statement between its own.
 */
async function followed(write: (orm: Orm) => Promise<unknown>) {
  const follow = followDrizzle(schema);
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  const statements = [
    ...DDL,
    ...follow.captureSql(),
    "INSERT INTO members VALUES ('alice')",
    "INSERT INTO tasks VALUES ('a', 'one')",
  ];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  const orm: Orm = drizzle(follow.client(binding) as never, { schema });
  const engine = new Engine({
    buildId: BUILD,
    database: followedDb(follow),
    externalPollMs: IDLE_POLL_MS,
    operations: { [MODULE]: { write: async () => write(orm) } },
    programs: [],
  });
  onTestFinished(async () => {
    await engine.close();
  });
  const { sessionId } = await engine.login('alice');
  return async (): Promise<unknown> => {
    try {
      return await engine.operate(sessionId, {
        args: [],
        build: BUILD,
        module: MODULE,
        name: 'write',
        operationId: crypto.randomUUID(),
      });
    } catch (error) {
      return error;
    }
  };
}

describe('a server operation’s batch of a read beside a write, through the file', () => {
  beforeEach(() => {
    delete process.env['DATABASE_URL'];
  });

  afterEach(() => {
    if (environment.file === undefined) delete process.env['D1_FILE'];
    else process.env['D1_FILE'] = environment.file;
  });

  it('answers its own refusal after a batch whose write wrote no row', async () => {
    const { operate, orm, title } = await operating({
      refused: async (through) => retitle(through, 'mallory', 'a'),
    });

    const answer = await operate('refused');
    const [triggers] = await orm.all<{ n: number }>(
      sql`SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'tasks'`,
    );

    expect(answer).toMatchObject(FORBIDDEN);
    // The tables log their changes: the authority made the log's triggers as it started.
    expect(triggers?.n).toBeGreaterThan(0);
    await expect(title()).resolves.toBe('one');
  });

  it('answers its own refusal after such a batch whose read comes last', async () => {
    const { operate } = await operating({
      refused: async (orm) => {
        const [, found] = await orm.batch([
          retitled(orm, 'mallory', 'a'),
          memberOf(orm, 'mallory'),
        ]);
        if (found.length === 0) forbidden();
      },
    });

    await expect(operate('refused')).resolves.toMatchObject(FORBIDDEN);
  });

  it('answers its own refusal after such a batch, though a call before it wrote a row', async () => {
    const { operate, orm } = await operating({
      refused: async (through) => retitle(through, 'mallory', 'a'),
      wrote: async (through) => retitle(through, 'alice', 'a'),
    });

    const wrote = await operate('wrote');
    // The connection's last write is of a row, which SQLite's own `changes()` still says.
    await orm.update(tasks).set({ title: 'three' }).where(eq(tasks.id, 'a'));
    const refused = await operate('refused');

    expect(wrote).toMatchObject({ result: 'written' });
    expect(refused).toMatchObject(FORBIDDEN);
  });

  it('answers what a batch answered of a read’s rows and a write’s own count', async () => {
    const { operate, title } = await operating({
      absent: async (orm) => retitle(orm, 'alice', 'absent'),
      wrote: async (orm) => retitle(orm, 'alice', 'a'),
    });

    await expect(operate('absent')).resolves.toMatchObject({ result: 'absent' });
    await expect(operate('wrote')).resolves.toMatchObject({ result: 'written' });
    await expect(title()).resolves.toBe('two');
  });

  it('runs the batch once of an operation sent twice, and answers its refusal again', async () => {
    let runs = 0;
    const { operate } = await operating({
      refused: async (orm) => {
        runs += 1;
        return retitle(orm, 'mallory', 'a');
      },
    });
    const id = crypto.randomUUID();

    const first = await operate('refused', id);
    const again = await operate('refused', id);

    expect(first).toMatchObject(FORBIDDEN);
    expect(again).toMatchObject(FORBIDDEN);
    expect(runs).toBe(1);
  });

  it('runs again an operation that ran past its time after a batch whose write wrote no row', async () => {
    let runs = 0;
    const { operate } = await operating(
      {
        slow: async (orm) => {
          runs += 1;
          await orm.batch([memberOf(orm, 'mallory'), retitled(orm, 'mallory', 'a')]);
          // Past its time the first time alone.
          if (runs === 1) await wait(SLOW.pastMs);
          return 'done';
        },
      },
      { timeoutMs: SLOW.timeoutMs },
    );
    const id = crypto.randomUUID();

    const first = await operate('slow', id);
    // The id stays held until the code that went on past its time has ended.
    await wait(SLOW.pastMs);
    const again = await operate('slow', id);

    expect((first as Error).message).toContain('did not settle within');
    expect(again).toMatchObject({ deduplicated: false, result: 'done' });
    expect(runs).toBe(2);
  });

  it('answers a failure after a batch whose write wrote a row', async () => {
    const { operate, title } = await operating({ wrote: retitleThenRefuse });

    const answer = await operate('wrote');

    expect(answer).toMatchObject(FAILED);
    expect((answer as Error).message).toContain('may have written');
    await expect(title()).resolves.toBe('two');
  });

  it('answers a failure after a batch whose read follows a write that wrote a row', async () => {
    const { operate } = await operating({
      wrote: async (orm) => {
        const [, found] = await orm.batch([
          orm.update(tasks).set({ title: 'two' }).where(eq(tasks.id, 'a')),
          memberOf(orm, 'mallory'),
        ]);
        if (found.length === 0) forbidden();
      },
    });

    await expect(operate('wrote')).resolves.toMatchObject(FAILED);
  });

  it('answers a failure of a resend after a batch that wrote a row, and runs it once', async () => {
    let runs = 0;
    const { operate } = await operating({
      wrote: async (orm) => {
        runs += 1;
        await retitleThenRefuse(orm);
      },
    });
    const id = crypto.randomUUID();

    const first = await operate('wrote', id);
    const again = await operate('wrote', id);

    expect(first).toMatchObject(FAILED);
    expect(again).toMatchObject(FAILED);
    expect(runs).toBe(1);
  });

  it.each([
    ['a `PRAGMA`', 'PRAGMA foreign_keys'],
    ['a read that names a pragma function', "SELECT name FROM pragma_table_info('tasks')"],
    ['a text of two reads', 'SELECT 1; SELECT 2'],
    ['a read behind a comment', '/* the members */ SELECT user_id FROM members'],
  ])('answers a failure after a batch that holds %s beside them', async (_what, statement) => {
    const { operate, title } = await operating({
      refused: async (orm) => {
        const [found] = await orm.batch([
          memberOf(orm, 'mallory'),
          retitled(orm, 'mallory', 'a'),
          orm.all(sql.raw(statement)),
        ]);
        if (found.length === 0) forbidden();
      },
    });

    await expect(operate('refused')).resolves.toMatchObject(FAILED);
    await expect(title()).resolves.toBe('one');
  });

  it('answers a failure after such a batch of a database whose view names a pragma function', async () => {
    const { operate } = await operating(
      { refused: async (orm) => retitle(orm, 'mallory', 'a') },
      { ddl: PRAGMA_VIEW },
    );

    await expect(operate('refused')).resolves.toMatchObject(FAILED);
  });

  it('answers the refusal of an operation whose batch D1 refused whole', async () => {
    const { operate } = await operating({
      taken: async (orm) => {
        await orm.batch([
          memberOf(orm, 'alice'),
          orm.insert(tasks).values({ id: 'a', title: 'again' }),
        ]);
      },
    });

    await expect(operate('taken')).resolves.toMatchObject({
      code: 'OPERATION_REJECTED',
      status: 422,
    });
  });
});

describe('a server operation’s batch of a read beside a write, through a follow of the binding itself', () => {
  it('answers its own refusal after a batch whose write wrote no row', async () => {
    const operate = await followed(async (orm) => retitle(orm, 'mallory', 'a'));

    await expect(operate()).resolves.toMatchObject(FORBIDDEN);
  });

  it('answers a failure after a batch whose write wrote a row', async () => {
    const operate = await followed(retitleThenRefuse);

    await expect(operate()).resolves.toMatchObject(FAILED);
  });
});
