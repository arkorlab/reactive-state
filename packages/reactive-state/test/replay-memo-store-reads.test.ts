import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ExternalStore } from '../src/authority/external.ts';
import { Engine, type Stats } from '../src/authority/index.ts';
import {
  type ComponentProgram,
  componentRef,
  fieldKey,
  type Json,
  PROTOCOL_VERSION,
  type RenderResult,
  type RenderScope,
} from '../src/program.ts';
import { forbidden } from '../src/server/index.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { localD1 } from '../src/sql/sqlite/local-d1.ts';
import { ownStore, readingThrough } from './support/follow-store.ts';
import { clientOf } from './support/frames.ts';
import { orm } from './support/todo-app/db.ts';
import { opened } from './support/todo-app/engine.ts';
import { BUILD, SET_TITLE } from './support/todo-app/programs.ts';
import { todoRow } from './support/todo-app/rows.ts';
import { memberships, todos } from './support/todo-app/schema.ts';

/**
 * A bound write's path, of components that read a store's table: the component whose state it
 * writes is evaluated again, with what it was handed where it stands, and the memo answers those
 * above it where what the stores' logs hold past the authority's committed reads, read in the
 * write's own turn once the path is walked, changed nothing they read (`ExternalTail.unread`). The
 * write still reaches each rendering that read its row, and that alone. A member removed behind the
 * authority's back is refused by a parent's check whenever the removal lands before the write's
 * turn — just before the write, or while the write waits for its turn after a read of the log — and
 * where the log cannot be read in the turn, the parent is evaluated again.
 */

/** The project page the fixture's route renders, its first to-do selected. */
const PAGE = { filter: 'all', projectId: 'p1', selectedId: 't1' } as const;
/** Long enough that only `poke()`, and a write's own reads, read the log in a test. */
const IDLE_POLL_MS = 60_000;

/** What `engine` counted of a span: evaluations, the application's reads, and by component. */
type Counted = Readonly<{
  appReads: number;
  evaluations: number;
  by: Readonly<Record<string, number>>;
}>;

/** What grew from `before` to `after`: each component's evaluations, of those that grew. */
function grown(before: Stats, after: Stats): Counted {
  const by: Record<string, number> = {};
  for (const [component, count] of Object.entries(after.evaluationsByComponent)) {
    const was = before.evaluationsByComponent[component] ?? 0;
    if (count > was) by[component] = count - was;
  }
  return {
    appReads: after.appReads - before.appReads,
    by,
    evaluations: after.evaluations - before.evaluations,
  };
}

/** What `engine` counts while `work` runs. */
async function counting(engine: Engine, work: () => Promise<unknown>): Promise<Counted> {
  const before = await engine.stats();
  await work();
  return grown(before, await engine.stats());
}

/** The binding of the title `component` renders, where the tree renders it once. */
function bindingOf(rendered: RenderResult, component: string): string {
  const state = clientOf(rendered.tree, component).part.states['title'];
  if (state === undefined || !('binding' in state)) throw new Error('No binding of the title.');
  return state.binding;
}

/** A write of the title, `value`, through `binding`, of the session's. */
async function written(engine: Engine, session: string, binding: string, value: string) {
  const operationId = crypto.randomUUID();
  return engine.update(session, { binding, operationId, updaterId: SET_TITLE, value });
}

/** The session of each user, signed in to `engine`. */
async function signedIn(engine: Engine): Promise<{ readonly alice: string; readonly bob: string }> {
  const [alice, bob] = await Promise.all(
    ['alice', 'bob'].map(async (user) => (await engine.login(user)).sessionId),
  );
  if (alice === undefined || bob === undefined) throw new Error('No session.');
  return { alice, bob };
}

/** The project page of the session's, as the project route renders it. */
async function page(engine: Engine, session: string): Promise<RenderResult> {
  return engine.render(session, { build: BUILD, component: 'components/project', props: PAGE });
}

