import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { compileApp, openTypeScript } from '../src/compiler/index.ts';
import type { MiddlewareRegistration, RouteRegistration } from '../src/routing.ts';
// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import { type Application, application, output, removed } from './fixtures/application.ts';

/** Each case compiles a whole application: past the default, as a loaded machine takes them. */
vi.setConfig({ testTimeout: 60_000 });

/**
 * Whether a route may be shared whose code may call a `'use server'` module as it renders: a helper
 * of the root's, a layout, a guard, a component that hands the operation to a call. What the
 * operation's module, and the modules it reaches, hold is the render's then — what it keeps between
 * calls, the clock, the session's identity, the database a layout may not use, what it runs as it
 * loads beside Drizzle's builders, what another module writes of what it reads. An operation handed
 * on — to a form, bound, through a module that exports it again, in a Client Component, in a
 * function a component's browser part holds, in a function that opens with `'use server'` and is
 * itself only handed on — is no call.
 */

/** A source file of `lines`. */
function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

/** The board's root and route, its layout and its route middleware. */
const ROOT = '`components/public-board`';
const ROUTE = '/boards/[projectId]';
const LAYOUT = 'app/boards/layout.tsx';
const GUARD = 'app/boards/[projectId]/middleware.ts';
const SHARED: Partial<RouteRegistration> = { shared: true };

/** What an operation's module holds, as a reason says it. */
const HOLDS = {
  clock: 'reads `Date`, an input nothing tracks',
  identity: "reads the session's identity (`currentUser`)",
} as const;

/** What a reason says to do of an operation a render may call. */
const HAND_ON =
  'hand the operation to a form, and move what a render reads into a module of its own';

/** Why a route is the request's whose `party` may call `operation` of `module`, which `holds`. */
function calling(
  party: string,
  operation: string,
  module: string,
  holds: string,
): Partial<RouteRegistration> {
  return {
    private: `${party} may call the server operation \`${operation}\` of \`${module}\` as it renders, which ${holds}: ${HAND_ON}`,
    shared: false,
  };
}

/** Why a route is the request's whose guard may call `operation` of `module`, which `holds`. */
function guardCalling(
  operation: string,
  module: string,
  holds: string,
): Partial<RouteRegistration> {
  return {
    private: `the guard of \`${GUARD}\` may call the server operation \`${operation}\` of \`${module}\` as the authority runs it, which ${holds}: move what the guard reads into a module of its own`,
    shared: false,
  };
}

/** Why a route is the request's that reads `name` of `holder`, which `writer` writes. */
function written(name: string, holder: string, writer: string): Partial<RouteRegistration> {
  return {
    private: `reads \`${name}\` of \`${holder}\`, which \`${writer}\` writes between calls: what one request leaves there, another's reads`,
    shared: false,
  };
}

/**
 * Why a route is the request's whose root is evaluated after `module`, which its imports reach,
 * `runs` code as it loads (`ran`).
 */
function loading(module: string, runs: string): Partial<RouteRegistration> {
  return {
    private: `${ROOT} is evaluated after code that runs as its module loads, beside Drizzle's builders — \`${module}\` ${runs}`,
    shared: false,
  };
}

/** What code that runs as a module loads is said to make or read, before what to do of it. */
const SHARES = 'which may make a query builder or read rows that every request would share';

/** What a reason says a module runs as it loads, and what to do of it: `call`, or a call of `from`'s. */
function ran(call: string, from?: string): string {
  return from === undefined
    ? `runs \`${call}\` — ${SHARES}: run it inside the function that reads, or make the value of literals alone`
    : `runs \`${call}\`, of \`${from}\`, a module that reaches a builder — ${SHARES}: run it inside the function that reads, or take the value from a module that reaches neither the database nor a builder`;
}

/** A `'use server'` module that keeps a `Map` its operations write. */
const TRACK = file(
  "'use server';",
  '',
  'const seen = new Map<string, number>();',
  '',
  'export async function track(id: string): Promise<number> {',
  '  seen.set(id, 1);',
  '  return seen.size;',
  '}',
  '',
  'export async function untrack(id: string): Promise<number> {',
  '  seen.delete(id);',
  '  return seen.size;',
  '}',
);

/** A `'use server'` module that reads the clock; one that reads the session's identity. */
const CLOCK = file(
  "'use server';",
  '',
  'export async function stamp(): Promise<number> {',
  '  return Date.now();',
  '}',
);
const WHO = file(
  "'use server';",
  '',
  "import { currentUser } from '@arkorlab/reactive-state/server';",
  '',
  'export async function who(): Promise<string> {',
  "  return (await currentUser())?.id ?? '';",
  '}',
);

