import { setTimeout as sleep } from 'node:timers/promises';

import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { Database } from '../src/authority/database.ts';
import { Engine } from '../src/authority/index.ts';
import type { ComponentProgram, Json, OperationModule } from '../src/program.ts';
import { requireUser } from '../src/server/index.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { deferred } from './support/frames.ts';
import { ownD1 } from './support/own-d1.ts';
import { BUILD, IDLE_POLL_MS, program } from './support/todo-app/build.ts';
import { orm } from './support/todo-app/db.ts';
import { opened } from './support/todo-app/engine.ts';
import { application } from './support/todo-app/programs.ts';
import { projects, todos } from './support/todo-app/schema.ts';

/**
 * What the application's code meets of the evaluation it runs in, of the test application of
 * Drizzle in D1, whose read is a statement of its Drizzle: a read a callback makes after its
 * evaluation settled, two engines' components each reading its own database, a call past its time,
 * a read the application caught, and an operation that faulted, its fault caught by its code or
 * not — of the evaluation and the operation, which outlive the tables the authority kept.
 */

/** The root of the component `component`, of no props. */
function rootOf(component: string) {
  return { build: BUILD, component, props: {} };
}

/** The title of the seed's first to-do, `t1`, by a statement of the application's Drizzle. */
function firstTitle() {
  return orm.select({ title: todos.title }).from(todos).where(eq(todos.id, 't1'));
}

/**
 * An engine of a database of its own, of one project, `p1`, which Alice owns, titled `title`, and
 * of the program `waiting` makes of a read of that title.
 */
