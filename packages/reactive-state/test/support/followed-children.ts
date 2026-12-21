import { eq, sql } from 'drizzle-orm';

import type { AuthorityEngine } from '../../src/authority/engine.ts';
import {
  type ComponentProgram,
  componentRef,
  type Json,
  type RenderedShared,
} from '../../src/program.ts';
import { currentUser, requireUser } from '../../src/server/index.ts';
import { clientOf } from './frames.ts';
import { BUILD, program, sharedIn } from './shared-children.ts';
import { orm } from './todo-app/db.ts';
import { todoRow } from './todo-app/rows.ts';
import { projects } from './todo-app/schema.ts';
import { followedBoard } from './todo-app/twins.ts';

/**
 * Shared children whose reads are statements of the application's Drizzle in D1, which the
 * authority follows: what a suite of tables the authority kept never met, where a write is told by
 * the log's next read and by the rows the statement's condition names. An application of its own
 * over the test application's tables, which serves Node and workerd.
 */

/** A project's heading: its title, of a statement that names the project by its key alone. */
export const heading = program(
  'components/heading',
  async (props, $) => {
    const project = await followedBoard.project(String(props['projectId']));
    return $.h('h1', null, project?.title ?? 'none');
  },
  true,
);

/** The project's board: its title and its to-dos, of a statement that names no key of theirs. */
export const board = program(
  'components/board',
  async (props, $) => {
    const projectId = String(props['projectId']);
    const project = await followedBoard.project(projectId);
    const todos = await followedBoard.todos(projectId);
    return $.h(
      'section',
      null,
      $.h('h1', null, project?.title ?? 'none'),
      $.h('ul', null, ...todos.map((todo) => $.h('li', { key: todo.id }, todo.title))),
    );
  },
  true,
);

/**
 * A project's heading by a statement that names its table with the schema, `main`: where no plan
 * says what it reads, its words alone say it reads a followed table, as the words of an
 * unqualified name (`heading`'s) do not, which a temporary table or a view of that name could be.
 */
export const qualified = program(
  'components/qualified',
  async (props, $) => {
    const id = String(props['projectId']);
    const rows = await orm.all<{ readonly title: string }>(
      sql`select "title" from main."projects" where "id" = ${id}`,
    );
    return $.h('h1', null, rows[0]?.title ?? 'none');
  },
  true,
);

/**
 * A project's title by a `WITH`: a text not read plainly, of which a plan alone says the tables it
 * reads.
 */
export const chosen = program(
  'components/chosen',
  async (props, $) => {
    const id = String(props['projectId']);
    const rows = await orm.all<{ readonly title: string }>(
      sql`with "chosen" as (select "title" from "projects" where "id" = ${id}) select "title" from "chosen"`,
    );
    return $.h('h2', null, rows[0]?.title ?? 'none');
  },
  true,
);

/** A page of the shared child `child` of each project `ids` names, and the viewer's own name. */
const page = program('components/page', async (props, $) => {
  const user = await currentUser();
  const child = componentRef(String(props['child']));
  const ids = props['ids'] as readonly string[];
  return $.h(
    'main',
    null,
    ...ids.map((projectId) => $.h(child, { key: projectId, projectId })),
    $.h('p', null, user?.id ?? 'anonymous'),
  );
});

/** The editor's update of its title: a setter passed on. */
const SET_TITLE = 'u_set_title';

/** An editor of the to-do `t1` of `p1`: a client part whose state binds the row's title. */
const editor: ComponentProgram = {
  ...program('components/editor', async (_props, $) => {
    await requireUser();
    return $.client({ props: {}, slots: {}, states: { title: todoRow('p1', 't1').title } });
  }),
  updaters: { [SET_TITLE]: { keys: ['title'], kind: 'set' } },
  writable: ['title'],
};

/** What an engine of the application is opened of, beside its database. */
export const REGISTRY = {
  buildId: BUILD,
  operations: {},
  programs: [heading, board, chosen, qualified, page, editor],
};