/** `CLOCK` with a type it exports beside its operation; and a `'use server'` module of no fact. */
const CLOCK_TYPED = file(
  "'use server';",
  '',
  'export type Stamp = number;',
  '',
  'export async function stamp(): Promise<Stamp> {',
  '  return Date.now();',
  '}',
);
const PLAIN = file(
  "'use server';",
  '',
  'export async function plain(id: string): Promise<string> {',
  '  return id;',
  '}',
);

/**
 * A module of no directive that exports `actions/track.ts` whole, and a function of its own by a
 * name that module has too: the module's own is what an importer of the name gets.
 */
const BARREL_OWN = file(
  "export * from './track';",
  '',
  'export async function track(id: string): Promise<string> {',
  '  return id;',
  '}',
);

/** A module of no directive whose default is a member of `actions/clock.ts`, imported whole. */
const DEFAULT_MEMBER = file(
  "import * as actions from './clock';",
  '',
  'export default actions.stamp;',
);

/** A `'use server'` module that writes a `Map` another module holds. */
const SAVE = file(
  "'use server';",
  '',
  "import { limits } from '@/limits';",
  '',
  'export async function save(previous: number, form: FormData): Promise<number> {',
  "  limits.set(String(form.get('id')), previous + 1);",
  '  return limits.size;',
  '}',
);
const LIMITS = file('export const limits = new Map<string, number>();');

/** The board's module of authorization, of what `imports` import and `lines` after it. */
function publication(imports: readonly string[], ...lines: readonly string[]): string {
  return file(
    "import { forbidden } from '@arkorlab/reactive-state/server';",
    "import { eq } from 'drizzle-orm';",
    "import { orm } from '@/db';",
    "import { projects } from '@/schema';",
    ...imports,
    '',
    'export async function requirePublishedProject(projectId: string) {',
    '  const [project] = await orm',
    '    .select({ id: projects.id, title: projects.title, published: projects.published })',
    '    .from(projects)',
    '    .where(eq(projects.id, projectId));',
    '  if (project === undefined || project.published !== true) {',
    '    forbidden();',
    '  }',
    '',
    '  return { id: project.id, title: project.title };',
    '}',
    ...lines,
  );
}

/** The board's module of authorization, with a helper that calls `call` of what `imported` imports. */
function helping(imported: string, call: string): string {
  return publication([imported], '', 'export async function helped(id: string) {', call, '}');
}

/** A layout of the board that shows `shown`, of what `imports` import. */
function showing(imports: readonly string[], shown: string): string {
  return file(
    "import type { ReactNode } from 'react';",
    ...imports,
    '',
    'export default async function L({ children }: { children?: ReactNode }) {',
    ['  return <section data-shown={', shown, '}>{children}</section>;'].join(''),
    '}',
  );
}

/** What ends a layout's form, and the layout's element. */
const FORM_END = '<button>go</button></form>{children}</section>;';

/** A layout of the board with a form of the action `action`, after `before`. */
function formed(
  imports: readonly string[],
  action: string,
  before: readonly string[] = [],
): string {
  return file(
    "import type { ReactNode } from 'react';",
    ...imports,
    '',
    'export default function L({ children }: { children?: ReactNode }) {',
    ...before,
    ['  return <section><form action={', action, '}>', FORM_END].join(''),
    '}',
  );
}

/** A layout of the board that renders `<SaveForm />`, a Client Component of `@/save-form`. */
const SAVING = file(
  "import type { ReactNode } from 'react';",
  "import { SaveForm } from '@/save-form';",
  '',
  'export default function L({ children }: { children?: ReactNode }) {',
  '  return <section><SaveForm />{children}</section>;',
  '}',
);

/**
 * The board's root with a state: its server part reads the project and runs `server`, and its
 * browser part declares `browser` and shows `shown`.
 */
function stateful(
  imports: readonly string[],
  shown: string,
  parts: { readonly browser?: readonly string[]; readonly server?: readonly string[] } = {},
): string {
  return file(
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    "import { requirePublishedProject } from '@/publication';",
    ...imports,
    '',
    'export default async function PublicBoard({ projectId }: {',
    '  projectId: string;',
    '}) {',
    '  const project = await requirePublishedProject(projectId);',
    ...(parts.server ?? []),
    '  const [label] = useReactiveState(project.title);',
    ...(parts.browser ?? []),
    '',
    '  return (',
    '    <section>',
    '      <h1>{label}</h1>',
    `      ${shown}`,
    '    </section>',
    '  );',
    '}',
  );
}

/** A Client Component of the application's that calls what it is handed when it is pressed. */
const LIKE_BUTTON = file(
  "'use client';",
  '',
  'export function LikeButton({ onPress }: { onPress: () => void }) {',
  '  return <button onClick={onPress}>like</button>;',
  '}',
);
const IMPORT_LIKE = "import { LikeButton } from '@/like-button';";

