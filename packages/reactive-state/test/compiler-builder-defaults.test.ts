import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { compileApp, openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
// This suite lays a hub of two Drizzle tables of its own over the fixture's application of D1
// (`reactiveDb` of a Drizzle schema of SQLite's tables).
import { type Application, application, output, removed } from './fixtures/application.ts';
import { file, HUB } from './fixtures/drizzle-hub.ts';

/** Each case compiles a whole application: past the default, as a loaded machine takes them. */
vi.setConfig({ testTimeout: 60_000 });

/**
 * Whether a route that reads the tables of a schema whose column builders make a value on a write
 * — the functions handed to a builder's `$defaultFn`, `$default`, `$onUpdate` and `$onUpdateFn` —
 * may be shared: such a function runs on an insert or an update alone, never as a page renders, so
 * the check of what is untracked does not read its body. What it writes outside its own locals is
 * a write between calls, and the rest of the module, and a method of that name of anything but a
 * column builder of Drizzle's, are read as any code is.
 */

/** The board's root and route, a hub's route, and what the registration of a shared route holds. */
const ROOT = 'components/public-board';
const ROUTE = '/boards/[projectId]';
const HUB_ROUTE = '/teams/[projectId]/hub';
const SHARED: Partial<RouteRegistration> = { shared: true };

/** The hub's shell: its contents, a child every viewer shares, and the props it is handed. */
const SHELL = { child: 'components/hub-contents', props: { projectId: 'projectId' } } as const;

/** The hub's contents, which read the board's tables through Drizzle. */
const CONTENTS = 'components/board-contents';

/** What the compile writes of every route, and whether one rendering of a component is every viewer's. */
interface Manifest {
  readonly components: Readonly<
    Record<string, { readonly shareable?: boolean; readonly unshared?: string }>
  >;
  readonly routes: readonly RouteRegistration[];
}

/** The methods of a column builder whose function runs on a write. */
const METHODS = ['$defaultFn', '$default', '$onUpdate', '$onUpdateFn'] as const;

/** A dialect's module of builders, and the columns and the table its schema writes. */
interface Dialect {
  /** Its module of builders. */
  readonly core: string;
  /** The import of its builders. */
  readonly imported: string;
  /** A column of a flag. */
  readonly flag: string;
  /** A column of a number as large as the clock's. */
  readonly stamp: string;
  /** A column of a fraction. */
  readonly fraction: string;
  /** Its table's maker. */
  readonly table: string;
}

const SQLITE: Dialect = {
  core: 'drizzle-orm/sqlite-core',
  flag: "integer({ mode: 'boolean' })",
  fraction: 'real()',
  imported: "import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';",
  stamp: 'integer()',
  table: 'sqliteTable',
};

const POSTGRES: Dialect = {
  core: 'drizzle-orm/pg-core',
  flag: 'boolean()',
  fraction: 'doublePrecision()',
  imported:
    "import { bigint, boolean, doublePrecision, pgTable, text } from 'drizzle-orm/pg-core';",
  stamp: "bigint({ mode: 'number' })",
  table: 'pgTable',
};

/** What a case writes into the schema beside its tables. */
interface Parts {
  /** The dialect of its builders. */
  readonly dialect?: Dialect;
  /** The imports beside the dialect's. */
  readonly imports?: readonly string[];
  /** The statements before its tables. */
  readonly before?: readonly string[];
  /** The columns of the to-dos' table beside the fixture's. */
  readonly columns?: readonly string[];
  /** The statements after its tables. */
  readonly after?: readonly string[];
}

/** The board's schema, of the fixture's tables and what `parts` writes beside them. */
function schemaOf({
  after = [],
  before = [],
  columns = [],
  dialect = SQLITE,
  imports = [],
}: Parts): string {
  return file(
    dialect.imported,
    ...imports,
    '',
    ...before,
    '',
    `export const projects = ${dialect.table}('projects', {`,
    '  id: text().primaryKey(),',
    '  title: text().notNull(),',
    `  published: ${dialect.flag}.notNull().default(false),`,
    '});',
    '',
    `export const todos = ${dialect.table}('todos', {`,
    '  id: text().primaryKey(),',
    "  projectId: text('project_id').notNull(),",
    '  title: text().notNull(),',
    `  completed: ${dialect.flag}.notNull().default(false),`,
    ...columns.map((column) => `  ${column}`),
    '});',
    '',
    ...after,
  );
}

/** The columns of the to-dos that make, by `method`, an id, a time and a chance of `dialect`'s. */
function makingOf(method: string, dialect: Dialect): readonly string[] {
  return [
    `token: text().${method}(() => crypto.randomUUID()),`,
    `stamp: ${dialect.stamp}.${method}(() => Date.now()),`,
    `rank: ${dialect.fraction}.${method}(() => Math.random()),`,
  ];
}

/** Why a route is the request's whose root reads `name`, an input nothing tracks. */
function untracked(name: string): Partial<RouteRegistration> {
  return { private: `\`${ROOT}\` reads \`${name}\`, an input nothing tracks`, shared: false };
}

/** A case of a schema, by what it writes, and what the board's registration holds of it. */
interface Case {
  readonly what: string;
  readonly parts: Parts;
  readonly files?: Readonly<Record<string, string>>;
  readonly judged: Partial<RouteRegistration>;
}

/** The forms beside the four methods' that leave the board shared. */
const SHARING: readonly Case[] = [
  {
    judged: SHARED,
    parts: {
      columns: ['token: core.text().$defaultFn(() => crypto.randomUUID()),'],
      imports: ["import * as core from 'drizzle-orm/sqlite-core';"],
    },
    what: 'a builder of the whole of the module imported',
  },
  {
    judged: SHARED,
    parts: {
      columns: ['token: column().$defaultFn(() => crypto.randomUUID()),'],
      imports: ["import { text as column } from 'drizzle-orm/sqlite-core';"],
    },
    what: 'a builder imported by another name',
  },
  {
    judged: SHARED,
    parts: { columns: ["token: text()['$defaultFn'](() => crypto.randomUUID()),"] },
    what: 'a method named by text in brackets',
  },
  {
    judged: SHARED,
    parts: {
      columns: ['token: text().$defaultFn(function () {', '  return crypto.randomUUID();', '}),'],
    },
    what: 'a function expression',
  },
  {
    judged: SHARED,
    parts: { columns: ['token: text().$defaultFn((() => crypto.randomUUID()) as () => string),'] },
    what: 'a function in a cast',
  },
  {
    judged: SHARED,
    parts: {
      columns: [
        'token: text().$defaultFn(() => {',
        '  const parts: number[] = [];',
        '  parts.push(Date.now(), Math.random());',
        "  return parts.join('-');",
        '}),',
      ],
    },
    what: 'a function that writes its own locals alone',
  },
  {
    judged: SHARED,
    parts: {
      before: ["const createdAt = () => integer('created_at').$defaultFn(() => Date.now());"],
      columns: ['createdAt: createdAt(),'],
    },
    what: 'a column a function of the schema’s own makes',
  },
];

/** What stays read of a schema whose columns make their values on a write, and keeps the board the request's. */
const READ: readonly Case[] = [
  {
    judged: untracked('Date'),
    parts: {
      after: ['export const LOADED = Date.now();'],
      columns: ['token: text().$defaultFn(() => crypto.randomUUID()),'],
    },
    what: 'the clock read at the module’s top level',
  },
  {
    judged: untracked('Date'),
    parts: {
      columns: [
        `token: text(\`token_\${String(Date.now())}\`).$defaultFn(() => crypto.randomUUID()),`,
      ],
    },
    what: 'the clock read in what the builder is made of',
  },
  {
    judged: untracked('Date'),
    parts: { columns: ["token: text().$defaultFn(() => 'token', () => Date.now()),"] },
    what: 'the clock read by a function the call hands after the first',
  },
  {
    judged: untracked('crypto'),
    parts: {
      before: ['function newId(): string {', '  return crypto.randomUUID();', '}'],
      columns: ['token: text().$defaultFn(newId),'],
    },
    what: 'a function of the module’s own handed by its name',
  },
  {
    judged: untracked('crypto'),
    parts: {
      before: ['const newId = (): string => crypto.randomUUID();'],
      columns: ['token: text().$defaultFn(() => newId()),'],
    },
    what: 'a function of the module’s own that the function calls',
  },
  {
    judged: untracked('crypto'),
    parts: {
      before: [
        'class Defaults {',
        '  $defaultFn(make: () => string): string {',
        '    return make();',
        '  }',
        '}',
        '',
        'export const FIRST = new Defaults().$defaultFn(() => crypto.randomUUID());',
      ],
    },
    what: 'a method of that name of the application’s own class',
  },
  {
    judged: untracked('Date'),
    parts: {
      before: [
        'const defaults = { $onUpdate: (make: () => number): number => make() };',
        '',
        'export const FIRST = defaults.$onUpdate(() => Date.now());',
      ],
    },
    what: 'a method of that name of the application’s own object',
  },
  {
    files: {
      'ids.ts': file('export const ids = { $defaultFn: (make: () => string): string => make() };'),
    },
    judged: untracked('crypto'),
    parts: {
      after: ['export const FIRST = ids.$defaultFn(() => crypto.randomUUID());'],
      imports: ["import { ids } from '@/ids';"],
    },
    what: 'a method of that name of an object another module of the application’s exports',
  },
  {
    judged: untracked('Date'),
    parts: {
      columns: [
        "ownerId: text('owner_id').references(() => (Date.now() > 0 ? projects.id : projects.id)),",
      ],
    },
    what: 'a function a column builder’s other method is handed, `references`',
  },
];

describe('the compile’s judgement of a route whose schema’s columns make their values on a write', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const each of apps) {
      await removed(each);
    }
  });

  /** What the compile writes of every route and component, of the hub's files changed by `files`. */
  async function manifestOf(files: Readonly<Record<string, string>>): Promise<Manifest> {
    const app = await application({ ...HUB, ...files });
    apps.push(app);
    const compiled = compileApp({
      api,
      appDir: app.appDir,
      database: '@/db#db',
      outDir: app.out,
      srcDir: app.src,
    });

    expect(compiled.refusals).toStrictEqual([]);

    return JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
  }

  /** The board's registration, of a schema of `parts` and the files `files` beside it. */
  async function boardOf(
    parts: Parts,
    files: Readonly<Record<string, string>> = {},
  ): Promise<RouteRegistration | undefined> {
    const { routes } = await manifestOf({ ...files, 'schema.ts': schemaOf(parts) });
    return routes.find((each) => each.route === ROUTE);
  }

  describe('the four methods of a column builder of Drizzle’s', () => {
    it.each(
      METHODS.flatMap((method) => [SQLITE, POSTGRES].map((dialect) => ({ dialect, method }))),
    )(
      'shares the board whose columns of `$dialect.core` make by `$method` an id of `crypto`, a time of `Date.now()`, a chance of `Math.random()`',
      async ({ dialect, method }) => {
        await expect(
          boardOf({ columns: makingOf(method, dialect), dialect }),
        ).resolves.toMatchObject(SHARED);
      },
    );
  });

  describe('the forms beside them', () => {
    it.each(SHARING)('shares the board of $what', async ({ files, judged, parts }) => {
      await expect(boardOf(parts, files)).resolves.toMatchObject(judged);
    });
  });

  describe('what stays read', () => {
    it.each(READ)('shares no board of $what', async ({ files, judged, parts }) => {
      await expect(boardOf(parts, files)).resolves.toMatchObject(judged);
    });
  });

  // What Next.js renders reads such a function as any of the module's code, as before; a builder is
  // a library to it too, said after what nothing tracks.
  describe('what Next.js renders', () => {
    it('shares no document of a route whose layout imports a table of such a schema, which reads `crypto` to it', async () => {
      const layout = file(
        "import type { ReactNode } from 'react';",
        '',
        "import { todos } from '@/schema';",
        '',
        'export default function L({ children }: { children?: ReactNode }) {',
        '  return <section data-title={todos.title.name}>{children}</section>;',
        '}',
      );

      await expect(
        boardOf(
          { columns: ['token: text().$defaultFn(() => crypto.randomUUID()),'] },
          { 'app/boards/layout.tsx': layout },
        ),
      ).resolves.toMatchObject({
        private: '`app/boards/layout.tsx` reads `crypto`, an input nothing tracks',
        shared: false,
      });
    });
  });

  describe('a shell’s judgement', () => {
    it('grants the hub its shell, its contents a child every viewer shares, and shares the board, of a schema whose column makes its value by `$defaultFn` of `crypto`', async () => {
      const { components, routes } = await manifestOf({
        'schema.ts': schemaOf({
          columns: ['token: text().$defaultFn(() => crypto.randomUUID()),'],
        }),
      });
      const hub = routes.find((each) => each.route === HUB_ROUTE);

      expect(hub?.unshelled).toBeUndefined();
      expect(hub?.shell).toStrictEqual(SHELL);
      expect(components[CONTENTS]).toMatchObject({ shareable: true });
      expect(routes.find((each) => each.route === ROUTE)).toMatchObject(SHARED);
    });
  });
});
