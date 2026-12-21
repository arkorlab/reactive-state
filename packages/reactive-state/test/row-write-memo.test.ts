import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import type { Engine } from '../src/authority/node-engine.ts';
import { type ComponentProgram, componentRef, type RenderScope } from '../src/program.ts';
import { forbidden } from '../src/server/index.ts';
import { followedDb } from '../src/sql/index.ts';
import { followInternals, logStore, readingThrough } from './support/follow-store.ts';
import { clientOf } from './support/frames.ts';
import { BUILD, program } from './support/todo-app/build.ts';
import { follow, orm } from './support/todo-app/db.ts';
import { opened } from './support/todo-app/engine.ts';
import { todoRow } from './support/todo-app/rows.ts';
import { memberships, todos } from './support/todo-app/schema.ts';

/**
 * A write to a state bound to a row of the application's tables in D1, by a component that reads a
 * store's table for its permission, or below one: the write's replay evaluates its own component
 * again, and refuses what it refuses now (403), though the store's log told of no change. The
 * components above it are taken from the memo where the logs read in the write's own turn tell of
 * no change in what they read (`replay-memo-store-reads.test.ts`, which holds a parent's refusal of
 * a member removed before the write, the log telling of it): a parent that reads nothing of its own
 * is no more evaluated again for the write.
 */

const EDITOR = 'components/row-editor';
const PARENT = 'components/row-parent';
const SET_TITLE = 'u_row_title';
/** What the seed holds of the to-do `t1`, which the editor's state binds the title of. */
const SEEDED_TITLE = '一覧を作る';

/** Whether Bob is a member of `p1`, by his membership's record. */
async function hasRecord(): Promise<boolean> {
  return (await orm.select().from(memberships).where(eq(memberships.id, 'p1-bob'))).length > 0;
}

/** Whether Bob is a member of `p1`, by a query of the project's members. */
async function isListed(): Promise<boolean> {
  const members = await orm
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.projectId, 'p1'), eq(memberships.userId, 'bob')));
  return members.length > 0;
}

/** Ends Bob's membership of `p1`, of which the store's log tells nothing. */
async function revoked(): Promise<void> {
  await orm.delete(memberships).where(eq(memberships.id, 'p1-bob'));
}

/** What the to-do `t1` holds of its title, as the database has it. */
async function titleOfT1(): Promise<string | undefined> {
  const [todo] = await orm.select({ title: todos.title }).from(todos).where(eq(todos.id, 't1'));
  return todo?.title;
}

/** The editor's part: its state bound to the title of the to-do `t1` of `p1`. */
function editorPart($: RenderScope) {
  return $.client({ props: {}, slots: {}, states: { title: todoRow('p1', 't1').title } });
}

/** The editor, which refuses where `isMember` is given and answers `false`. */
function editorOf(isMember?: () => Promise<boolean>): ComponentProgram {
  return program(
    EDITOR,
    async (_props, $) => {
      if (isMember !== undefined && !(await isMember())) forbidden();
      return editorPart($);
    },
    {
      updaters: Object.freeze({ [SET_TITLE]: { keys: ['title'], kind: 'set' } }),
      writable: ['title'],
    },
  );
}

/** A parent of the editor, which reads nothing of its own. */
function parentOf(): ComponentProgram {
  return program(PARENT, (_props, $) => $.h('main', null, $.h(componentRef(EDITOR), {})));
}

/** A stand-in for the application's store, of no change its log tells of. */
function silentStore() {
  return logStore(() => Promise.resolve({ changes: [], epoch: 'one', floor: 0, head: 0 }));
}

/**
 * An engine of `programs` over the test application's database made anew, which reads its log
 * through a store that tells of no change, rendering `root` for Bob; and what writes the title
 * through the editor's state.
 */
async function editing(programs: readonly ComponentProgram[], root: string) {
  const database = readingThrough(followedDb(follow), {
    [followInternals(follow).storeName]: silentStore,
  });
  const engine: Engine = await opened({ database, programs });
  const { sessionId } = await engine.login('bob');
  const page = { build: BUILD, component: root, props: {} };
  const { title } = clientOf((await engine.render(sessionId, page)).tree, EDITOR).part.states;
  const binding = title !== undefined && 'binding' in title ? title.binding : undefined;
  return {
    engine,
    write: async (value: string) => {
      const operationId = crypto.randomUUID();
      return engine.update(sessionId, { binding, operationId, updaterId: SET_TITLE, value });
    },
  };
}

/** How many times the engine evaluated the parent, as its stats count. */
async function parentEvaluations(engine: Engine): Promise<number> {
  return (await engine.stats()).evaluationsByComponent[PARENT] ?? 0;
}

describe('a write to a state bound to a row', () => {
  it.each([
    ['a record', hasRecord],
    ['a query', isListed],
  ])(
    'refuses what its component refuses now, of %s of a store no log told of',
    async (_, isMember) => {
      const { write } = await editing([editorOf(isMember)], EDITOR);

      await revoked();

      await expect(write('Not mine')).rejects.toMatchObject({ status: 403 });
      await expect(titleOfT1()).resolves.toBe(SEEDED_TITLE);
    },
  );

  it('refuses what a component below the root refuses now', async () => {
    const { write } = await editing([editorOf(hasRecord), parentOf()], PARENT);

    await revoked();

    await expect(write('Not mine')).rejects.toMatchObject({ status: 403 });
    await expect(titleOfT1()).resolves.toBe(SEEDED_TITLE);
  });

  it('takes from the memo a parent that reads nothing of its own', async () => {
    const { engine, write } = await editing([editorOf(), parentOf()], PARENT);
    const before = await parentEvaluations(engine);

    await write('Rewritten');

    await expect(parentEvaluations(engine)).resolves.toBe(before);
    await expect(titleOfT1()).resolves.toBe('Rewritten');
  });
});