async function ownEngine(
  title: string,
  waiting: (read: () => Promise<string | undefined>) => ComponentProgram,
): Promise<Engine> {
  const follow = followDrizzle({ projects }, { store: title });
  const binding = await ownD1(
    follow,
    [projects],
    [`INSERT INTO projects (id, owner_id, title) VALUES ('p1', 'alice', '${title}')`],
  );
  const own = drizzle(follow.client(binding) as never, { schema: { projects } });
  const read = async (): Promise<string | undefined> => {
    const [project] = await own
      .select({ title: projects.title })
      .from(projects)
      .where(eq(projects.id, 'p1'));
    return project?.title;
  };
  const engine = new Engine({
    buildId: BUILD,
    database: followedDb(follow),
    externalPollMs: IDLE_POLL_MS,
    programs: [waiting(read)],
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  return engine;
}

describe('what an application reads inside the authority', () => {
  it('refuses a read a callback makes after the evaluation that started it settled', async () => {
    const late = deferred<Promise<readonly PromiseSettledResult<unknown>[]>>();
    const leaving = program('test/leaving', async (_, $) => {
      await requireUser();
      // A timer the component leaves behind runs in its evaluation's context, after it is over.
      setTimeout(() => {
        late.resolve(Promise.allSettled([firstTitle(), requireUser()]));
      }, 10);
      return $.h('p', null, 'left');
    });
    const engine = await opened({ programs: [...application.programs, leaving] });
    const { sessionId } = await engine.login('alice');

    await engine.render(sessionId, rootOf('test/leaving'));
    const [read, user] = await late.promise;

    // Drizzle's error of the failed query, of the authority's refusal.
    expect(read).toMatchObject({
      reason: {
        cause: { message: expect.stringContaining('A query was read after the evaluation') },
      },
      status: 'rejected',
    });
    expect(user).toMatchObject({ status: 'rejected' });
  });

  it('answers the reads of two engines’ components, each waiting on a timer, from their own databases', async () => {
    const seen: string[] = [];
    const waiting = (waitMs: number) => {
      return (read: () => Promise<string | undefined>) => {
        return program('test/waiting', async (_, $) => {
          await sleep(waitMs);
          const user = await requireUser();
          const title = (await read()) ?? 'none';
          seen.push(`${user.id}: ${title}`);
          return $.h('p', null, title);
        });
      };
    };
    const first = await ownEngine('first', waiting(30));
    const second = await ownEngine('second', waiting(5));
    const alice = await first.login('alice');
    const bob = await second.login('bob');

    await Promise.all([
      first.render(alice.sessionId, rootOf('test/waiting')),
      second.render(bob.sessionId, rootOf('test/waiting')),
    ]);

    expect(seen).toStrictEqual(['bob: second', 'alice: first']);
  });

  it('answers a component that does not settle in time as a fault, refuses what it reads then, and serves the next request', async () => {
    const late = deferred<PromiseSettledResult<unknown>>();
    const hanging = program('test/hanging', async () => {
      await sleep(80);
      late.resolve((await Promise.allSettled([firstTitle()]))[0]);
      return null;
    });
    const engine = await opened({ programs: [hanging], timeoutMs: 20 });
    const { sessionId } = await engine.login('alice');

    await expect(engine.render(sessionId, rootOf('test/hanging'))).rejects.toThrow(
      'did not settle within 20 ms',
    );
    await expect(engine.login('bob')).resolves.toMatchObject({ userId: 'bob' });
    await expect(late.promise).resolves.toMatchObject({ status: 'rejected' });
  });

  it('answers as a fault a read the application caught, whatever it did after, and keeps nothing of it', async () => {
    let faulty = true;
    const catching = program('test/catching', async (_, $) => {
      let said = 'read';
      try {
        // A statement the follow refuses in a render: its fault, not the database's answer.
        await (faulty ? orm.run(sql`PRAGMA table_info(todos)`) : firstTitle());
      } catch {
        // The application swallows what it was answered.
        said = 'caught';
      }
      return $.h('p', null, said);
    });
    const engine = await opened({ programs: [catching] });
    const { sessionId } = await engine.login('alice');
    const root = rootOf('test/catching');

    await expect(engine.render(sessionId, root)).rejects.toThrow(
      'A component runs no PRAGMA as it renders',
    );

    faulty = false;

    // What the component rendered once it caught the fault is no rendering the memo may keep.
    await expect(engine.render(sessionId, root)).resolves.toMatchObject({
      tree: { children: [{ children: ['read'] }] },
    });
  });
});

describe('the database a server operation reads and writes', () => {
  it('keeps nothing of an operation that faulted, which may be sent again', async () => {
    // The first run waits, past its time, for the test to let it go; the second answers at once.
    const gate = deferred<undefined>();
    const firstEnded = deferred<undefined>();
    let runs = 0;
    const waits: OperationModule = {
      wait: async (): Promise<Json> => {
        runs += 1;
        if (runs === 1) {
          await gate.promise;
          firstEnded.resolve(undefined);
        }
        return 'done';
      },
    };
    const engine = await opened({ operations: { 'test/db': waits }, timeoutMs: 20 });
    const { sessionId } = await engine.login('alice');
    const call = {
      args: [],
      build: BUILD,
      module: 'test/db',
      name: 'wait',
      operationId: 'op-wait',
    };

    // Past its time: the call's fault, not the operation's refusal.
    await expect(engine.operate(sessionId, call)).rejects.toThrow('did not settle within 20 ms');

    // The id stays held while the first run's code, which went on past its time, ends: a resend
    // before it is told to try again shortly (`TOO_MANY_OPERATIONS`), and runs once it has.
    await expect(engine.operate(sessionId, call)).rejects.toMatchObject({
      code: 'TOO_MANY_OPERATIONS',
      status: 429,
    });

    gate.resolve(undefined);
    await firstEnded.promise;

    expect((await engine.stats()).operations).toBe(0);

    // The id is let go of as the code's promise settles, a turn after it ended.
    const resent = await vi.waitFor(async () => engine.operate(sessionId, call));

    expect(resent).toMatchObject({ deduplicated: false, result: 'done' });
    expect(runs).toBe(2);
  });

  it('answers as a fault, and keeps not, a storage that failed the record its first write makes, though its code caught it', async () => {
    let runs = 0;
    const catching: OperationModule = {
      retitle: async (): Promise<Json> => {
        runs += 1;
        try {
          await orm.update(todos).set({ title: '書いた' }).where(eq(todos.id, 't1'));
        } catch {
          // Caught: the failure of the operation's record is the call's fault all the same.
        }
        return 'retitled';
      },
    };
    const engine = await opened({ operations: { 'test/catching': catching } });
    const { sessionId } = await engine.login('alice');
    const call = {
      args: [],
      build: BUILD,
      module: 'test/catching',
      name: 'retitle',
      operationId: 'op-catching',
    };
    const [seeded] = await firstTitle();
    // The record made before the operation's first write fails, once.
    const full = new Error('SQLITE_FULL');
    const insert = vi.spyOn(Database.prototype, 'insertOperation').mockImplementationOnce(() => {
      throw full;
    });
    onTestFinished(() => {
      insert.mockRestore();
    });

    await expect(engine.operate(sessionId, call)).rejects.toBe(full);

    // Nothing kept, and nothing written: the statement went not without the record.
    expect((await engine.stats()).operations).toBe(0);
    await expect(firstTitle()).resolves.toStrictEqual([seeded]);
    await expect(engine.operate(sessionId, call)).resolves.toMatchObject({
      deduplicated: false,
      result: 'retitled',
    });
    expect(runs).toBe(2);
  });
});