/** A guard of the board's route that runs `lines` after it reads the project. */
function guarding(imported: string, ...lines: readonly string[]): string {
  return file(
    "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
    "import { requirePublishedProject } from '@/publication';",
    imported,
    '',
    'export default (async ({ params }, next) => {',
    '  await requirePublishedProject(params.projectId);',
    ...lines,
    '  return next();',
    '}) satisfies RouteMiddleware<{ projectId: string }>;',
  );
}

/**
 * A middleware of the board's route whose guard reads the project, with `before` ahead of `next`
 * and `after` past it: what the host runs for each request, where the compile takes it for that.
 */
function enveloping(imported: string, before: readonly string[], after: readonly string[]): string {
  return file(
    "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
    "import { requirePublishedProject } from '@/publication';",
    imported,
    '',
    'export default (async ({ params, request }, next) => {',
    '  await requirePublishedProject(params.projectId);',
    ...before,
    '  const response = await next();',
    ...after,
    '  return response;',
    '}) satisfies RouteMiddleware<{ projectId: string }>;',
  );
}

const IMPORT_TRACK = "import { track } from '@/actions/track';";
const IMPORT_BOTH = "import { track, untrack } from '@/actions/track';";

/** The board reading through Drizzle: its schema, its database, its module of authorization. */
const SCHEMA = file(
  "import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';",
  '',
  "export const projects = sqliteTable('projects', {",
  '  id: text().primaryKey(),',
  '  title: text().notNull(),',
  "  published: integer({ mode: 'boolean' }).notNull().default(false),",
  '});',
);
const DATABASE = file(
  "import { reactiveDb } from '@arkorlab/reactive-state/db';",
  '',
  "import * as schema from '@/schema';",
  '',
  'export const { db, orm } = await reactiveDb(schema);',
);

/** A component of the Drizzle board that renders its params alone. */
function stub(name: string): string {
  return file(
    `export default async function ${name}({ projectId }: { projectId: string }) {`,
    '  return <p>{projectId}</p>;',
    '}',
  );
}

/** Drizzle's module of authorization, of what `imports` import and `lines` after it. */
function drizzlePublication(imports: readonly string[], ...lines: readonly string[]): string {
  return file(
    "import { forbidden } from '@arkorlab/reactive-state/server';",
    "import { and, eq } from 'drizzle-orm';",
    ...imports,
    '',
    "import { orm } from '@/db';",
    "import { projects } from '@/schema';",
    '',
    'export async function requirePublishedProject(projectId: string) {',
    '  const [project] = await orm',
    '    .select({ id: projects.id, title: projects.title })',
    '    .from(projects)',
    '    .where(and(eq(projects.id, projectId), eq(projects.published, true)));',
    '  if (project === undefined) {',
    '    forbidden();',
    '  }',
    '',
    '  return { id: project.id, title: project.title };',
    '}',
    ...lines,
  );
}

/** The Drizzle board, its module of authorization of `imports` and `lines`. */
function drizzleBoard(
  imports: readonly string[],
  ...lines: readonly string[]
): Readonly<Record<string, string>> {
  return {
    'components/public-board-stats.reactive.tsx': stub('PublicBoardStats'),
    'components/public-board-todos.reactive.tsx': stub('PublicBoardTodos'),
    'db.ts': DATABASE,
    'publication.ts': drizzlePublication(imports, ...lines),
    'schema.ts': SCHEMA,
  };
}

/** A `'use server'` module that prepares a statement as it loads, and an operation that runs it. */
const FINDING = file(
  "'use server';",
  '',
  "import { eq, sql } from 'drizzle-orm';",
  '',
  "import { orm } from '@/db';",
  "import { projects } from '@/schema';",
  '',
  "const byId = orm.select().from(projects).where(eq(projects.id, sql.placeholder('id'))).prepare();",
  '',
  'export async function find(id: string) {',
  '  return byId.all({ id });',
  '}',
);

const IMPORT_FIND = "import { find } from '@/actions/find';";

/** A `'use server'` module that makes a dynamic builder as it loads, and refines it each call. */
const QUERYING = file(
  "'use server';",
  '',
  "import { eq } from 'drizzle-orm';",
  "import { QueryBuilder } from 'drizzle-orm/sqlite-core';",
  '',
  "import { projects } from '@/schema';",
  '',
  'const base = new QueryBuilder().select().from(projects).$dynamic();',
  '',
  'export async function q(id: string): Promise<string> {',
  '  return base.where(eq(projects.id, id)).toSQL().sql;',
  '}',
);
const IMPORT_Q = "import { q } from '@/actions/q';";