/** Titles the to-do `t1` of `p1` as `session`, by the editor's bound state, as a page writes it. */
export async function titleBound(
  engine: AuthorityEngine,
  session: string,
  title: string,
): Promise<void> {
  const rendered = await engine.render(session, {
    build: BUILD,
    component: editor.component,
    props: {},
  });
  const state = clientOf(rendered.tree, editor.component).part.states['title'];
  if (state === undefined || !('binding' in state)) throw new Error('No binding of the title.');
  await engine.update(session, {
    binding: state.binding,
    operationId: crypto.randomUUID(),
    updaterId: SET_TITLE,
    value: title,
  });
}

/** The shared children a session's page of `child` shows, of the projects `ids` in their order. */
export async function childrenOf(
  engine: AuthorityEngine,
  session: string,
  props: { readonly child: string; readonly ids: readonly string[] },
): Promise<readonly RenderedShared[]> {
  const result = await engine.render(session, {
    build: BUILD,
    component: page.component,
    props: props as unknown as Readonly<Record<string, Json>>,
  });
  if (result.status !== 'rendered') throw new Error(`The page was ${result.status}.`);
  return sharedIn(result.tree);
}

/** What the engine counted of the shared children, and how often it evaluated each component. */
export async function counted(engine: AuthorityEngine): Promise<{
  readonly childEvaluations: number;
  readonly childGenerations: number;
  readonly childPrivate: number;
  readonly evaluations: Readonly<Record<string, number>>;
}> {
  const stats = (await engine.stats()) as unknown as Record<string, unknown>;
  return {
    childEvaluations: Number(stats['childEvaluations']),
    childGenerations: Number(stats['childGenerations']),
    childPrivate: Number(stats['childPrivate']),
    evaluations: stats['evaluationsByComponent'] as Record<string, number>,
  };
}

/** Headings as a case compares them: the child, the generation and the tree of each. */
function shownOf(...headings: readonly RenderedShared[]): string {
  return JSON.stringify(headings.map((each) => [each.child, each.generation, each.tree]));
}

/**
 * What a session is shown of the headings of `p1` and `p2` around a write of `p2`'s title made
 * behind the authority's back, as another process writes the application's database: whether
 * each heading stayed as first rendered until the log was read; whether, once it was read, the
 * heading of `p1`, which read the row of `p1` alone by its key, stayed so still, and that of `p2`
 * shows the title under its next generation — and how often the authority evaluated a heading.
 */
export async function headingsAroundWrite(engine: AuthorityEngine): Promise<{
  readonly evaluations: number;
  readonly otherKept: boolean;
  readonly unreadKept: boolean;
  readonly writtenNext: boolean;
  readonly writtenShown: boolean;
}> {
  const { sessionId } = await engine.login('alice');
  const shown = async (): Promise<readonly RenderedShared[]> =>
    childrenOf(engine, sessionId, { child: heading.component, ids: ['p1', 'p2'] });
  const first = await shown();
  await orm.update(projects).set({ title: 'Renamed' }).where(eq(projects.id, 'p2'));
  const unread = await shown();
  await engine.poke();
  const read = await shown();
  const [p1, p2] = first;
  const [other, written] = read;
  if (p1 === undefined || p2 === undefined || other === undefined || written === undefined) {
    throw new Error('A heading was not rendered as a shared child.');
  }
  return {
    evaluations: (await counted(engine)).childEvaluations,
    otherKept: shownOf(other) === shownOf(p1),
    unreadKept: shownOf(...unread) === shownOf(...first),
    writtenNext: written.child === p2.child && written.generation > p2.generation,
    writtenShown: JSON.stringify(written.tree).includes('Renamed'),
  };
}

/**
 * What `headingsAroundWrite` answers of an authority that follows the write by the rows it read:
 * nothing until the log is read; then the heading of `p2` evaluated again, a third evaluation after
 * the first of each, and the heading of `p1` kept.
 */
export const DIRTIED_BY_ITS_ROW = {
  evaluations: 3,
  otherKept: true,
  unreadKept: true,
  writtenNext: true,
  writtenShown: true,
} as const;
