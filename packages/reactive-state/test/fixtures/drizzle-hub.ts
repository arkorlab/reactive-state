/**
 * The fixture's hub with its board on Drizzle, as a suite of what a shell's judgement reads of
 * Drizzle changes it: the schema, the database's module, the contents every viewer of the hub
 * shares, the board's module of authorization — which a suite writes a function into, as another
 * module of the application's that runs for a viewer of its own — and a module of fragments.
 */

/** A source file of `lines`. */
export function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

const SCHEMA_LINES = [
  "import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';",
  '',
  "export const projects = sqliteTable('projects', {",
  '  id: text().primaryKey(),',
  '  title: text().notNull(),',
  "  published: integer({ mode: 'boolean' }).notNull().default(false),",
  '});',
  '',
  "export const todos = sqliteTable('todos', {",
  '  id: text().primaryKey(),',
  "  projectId: text('project_id').notNull(),",
  '  title: text().notNull(),',
  "  completed: integer({ mode: 'boolean' }).notNull().default(false),",
  '});',
] as const;

/** The schema, with what `imports` import and `lines` declare beside its tables. */
function schemaOf(imports: readonly string[], ...lines: readonly string[]): string {
  return file(...imports, ...SCHEMA_LINES, ...lines);
}

const DATABASE = file(
  "import { reactiveDb } from '@arkorlab/reactive-state/db';",
  '',
  "import * as schema from '@/schema';",
  '',
  'export const { db, orm } = await reactiveDb(schema);',
);

/** What a suite writes into a module beside what it holds already. */
export interface Added {
  /** The imports beside the module's own. */
  readonly imports?: readonly string[];
  /** The statements a function of it runs first, each time it is called. */
  readonly lines?: readonly string[];
}

/**
 * The hub's contents, which every viewer of a project's hub shares: the project's title and its
 * list, read through the application's Drizzle — after `lines`, with what `imports` import.
 */
export function contentsOf({ imports = [], lines = [] }: Added = {}): string {
  return file(
    "import { forbidden } from '@arkorlab/reactive-state/server';",
    "import { asc, eq } from 'drizzle-orm';",
    ...imports,
    '',
    "import { orm } from '@/db';",
    "import { projects, todos } from '@/schema';",
    '',
    'export default async function BoardContents({ projectId }: { projectId: string }) {',
    ...lines,
    '  const [project] = await orm',
    '    .select({ title: projects.title })',
    '    .from(projects)',
    '    .where(eq(projects.id, projectId));',
    '  if (project === undefined) forbidden();',
    '  const listed = await orm',
    '    .select({ id: todos.id, title: todos.title })',
    '    .from(todos)',
    '    .where(eq(todos.projectId, projectId))',
    '    .orderBy(asc(todos.title));',
    '',
    '  return (',
    '    <section data-testid="board-contents">',
    '      <h1>{project.title}</h1>',
    '      <ul>{listed.map(todo => <li key={todo.id}>{todo.title}</li>)}</ul>',
    '    </section>',
    '  );',
    '}',
  );
}

/**
 * The public board's module of authorization, which the hub's tree does not reach and the
 * application runs for every viewer of a board: with what `imports` import, and `lines` after its
 * own function — what another module of the application's does as a request runs.
 */
function publicationOf({ imports = [], lines = [] }: Added = {}): string {
  return file(
    "import { forbidden } from '@arkorlab/reactive-state/server';",
    "import { and, eq } from 'drizzle-orm';",
    ...imports,
    '',
    "import { orm } from '@/db';",
    "import { projects, todos } from '@/schema';",
    '',
    'export async function requirePublishedProject(projectId: string) {',
    '  const [project] = await orm',
    '    .select({ id: projects.id, title: projects.title, published: projects.published })',
    '    .from(projects)',
    '    .where(and(eq(projects.id, projectId), eq(projects.published, true)));',
    '  if (project === undefined) {',
    '    forbidden();',
    '  }',
    '',
    '  return { id: project.id, title: project.title, todos: todos.id.name };',
    '}',
    ...lines,
  );
}

const TODOS = file(
  "import { and, asc, eq } from 'drizzle-orm';",
  '',
  "import { orm } from '@/db';",
  "import { todos as todoTable } from '@/schema';",
  '',
  'export default async function PublicBoardTodos({ projectId }: {',
  '  projectId: string;',
  '}) {',
  '  const todos = await orm',
  '    .select({ id: todoTable.id, title: todoTable.title, completed: todoTable.completed })',
  '    .from(todoTable)',
  '    .where(and(eq(todoTable.projectId, projectId), eq(todoTable.completed, false)))',
  '    .orderBy(asc(todoTable.title), asc(todoTable.id));',
  '',
  '  return (',
  '    <ul data-testid="public-todos">',
  '      {todos.map(todo => <li key={todo.id}>{todo.title}</li>)}',
  '    </ul>',
  '  );',
  '}',
);

const STATS = file(
  "import { count, eq } from 'drizzle-orm';",
  '',
  "import { orm } from '@/db';",
  "import { todos } from '@/schema';",
  '',
  'export default async function PublicBoardStats({ projectId }: {',
  '  projectId: string;',
  '}) {',
  '  const [row] = await orm',
  '    .select({ total: count() })',
  '    .from(todos)',
  '    .where(eq(todos.projectId, projectId));',
  '  const total = row?.total ?? 0;',
  '',
  '  return <p data-testid="public-stats" data-total={total}>{total}</p>;',
  '}',
);

/** The fixture's files a hub on Drizzle changes: its board's and its hub's contents, by their paths. */
export const HUB: Readonly<Record<string, string>> = {
  'components/board-contents.reactive.tsx': contentsOf(),
  'components/public-board-stats.reactive.tsx': STATS,
  'components/public-board-todos.reactive.tsx': TODOS,
  'db.ts': DATABASE,
  'publication.ts': publicationOf(),
  'schema.ts': schemaOf([]),
};