/** A `'use server'` module that runs its query inside its operation: nothing as it loads. */
const FINDING_LATE = file(
  "'use server';",
  '',
  "import { eq } from 'drizzle-orm';",
  '',
  "import { orm } from '@/db';",
  "import { projects } from '@/schema';",
  '',
  'export async function find(id: string) {',
  '  return orm.select().from(projects).where(eq(projects.id, id));',
  '}',
);

/**
 * A module that makes a query builder for whoever calls it, and two `'use server'` modules that
 * import it: one that runs nothing as it loads, and one that makes a builder of it as it loads.
 */
const QUERIES = file(
  "import { QueryBuilder } from 'drizzle-orm/sqlite-core';",
  '',
  "import { projects } from '@/schema';",
  '',
  'export function makeBase() {',
  '  return new QueryBuilder().select().from(projects).$dynamic();',
  '}',
);
const QUIET = file(
  "'use server';",
  '',
  "import { makeBase } from '@/queries';",
  '',
  'export async function quiet(): Promise<string> {',
  '  return makeBase().toSQL().sql;',
  '}',
);
const HOLDING = file(
  "'use server';",
  '',
  "import { makeBase } from '@/queries';",
  '',
  'const base = makeBase();',
  '',
  'export async function held(): Promise<string> {',
  '  return base.toSQL().sql;',
  '}',
);

interface Case {
  readonly what: string;
  readonly files: Readonly<Record<string, string>>;
  readonly expected: Partial<RouteRegistration>;
  /** The compile's `database` option, where the board reads through Drizzle. */
  readonly database?: string;
}

