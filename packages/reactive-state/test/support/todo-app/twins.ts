import { and, asc, eq } from 'drizzle-orm';

import type { FieldRef } from '../../../src/program.ts';
import { db, orm } from './db.ts';
import { counters, memberships, projects, todos } from './schema.ts';

/**
 * What the suites of the fifth version's run time, and of the sixth's shells, read and write of
 * the test application's tables in D1, where each declared a little database of tables the
 * authority kept: the twins of those suites run the same cases over these, each a statement of the
 * application's Drizzle, which the authority follows the rows of. The seed is the test
 * application's (`schema.ts`): the projects `p1` and `p2`, Alice's, and `p3`, Bob's; Bob's
 * memberships of `p1` and `p2`; the to-dos `t1` and `t2` of `p1`, and `t3` of `p2`; the counters
 * `main` and `other`. One module serves Node and workerd, as the application's does.
 */

/**
 * Whose project is published. The test application's projects hold no `published`: a project is
 * read as published while Alice owns it — `p1` and `p2` of the seed, not `p3` — and is taken back
 * by leaving it nobody's.
 */
const PUBLISHER = 'alice';

/** The projects and their to-dos, as a board reads them and operations write them. */
export const followedBoard = {
  project: async (id: string) => {
    const [project] = await orm
      .select({ ownerId: projects.ownerId, title: projects.title })
      .from(projects)
      .where(eq(projects.id, id));
    return project === undefined
      ? undefined
      : { published: project.ownerId === PUBLISHER, title: project.title };
  },
  publish: async (id: string, published: boolean): Promise<void> => {
    await orm
      .update(projects)
      .set({ ownerId: published ? PUBLISHER : '' })
      .where(eq(projects.id, id));
  },
  rename: async (id: string, title: string): Promise<void> => {
    await orm.update(todos).set({ title }).where(eq(todos.id, id));
  },
  title: (): FieldRef => db.projects.where(eq(projects.id, 'p1')).title,
  todos: async (projectId: string) => {
    return orm
      .select({ id: todos.id, title: todos.title })
      .from(todos)
      .where(eq(todos.projectId, projectId))
      .orderBy(asc(todos.id));
  },
  unpublished: 'p3',
} as const;

/** A note of one text, which an operation changes: the title of the counter `main`. */
export const followedNote = {
  change: async (text: string): Promise<void> => {
    await orm.update(counters).set({ title: text }).where(eq(counters.id, 'main'));
  },
  read: async (): Promise<string | undefined> => {
    const [counter] = await orm
      .select({ title: counters.title })
      .from(counters)
      .where(eq(counters.id, 'main'));
    return counter?.title;
  },
  seeded: 'Shared counter',
} as const;

/** A setting of one flag, which an operation raises: whether the to-do `t1` is completed. */
export const followedSetting = {
  change: async (): Promise<void> => {
    await orm.update(todos).set({ completed: true }).where(eq(todos.id, 't1'));
  },
  read: async (): Promise<boolean | undefined> => {
    const [todo] = await orm
      .select({ completed: todos.completed })
      .from(todos)
      .where(eq(todos.id, 't1'));
    return todo?.completed;
  },
} as const;

/**
 * Each viewer's own note of a project, `<user>-<project>`: the title of a counter of that id, which
 * the seed holds none of — `seedViewerNotes` writes Alice's and Bob's of `p1` once the database is
 * made, before an authority reads its log.
 */
export const followedViewerNotes = {
  read: async (id: string): Promise<string | undefined> => {
    const [counter] = await orm
      .select({ title: counters.title })
      .from(counters)
      .where(eq(counters.id, id));
    return counter?.title;
  },
  write: async (id: string, text: string): Promise<void> => {
    await orm.update(counters).set({ title: text }).where(eq(counters.id, id));
  },
} as const;

/** Writes Alice's and Bob's notes of the project `p1`, as a suite's seed of kept tables held them. */
export async function seedViewerNotes(): Promise<void> {
  await orm.insert(counters).values([
    { id: 'alice-p1', ownerId: 'alice', title: 'Alice’s note' },
    { id: 'bob-p1', ownerId: 'bob', title: 'Bob’s note' },
  ]);
}