/** The title the database holds of the first to-do. */
async function titleOfFirst(): Promise<string | undefined> {
  return (await orm.select().from(todos).where(eq(todos.id, 't1')))[0]?.title;
}

describe('a bound write’s path over the test application of Drizzle in D1', () => {
  it('evaluates the to-do editor alone, its parents answered by the memo once the log was read', async () => {
    const engine = await opened();
    const { alice } = await signedIn(engine);
    const binding = bindingOf(await page(engine, alice), 'components/todo-editor');

    const counted = await counting(engine, async () => written(engine, alice, binding, 'Renamed'));

    // Before, the two components above the editor were evaluated too: eleven reads in all.
    expect(counted).toStrictEqual({
      appReads: 3,
      by: { 'components/todo-editor': 1 },
      evaluations: 1,
    });
    await expect(titleOfFirst()).resolves.toBe('Renamed');
  });

  it('renders again what read the written row, once, and no keyed read of another row', async () => {
    const engine = await opened();
    const { alice, bob } = await signedIn(engine);
    const binding = bindingOf(await page(engine, alice), 'components/todo-editor');
    await page(engine, bob);

    await written(engine, alice, binding, 'Renamed');
    await engine.poke();
    const counted = await counting(engine, async () => page(engine, bob));

    // Of the rows, t1's alone is read again by bob's page, and once.
    expect(counted.by['components/todo-row']).toBe(1);
    expect(counted.by['components/todo-editor']).toBe(1);

    const title = fieldKey(todoRow('p1', 't1').title);

    expect((await page(engine, bob)).frame.fields[title]).toBe('Renamed');
    expect((await page(engine, alice)).frame.fields[title]).toBe('Renamed');
  });

  it('refuses a member removed behind the authority’s back', async () => {
    const engine = await opened();
    const { bob } = await signedIn(engine);
    const binding = bindingOf(await page(engine, bob), 'components/todo-editor');

    await orm
      .delete(memberships)
      .where(and(eq(memberships.projectId, 'p1'), eq(memberships.userId, 'bob')));

    await expect(written(engine, bob, binding, 'Not mine')).rejects.toMatchObject({
      status: 403,
    });
    await expect(titleOfFirst()).resolves.toBe('一覧を作る');
  });
});

/** A project's members and its tasks, in D1, of whose log the authority is told. */
const members = sqliteTable('members', { id: text().primaryKey(), projectId: text().notNull() });
const tasks = sqliteTable('tasks', { id: text().primaryKey(), title: text().notNull() });
const schema = { members, tasks };
const STATEMENTS = [
  'CREATE TABLE members (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL)',
  'CREATE TABLE tasks (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)',
  "INSERT INTO members VALUES ('alice', 'p1')",
  "INSERT INTO tasks VALUES ('t1', 'Write docs')",
];
const PARENT = 'components/parent';
const EDITOR = 'components/editor';
/** A root whose render waits for the test (`hold`), and holds the authority's queue meanwhile. */
const HELD = 'components/held';

/** How many members one statement adds, as SQLite takes a statement's rows at most. */
const MEMBERS_AT_ONCE = 325;

/** A statement adding `count` members of another project, numbered from `from`. */
function membersFrom(from: number, count = MEMBERS_AT_ONCE): string {
  const rows = Array.from({ length: count }, (_, at) => `('m${String(from + at)}', 'p2')`);
  return `INSERT INTO members VALUES ${rows.join(', ')}`;
}

/** A program of the test build, writing the title where `writes` says so. */
function programOf(
  component: string,
  evaluate: ComponentProgram['evaluate'],
  writes = false,
): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    updaters: writes ? { [SET_TITLE]: { keys: ['title'], kind: 'set' } } : {},
    writable: writes ? ['title'] : [],
  };
}