/** What a render may call, each judged shared before the compile followed the call. */
const CALLED: readonly Case[] = [
  {
    expected: calling(ROOT, 'stamp', 'actions/clock.ts', HOLDS.clock),
    files: {
      'actions/clock.ts': CLOCK,
      'publication.ts': helping("import { stamp } from '@/actions/clock';", '  return stamp();'),
    },
    what: 'a helper calls an operation that reads the clock',
  },
  {
    expected: calling(`\`${LAYOUT}\``, 'stamp', 'actions/clock.ts', HOLDS.clock),
    files: {
      'actions/clock.ts': CLOCK,
      [LAYOUT]: showing(["import { stamp } from '@/actions/clock';"], 'await stamp()'),
    },
    what: 'a layout calls an operation that reads the clock',
  },
  {
    expected: calling(ROOT, 'who', 'actions/who.ts', HOLDS.identity),
    files: {
      'actions/who.ts': WHO,
      'publication.ts': helping("import { who } from '@/actions/who';", '  return who();'),
    },
    what: 'a helper calls an operation that reads the identity',
  },
  {
    expected: {
      private: `\`${LAYOUT}\` uses the database (\`orm.select\`), which the authority alone holds — render a reactive component that reads it`,
      shared: false,
    },
    files: {
      'actions/count.ts': file(
        "'use server';",
        '',
        "import { orm } from '@/db';",
        "import { todos } from '@/schema';",
        '',
        'export async function count(): Promise<number> {',
        '  return (await orm.select().from(todos)).length;',
        '}',
      ),
      [LAYOUT]: showing(["import { count } from '@/actions/count';"], 'await count()'),
    },
    what: 'a layout calls an operation that reads the database',
  },
  {
    expected: written('hits', 'state/hits.ts', 'app/api/hit/route.ts'),
    files: {
      'actions/read.ts': file(
        "'use server';",
        '',
        "import { hits } from '@/state/hits';",
        '',
        'export async function seenCount(): Promise<number> {',
        '  return hits.size;',
        '}',
      ),
      'app/api/hit/route.ts': file(
        "import { hits } from '@/state/hits';",
        '',
        'export async function POST(): Promise<Response> {',
        "  hits.set('x', 1);",
        "  return new Response('ok');",
        '}',
      ),
      'publication.ts': helping(
        "import { seenCount } from '@/actions/read';",
        '  return seenCount();',
      ),
      'state/hits.ts': file('export const hits = new Map<string, number>();'),
    },
    what: 'a helper calls an operation that reads what a route handler writes',
  },
  {
    expected: written('limits', 'limits.ts', 'actions/save.ts'),
    files: {
      'actions/save.ts': SAVE,
      [LAYOUT]: SAVING,
      'limits.ts': LIMITS,
      'save-form.tsx': file(
        "'use client';",
        '',
        "import { saveNow } from '@/saving';",
        '',
        'export function SaveForm() {',
        '  return <button onClick={() => { void saveNow(); }}>save</button>;',
        '}',
      ),
      'saving.ts': file(
        "import { save } from '@/actions/save';",
        '',
        'export async function saveNow(): Promise<number> {',
        '  return save(0, new FormData());',
        '}',
      ),
    },
    what: 'a module of no directive, which the browser’s code imports, calls it',
  },
  {
    database: '@/db#db',
    expected: loading('actions/find.ts', ran('orm.select()')),
    files: {
      ...drizzleBoard(
        ["import { find } from '@/actions/find';"],
        '',
        'export async function found(id: string) {',
        '  return find(id);',
        '}',
      ),
      'actions/find.ts': FINDING,
    },
    what: 'Drizzle: a helper calls a `use server` module that prepares a statement',
  },
  {
    database: '@/db#db',
    expected: loading('actions/find.operations.ts', ran('await orm.select()')),
    files: {
      ...drizzleBoard(
        ["import { rows } from '@/actions/find.operations';"],
        '',
        'export function first() {',
        '  return rows[0];',
        '}',
      ),
      'actions/find.operations.ts': file(
        "'use server';",
        '',
        "import { orm } from '@/db';",
        "import { projects } from '@/schema';",
        '',
        'export const rows = await orm.select().from(projects);',
        '',
        'export async function find(id: string) {',
        '  return rows.filter((row) => row.id === id);',
        '}',
      ),
    },
    what: 'Drizzle: a helper reads rows a registered module read as it loaded',
  },
  {
    expected: loading('actions/q.ts', ran('new QueryBuilder().select()')),
    files: {
      'actions/q.ts': QUERYING,
      'publication.ts': helping(IMPORT_Q, '  return q(id);'),
      'schema.ts': SCHEMA,
    },
    what: 'no database named: a helper refines, by a call, a builder made as a module loaded',
  },
  {
    expected: loading('actions/held.ts', ran('makeBase()', '@/queries')),
    files: {
      'actions/held.ts': HOLDING,
      'actions/quiet.ts': QUIET,
      'publication.ts': publication(
        ["import { held } from '@/actions/held';", "import { quiet } from '@/actions/quiet';"],
        '',
        'export async function helped() {',
        '  return (await quiet()) + (await held());',
        '}',
      ),
      'queries.ts': QUERIES,
      'schema.ts': SCHEMA,
    },
    what: 'no database named: a module past a second call makes a builder of one past the first',
  },
  {
    expected: calling(`\`${LAYOUT}\``, 'stamp', 'actions/clock.ts', HOLDS.clock),
    files: {
      'actions/clock.ts': CLOCK,
      'actions/index.ts': DEFAULT_MEMBER,
      [LAYOUT]: showing(["import stamp from '@/actions';"], 'await stamp()'),
    },
    what: 'a layout calls a default exported of a member of a module imported whole',
  },
  {
    expected: written('limits', 'limits.ts', 'actions/save.ts'),
    files: {
      'actions/save.ts': SAVE,
      'components/public-board.reactive.tsx': stateful(
        ["import { save } from '@/actions/save';", IMPORT_LIKE],
        '<LikeButton onPress={() => { void save(0, new FormData()); }} />',
      ),
      'like-button.tsx': LIKE_BUTTON,
      'limits.ts': LIMITS,
    },
    what: 'a function a browser part holds calls one that writes another module’s `Map`',
  },
];