/** How many to-dos `followedShells` added, of every test: what names the next apart. */
const added = { todos: 0 };

/** The title of the counter `id`, which a project's internal note is kept as, and a user's note. */
const noteOf = followedViewerNotes.read;

/**
 * The hubs' tables, as the sixth version's shells read them, of the test application's. A project
 * is published while Alice owns it, as a board's is (`PUBLISHER`); its internal note, which its
 * board reads and shows not, is the title of the counter of the project's id; a member is a
 * membership, of the id `<project>-<user>`; a user's note is the title of the counter of the
 * user's id. The seed holds `p1`, published, of the member Bob, and `p3`, Bob's, which is not
 * published: `seedShells` writes the rest once the database is made — Alice's membership of `p1`,
 * the notes, and the four projects whose hubs leave other than one part, the gated one of the one
 * member Alice.
 */
export const followedShells = {
  members: { bob: 'p1-bob', last: 'p8-alice' },
  projects: { bare: 'p4', crowded: 'p5', gated: 'p8', signed: 'p6', unpublished: 'p3' },
  store: {
    add: async (projectId: string, title: string): Promise<void> => {
      added.todos += 1;
      await orm.insert(todos).values({ id: `added-${String(added.todos)}`, projectId, title });
    },
    annotate: async (id: string, internalNote: string): Promise<void> => {
      await orm.update(counters).set({ title: internalNote }).where(eq(counters.id, id));
    },
    entitle: async (id: string, title: string): Promise<void> => {
      await orm.update(projects).set({ title }).where(eq(projects.id, id));
    },
    join: async (projectId: string, userId: string): Promise<void> => {
      await orm.insert(memberships).values({ id: `${projectId}-${userId}`, projectId, userId });
    },
    leave: async (memberId: string): Promise<void> => {
      await orm.delete(memberships).where(eq(memberships.id, memberId));
    },
    members: async (projectId: string, userId?: string) => {
      const ofProject = eq(memberships.projectId, projectId);
      return orm
        .select({ id: memberships.id })
        .from(memberships)
        .where(userId === undefined ? ofProject : and(ofProject, eq(memberships.userId, userId)));
    },
    note: noteOf,
    project: async (id: string) => {
      const [project] = await orm
        .select({ ownerId: projects.ownerId, title: projects.title })
        .from(projects)
        .where(eq(projects.id, id));
      if (project === undefined) {
        return null;
      }
      const internalNote = (await noteOf(id)) ?? '';
      return { internalNote, published: project.ownerId === PUBLISHER, title: project.title };
    },
    publish: followedBoard.publish,
    todos: followedBoard.todos,
  },
} as const;

/** Writes the hubs' rows the seed holds not, as a suite's seed of kept tables held them. */
export async function seedShells(): Promise<void> {
  const { bare, crowded, gated, signed, unpublished } = followedShells.projects;
  await orm.insert(projects).values([
    { id: bare, ownerId: PUBLISHER, title: '告知' },
    { id: crowded, ownerId: PUBLISHER, title: '大部屋' },
    { id: signed, ownerId: PUBLISHER, title: '会員限定' },
    { id: gated, ownerId: PUBLISHER, title: '会員がいる間' },
  ]);
  await orm.insert(memberships).values([
    { id: 'p1-alice', projectId: 'p1', userId: 'alice' },
    { id: followedShells.members.last, projectId: gated, userId: 'alice' },
  ]);
  await orm
    .insert(counters)
    .values([
      { id: 'alice', ownerId: 'alice', title: 'ALICE_NOTE' },
      { id: 'bob', ownerId: 'bob', title: 'BOB_NOTE' },
      { id: 'p1', title: 'PRIVATE_P1' },
      { id: unpublished, title: 'PRIVATE_P2' },
      ...[bare, crowded, signed, gated].map((id) => ({ id, title: '' })),
    ]);
}