/**
 * An engine of a parent that refuses anyone but a member, and renders the editor of a task's title
 * while the task is there; the editor checks nothing, and takes the task to be there. Over a D1 of
 * memory alone, its log read through a store whose reads fail once the test says so (`fail`), or
 * answer that many milliseconds late (`slow`). Alice's page rendered, what writes her title, and
 * what holds the authority's queue until it is let go of (`hold`).
 */
async function guardedByParent({ timeoutMs }: { readonly timeoutMs?: number } = {}) {
  const follow = followDrizzle(schema, { store: 'app' });
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  const statements = [...STATEMENTS, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  const app = drizzle(follow.client(binding) as never, { schema });
  const db = followedDb(follow);
  const reading = { failing: false, lateMs: 0, pending: 0 };
  const store = (): ExternalStore => {
    const own = ownStore(follow);
    return {
      changes: async (since, limit) => {
        if (reading.failing) throw new Error('The log is out of reach.');
        reading.pending += 1;
        try {
          await new Promise((resolve) => {
            setTimeout(resolve, reading.lateMs);
          });
          return await own.changes(since, limit);
        } finally {
          reading.pending -= 1;
        }
      },
    };
  };
  const parent = programOf(PARENT, async (_props: Readonly<Record<string, Json>>, $) => {
    const member = await app.select().from(members).where(eq(members.id, 'alice'));
    if (member.length === 0) forbidden();
    const task = await app.select().from(tasks).where(eq(tasks.id, 't1'));
    return $.h('main', null, task.length === 0 ? 'Gone' : $.h(componentRef(EDITOR), {}));
  });
  const editor = programOf(
    EDITOR,
    async (_props: Readonly<Record<string, Json>>, $: RenderScope) => {
      const [task] = await app.select().from(tasks).where(eq(tasks.id, 't1'));
      if (task === undefined) throw new Error('The editor takes its task to be there.');
      return $.client({
        props: {},
        slots: {},
        states: { title: db.tasks.where(eq(tasks.id, task.id)).title },
      });
    },
    true,
  );
  const gate = Promise.withResolvers<undefined>();
  const held = programOf(HELD, async (_props: Readonly<Record<string, Json>>, $) => {
    await gate.promise;
    return $.h('p', null, 'Held');
  });
  const onError = vi.fn();
  const engine = new Engine({
    buildId: BUILD,
    database: readingThrough(db, { app: store }),
    externalPollMs: IDLE_POLL_MS,
    onError,
    programs: [parent, editor, held],
    ...(timeoutMs !== undefined && { timeoutMs }),
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  const { sessionId } = await engine.login('alice');
  const rendered = await engine.render(sessionId, { build: BUILD, component: PARENT, props: {} });
  const title = bindingOf(rendered, EDITOR);
  return {
    app,
    engine,
    fail: () => {
      reading.failing = true;
    },
    /** Holds the queue with a render of `HELD`; what it answers lets go of it. */
    hold: () => {
      const rendering = engine.render(sessionId, { build: BUILD, component: HELD, props: {} });
      return async () => {
        gate.resolve(undefined);
        await rendering;
      };
    },
    onError,
    /** How many reads of the log are under way. */
    pending: () => reading.pending,
    /** Runs `sql`, each statement, on the database, as the application's own SQL would. */
    run: async (sql: readonly string[]) => {
      await binding.batch(sql.map((statement) => binding.prepare(statement)));
    },
    /** Has each read of the log answer `ms` late from now on. */
    slow: (ms: number) => {
      reading.lateMs = ms;
    },
    write: async (value: string) => written(engine, sessionId, title, value),
  };
}

describe('a bound write below a parent that alone checks the member', () => {
  it('takes the parent from the memo, the logs read in the write’s turn telling of no change', async () => {
    const { app, engine, write } = await guardedByParent();

    const counted = await counting(engine, async () => write('Rewritten'));

    expect(counted.by).toStrictEqual({ [EDITOR]: 1 });
    await expect(app.select().from(tasks)).resolves.toStrictEqual([
      { id: 't1', title: 'Rewritten' },
    ]);
  });

  it('takes the parent from the memo where the log holds a turn of full pages, the last ending at its head', async () => {
    const { app, engine, run, write } = await guardedByParent();
    // Two thousand entries past what the authority committed: ten full pages, the most a read reads.
    await run(Array.from({ length: 8 }, (_, at) => membersFrom(at * 250, 250)));

    const counted = await counting(engine, async () => write('Rewritten'));

    expect(counted.by).toStrictEqual({ [EDITOR]: 1 });
    await expect(app.select().from(tasks)).resolves.toStrictEqual([
      { id: 't1', title: 'Rewritten' },
    ]);
  });

  it('refuses a member removed just before the write, no read of the log between', async () => {
    const { app, engine, write } = await guardedByParent();
    await app.delete(members).where(eq(members.id, 'alice'));

    const counted = await counting(engine, async () =>
      expect(write('Not mine')).rejects.toMatchObject({ status: 403 }),
    );

    expect(counted.by[PARENT]).toBe(1);
    await expect(app.select().from(tasks)).resolves.toStrictEqual([
      { id: 't1', title: 'Write docs' },
    ]);
  });

  it('refuses a member removed while the write waits for its turn, after a read of the log', async () => {
    const { app, engine, hold, write } = await guardedByParent();
    const release = hold();
    const writing = write('Not mine');
    // A read of the logs that began after the write arrived, and told of nothing.
    await engine.poke();
    await app.delete(members).where(eq(members.id, 'alice'));

    await release();

    await expect(writing).rejects.toMatchObject({ status: 403 });
    await expect(app.select().from(tasks)).resolves.toStrictEqual([
      { id: 't1', title: 'Write docs' },
    ]);
  });

  it('answers `changed` of a task deleted behind the authority’s back, as the parent renders its editor no more', async () => {
    const { app, onError, write } = await guardedByParent();
    await app.delete(tasks).where(eq(tasks.id, 't1'));

    await expect(write('Gone')).rejects.toMatchObject({ code: 'TARGET_CHANGED', status: 409 });
    expect(onError).not.toHaveBeenCalled();
  });

  it('holds the queue no longer than the write’s time, where the log answers slowly', async () => {
    const { app, engine, pending, run, slow, write } = await guardedByParent({ timeoutMs: 300 });
    // Six hundred and fifty entries past what the authority committed: four pages of the log.
    await run([membersFrom(0), membersFrom(MEMBERS_AT_ONCE)]);
    slow(250);
    const writing = write('Late');
    // The write's turn is reading the log by now.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    const asked = performance.now();

    await engine.stats();

    // Each page is a quarter of a second late: four of them would hold the queue for a second.
    expect(performance.now() - asked).toBeLessThan(600);

    // The read given up on, the path is evaluated as it was before the memo answered it.
    await expect(writing).resolves.toMatchObject({ deduplicated: false });
    await expect(app.select().from(tasks)).resolves.toStrictEqual([{ id: 't1', title: 'Late' }]);

    await vi.waitFor(
      () => {
        expect(pending()).toBe(0);
      },
      { timeout: 5000 },
    );
  });

  it('evaluates the parent again where the log could not be read in the write’s turn, and refuses', async () => {
    const { app, engine, fail, onError, write } = await guardedByParent();
    await app.delete(members).where(eq(members.id, 'alice'));
    fail();

    const counted = await counting(engine, async () =>
      expect(write('Not mine')).rejects.toMatchObject({ status: 403 }),
    );

    expect(counted.by[PARENT]).toBe(1);

    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith(expect.any(Error), { kind: 'log' });
    });

    await expect(app.select().from(tasks)).resolves.toStrictEqual([
      { id: 't1', title: 'Write docs' },
    ]);
  });
});