/** What hands an operation on, or reads none: shared before the compile followed a call, and after. */
const HANDED: readonly Case[] = [
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      [LAYOUT]: formed([IMPORT_TRACK], "track.bind(null, 'x')"),
    },
    what: 'a layout gives the operation, bound, to a form',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      [LAYOUT]: formed(
        [IMPORT_BOTH],
        "children === null ? track.bind(null, 'x') : untrack.bind(null, 'x')",
      ),
    },
    what: 'either answer of a condition in a form’s action',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      [LAYOUT]: formed(
        ["import * as actions from '@/actions/track';"],
        "actions.track.bind(null, 'x')",
      ),
    },
    what: 'a member of the module imported whole, bound in a form’s action',
  },
  {
    expected: SHARED,
    files: {
      'actions/index.ts': file("export * as actions from './track';"),
      'actions/track.ts': TRACK,
      [LAYOUT]: formed(["import { actions } from '@/actions';"], "actions.track.bind(null, 'x')"),
    },
    what: 'a member of a module exported whole under a name, bound in a form’s action',
  },
  {
    expected: SHARED,
    files: {
      'actions/clock.ts': CLOCK,
      'actions/index.ts': file(
        "export { stamp } from './clock';",
        "export { plain } from './plain';",
      ),
      'actions/plain.ts': PLAIN,
      [LAYOUT]: showing(["import { actions } from '@/public';"], "await actions.plain('x')"),
      'public.ts': file("export * as actions from './actions';"),
    },
    what: 'a layout calls one of two operations of a module exported whole under a name',
  },
  {
    expected: SHARED,
    files: {
      'actions/clock.ts': CLOCK,
      'actions/index.ts': file(
        "import { stamp } from './clock';",
        '',
        'export default stamp as () => Promise<number>;',
      ),
      [LAYOUT]: formed(["import stamp from '@/actions';"], 'stamp'),
    },
    what: 'a default a module exports of an operation, past a cast, given to a form',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      [LAYOUT]: file(
        "import type { ReactNode } from 'react';",
        IMPORT_TRACK,
        '',
        'function Panel({ actions }: { actions: { track: (id: string) => Promise<number> } }) {',
        "  return <form action={actions.track.bind(null, 'x')}><button>go</button></form>;",
        '}',
        '',
        'export default function L({ children }: { children?: ReactNode }) {',
        '  return <section><Panel actions={{ track }} />{children}</section>;',
        '}',
      ),
    },
    what: 'an object of operations in an attribute of a component of its own',
  },
  {
    expected: SHARED,
    files: {
      'actions/plain.ts': file(
        "'use server';",
        '',
        'export async function plain(id: string): Promise<string> {',
        '  return id;',
        '}',
      ),
      'publication.ts': publication(
        ["import { plain } from '@/actions/plain';"],
        '',
        'export const ACTIONS = { plain };',
      ),
    },
    what: 'a helper holds an operation of no fact in an object',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      'publication.ts': publication(
        ["import type { track } from '@/actions/track';"],
        '',
        'export type Track = typeof track;',
      ),
    },
    what: 'an operation imported for its type alone',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      'publication.ts': publication(
        [IMPORT_BOTH],
        '',
        'export type Track = typeof track | typeof untrack;',
      ),
    },
    what: 'a value import read in a type alone',
  },
  {
    expected: SHARED,
    files: { 'actions/track.ts': TRACK, 'publication.ts': publication([IMPORT_TRACK]) },
    what: 'an import nothing reads',
  },
  {
    expected: SHARED,
    files: {
      'actions/index.ts': file("export * from './track';"),
      'actions/track.ts': TRACK,
      [LAYOUT]: formed(["import { track } from '@/barrel';"], "track.bind(null, 'x')"),
      'barrel.ts': file("import { track } from '@/actions';", '', 'export { track };'),
    },
    what: 'an operation two modules export again, given to a form',
  },
  {
    expected: SHARED,
    files: {
      'actions/index.ts': BARREL_OWN,
      'actions/track.ts': TRACK,
      [LAYOUT]: showing(["import { track } from '@/actions';"], "await track('x')"),
    },
    what: 'a layout calls a module’s own function, of a name a module it exports whole has',
  },
  {
    expected: SHARED,
    files: {
      'actions/clock.ts': CLOCK_TYPED,
      'actions/plain.ts': file(
        "'use server';",
        '',
        "export { type Stamp } from '@/actions/clock';",
        '',
        'export async function plain(id: string): Promise<string> {',
        '  return id;',
        '}',
      ),
      'publication.ts': helping("import { plain } from '@/actions/plain';", '  return plain(id);'),
    },
    what: 'a helper calls an operation whose module exports another’s type again',
  },
  {
    expected: SHARED,
    files: {
      'actions/clock.ts': CLOCK,
      'actions/index.ts': file(
        "export { stamp } from './clock';",
        "export { plain } from './plain';",
      ),
      'actions/outer.ts': file("'use server';", '', "export { plain } from '@/actions';"),
      'actions/plain.ts': PLAIN,
      'publication.ts': helping("import { plain } from '@/actions/outer';", '  return plain(id);'),
    },
    what: 'a helper calls what a `use server` module exports again of one of two a module has',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      [LAYOUT]: file(
        "import type { ReactNode } from 'react';",
        "import { Tracker } from '@/tracker';",
        '',
        'export default function L({ children }: { children?: ReactNode }) {',
        '  return <section><Tracker />{children}</section>;',
        '}',
      ),
      'tracker.tsx': file(
        "'use client';",
        '',
        IMPORT_TRACK,
        '',
        'export function Tracker() {',
        "  return <button onClick={() => { void track('x'); }}>track</button>;",
        '}',
      ),
    },
    what: 'a Client Component calls the operation in a button’s handler',
  },
  {
    expected: SHARED,
    files: {
      'actions/save.ts': SAVE,
      [LAYOUT]: SAVING,
      'limits.ts': LIMITS,
      'save-form.tsx': file(
        "'use client';",
        '',
        "import { useActionState } from 'react';",
        '',
        "import { save } from '@/actions/save';",
        '',
        'export function SaveForm() {',
        '  const [count, action] = useActionState(save, 0);',
        '  return <form action={action}><button>{count}</button></form>;',
        '}',
      ),
    },
    what: 'a Client Component hands the operation to `useActionState`',
  },
  {
    expected: SHARED,
    files: {
      'actions/save.ts': SAVE,
      [LAYOUT]: SAVING,
      'limits.ts': LIMITS,
      'save-form.tsx': file(
        "'use client';",
        '',
        "import { save } from '@/actions/save';",
        '',
        'function Button({ onPress }: { onPress: () => void }) {',
        '  return <button onClick={onPress}>save</button>;',
        '}',
        '',
        'export function SaveForm() {',
        '  return <Button onPress={() => { void save(0, new FormData()); }} />;',
        '}',
      ),
    },
    what: 'a Client Component calls it in a handler of a component of its own',
  },
  {
    database: '@/db#db',
    expected: SHARED,
    files: { ...drizzleBoard([]), 'actions/find.operations.ts': FINDING },
    what: 'Drizzle: a registered module prepares a statement the route imports none of',
  },
  {
    database: '@/db#db',
    expected: SHARED,
    files: {
      ...drizzleBoard([]),
      'actions/find.ts': FINDING_LATE,
      [GUARD]: guarding(IMPORT_FIND, '  await find(params.projectId);'),
    },
    what: 'Drizzle: a guard calls an operation whose module runs nothing as it loads',
  },
  {
    expected: SHARED,
    files: {
      'actions/clock.ts': CLOCK,
      'actions/index.ts': DEFAULT_MEMBER,
      [LAYOUT]: formed(["import stamp from '@/actions';"], 'stamp'),
    },
    what: 'a default exported of a member of a module imported whole, given to a form',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      'components/public-board.reactive.tsx': stateful(
        [IMPORT_TRACK, IMPORT_LIKE],
        '<LikeButton onPress={() => { void track(projectId); }} />',
      ),
      'like-button.tsx': LIKE_BUTTON,
    },
    what: 'a browser part calls it in a function it hands a Client Component',
  },
  {
    expected: SHARED,
    files: {
      'actions/who.ts': WHO,
      'components/public-board.reactive.tsx': stateful(
        ["import { who } from '@/actions/who';", IMPORT_LIKE],
        '<LikeButton onPress={like} />',
        { browser: ['  const like = () => { void who(); };'] },
      ),
      'like-button.tsx': LIKE_BUTTON,
    },
    what: 'a constant of a browser part holds a function that calls it',
  },
  {
    expected: SHARED,
    files: {
      'actions/save.ts': SAVE,
      'components/public-board.reactive.tsx': stateful(
        ["import { useActionState } from 'react';", "import { save } from '@/actions/save';"],
        '<form action={action}><button>{count}</button></form>',
        { browser: ['  const [count, action] = useActionState(save, 0);'] },
      ),
      'limits.ts': LIMITS,
    },
    what: 'the browser part of a component hands it to `useActionState`',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      [LAYOUT]: formed([IMPORT_TRACK], 'submit', [
        '  async function submit(form: FormData): Promise<void> {',
        "    'use server';",
        "    await track(String(form.get('id')));",
        '  }',
      ]),
    },
    what: 'a layout gives a form a function of its own that opens with `use server`',
  },
  {
    expected: SHARED,
    files: {
      'actions/track.ts': TRACK,
      [LAYOUT]: formed(
        [IMPORT_TRACK],
        "async (form: FormData) => { 'use server'; await track(String(form.get('id'))); }",
      ),
    },
    what: 'the function written in a form’s action opens with `use server`',
  },
];

describe('the compile’s judgement of a route whose code may call a `use server` module', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map((app) => removed(app)));
  });

  /** The compile of the fixture with `files` over it, of the database `database`, and its app. */
  async function compiledOf(files: Readonly<Record<string, string>>, database?: string) {
    const app = await application(files);
    apps.push(app);
    const compiled = compileApp({
      api,
      appDir: app.appDir,
      ...(database !== undefined && { database }),
      outDir: app.out,
      shells: false,
      srcDir: app.src,
    });
    return { app, compiled };
  }

  /** What the compile refuses of the fixture with `files` over it. */
  async function refusalsOf(files: Readonly<Record<string, string>>): Promise<readonly string[]> {
    const { compiled } = await compiledOf(files);
    return compiled.refusals.map((refusal) => refusal.message);
  }

  /** The compile's manifest of the fixture with `files` over it, of the database `database`. */
  async function manifestOf(
    files: Readonly<Record<string, string>>,
    database?: string,
  ): Promise<{
    readonly middleware: readonly MiddlewareRegistration[];
    readonly routes: readonly RouteRegistration[];
  }> {
    const { app, compiled } = await compiledOf(files, database);

    expect(compiled.refusals.map((refusal) => refusal.message)).toStrictEqual([]);

    return JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly middleware: readonly MiddlewareRegistration[];
      readonly routes: readonly RouteRegistration[];
    };
  }

  /** The board's registration, of the fixture with `files` over it. */
  async function boardOf(
    files: Readonly<Record<string, string>>,
    database?: string,
  ): Promise<RouteRegistration | undefined> {
    const manifest = await manifestOf(files, database);
    return manifest.routes.find((each) => each.route === ROUTE);
  }

  it.each(CALLED)('judges no route shared where $what', async ({ database, expected, files }) => {
    const route = await boardOf(files, database);

    expect({ private: route?.private, shared: route?.shared }).toStrictEqual({
      private: expected.private,
      shared: false,
    });
  });

  it.each(HANDED)('shares the route where $what', async ({ database, expected, files }) => {
    await expect(boardOf(files, database)).resolves.toMatchObject(expected);
  });

  it.each([
    {
      expected: guardCalling('stamp', 'actions/clock.ts', HOLDS.clock),
      files: {
        'actions/clock.ts': CLOCK,
        [GUARD]: guarding("import { stamp } from '@/actions/clock';", '  await stamp();'),
      },
      what: 'that reads the clock',
    },
    {
      expected: guardCalling('who', 'actions/who.ts', HOLDS.identity),
      files: {
        'actions/who.ts': WHO,
        [GUARD]: guarding("import { who } from '@/actions/who';", '  await who();'),
      },
      what: 'that reads the identity',
    },
  ])(
    'judges no route shared whose guard calls an operation $what, and leaves what the registration says of the guard’s identity',
    async ({ expected, files }) => {
      const manifest = await manifestOf(files);
      const route = manifest.routes.find((each) => each.route === ROUTE);

      expect({ private: route?.private, shared: route?.shared }).toStrictEqual({
        private: expected.private,
        shared: false,
      });
      expect(manifest.middleware.find((each) => each.id === 'boards/[projectId]')).toStrictEqual({
        envelope: false,
        guard: true,
        id: 'boards/[projectId]',
        identity: false,
      });
    },
  );

  it.each([
    { from: '@/actions/clock', what: 'of its own module' },
    { from: '@/actions', what: 'of a module that exports it again' },
  ])(
    'takes no middleware that reads an operation’s import $what outside its guard',
    async ({ from }) => {
      const imported = `import { stamp } from '${from}';`;
      const files = {
        'actions/clock.ts': CLOCK,
        'actions/index.ts': file("export { stamp } from './clock';"),
      };
      const after = enveloping(
        imported,
        [],
        ["  response.headers.set('x-at', String(await stamp()));"],
      );
      const before = enveloping(
        imported,
        ["  const at = String(request.headers.get('x-id')) + String(await stamp());"],
        ["  response.headers.set('x-at', at);"],
      );

      await expect(refusalsOf({ ...files, [GUARD]: after })).resolves.toStrictEqual([
        expect.stringContaining("After `next`, the middleware reads `stamp`, which is the guard's"),
      ]);
      await expect(refusalsOf({ ...files, [GUARD]: before })).resolves.toStrictEqual([
        expect.stringContaining('Where it reads `request`, the guard'),
      ]);
    },
  );

  it('reads a guard’s calls of its statements alone: an operations module the envelope loads by `require` is the host’s call, and a guard may load none so', async () => {
    const stamped = "(require('@/actions/clock') as { stamp: () => Promise<number> }).stamp()";
    const hosted = file(
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      "import { requirePublishedProject } from '@/publication';",
      '',
      'export default (async ({ params, request }, next) => {',
      `  const at = String(request.headers.get('x-id')) + String(await ${stamped});`,
      '  await requirePublishedProject(params.projectId);',
      '  const response = await next();',
      "  response.headers.set('x-at', at);",
      '  return response;',
      '}) satisfies RouteMiddleware<{ projectId: string }>;',
    );
    const host = await manifestOf({ 'actions/clock.ts': CLOCK, [GUARD]: hosted });

    expect(host.routes.find((each) => each.route === ROUTE)).toMatchObject(SHARED);
    expect(host.middleware.find((each) => each.id === 'boards/[projectId]')).toStrictEqual({
      envelope: true,
      guard: true,
      id: 'boards/[projectId]',
      identity: false,
    });

    const guarded = guarding('', `  await ${stamped};`);

    await expect(
      refusalsOf({ 'actions/clock.ts': CLOCK, [GUARD]: guarded }),
    ).resolves.toStrictEqual([expect.stringContaining("`require` is CommonJS's")]);
  });
});
