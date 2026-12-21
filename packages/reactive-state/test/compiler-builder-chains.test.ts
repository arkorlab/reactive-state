import { describe, expect, it } from 'vitest';

import { source } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { actionsOf, judgedOf } from './support/drizzle-client-formals.ts';
import { COMPILE_MS, edited, lines, PUBLICATION, SHELL } from './support/shell-helper-fixture.ts';

/**
 * What a builder made by a chain of its own methods, and a constant of what a builder made by its
 * name: `sqliteView('open_todos').as(…)`, `integer('created_at').notNull()`,
 * `` sql`…`.mapWith(Number) ``, `const listed = todos`, `const { projects, todos } = schema`.
 * Each is what a builder made, as one call of it is (the package README, "What a builder made is no
 * state"): no state its module holds to a shared child and a shell, where each step is a method of
 * a builder's own that answers a builder's value (`drizzle-chains.ts`). A step of another method —
 * `toQuery`, a plain object; one of the language's, `slice`, `map` — answers what may be the
 * module's own to write, as do an object and a list of builders' values, `const timestamps = { … }`
 * and `const STATUSES = [...] as const`, and the rest a pattern takes of the schema's whole: each
 * stays the module's state. Code that writes what such a constant holds writes it still. One rule of
 * module state, so each case reads all three judgements: the board's shared view, `board-contents`'
 * shared child and the hub's shell, over the D1 fixture (`application()`, of `reactiveDb` of a
 * Drizzle schema of SQLite's tables).
 */

/** An import of SQLite's view's builder. */
const VIEWS = "import { sqliteView } from 'drizzle-orm/sqlite-core';";

/** The schema's import of Drizzle's `sql`. */
const SQL = "import { sql } from 'drizzle-orm';";

/** The last column of the schema's `todos`, which a case writes more columns after. */
const ESTIMATE = 'estimate: integer().notNull(),';

/** The declaration of the schema's `projects`, which a case declares a constant before. */
const PROJECTS_TABLE = 'export const projects = sqliteTable(';

/** The schema importing `imports` before its own imports, with `declared` after it. */
async function schemaWith(
  imports: readonly string[],
  ...declared: readonly string[]
): Promise<string> {
  return lines(...imports, await source('schema.ts'), ...declared);
}

/** The schema with `column` after the last of `todos`' columns, and `declared` before `projects`. */
async function schemaOf(column: string, declared: string): Promise<string> {
  return edited(await source('schema.ts'), [
    [ESTIMATE, `${ESTIMATE}\n    ${column}`],
    [PROJECTS_TABLE, `${declared}\n\n${PROJECTS_TABLE}`],
  ]);
}

/** An import of Drizzle's `relations`. */
const RELATIONS = "import { relations } from 'drizzle-orm';";

/** The relations of the schema's to-dos, of `one`, and of its projects, of `many`. */
const ONE =
  'export const todoRelations = relations(todos, ({ one }) => ({ project: one(projects, { fields: [todos.projectId], references: [projects.id] }) }));';
const MANY =
  'export const projectRelations = relations(projects, ({ many }) => ({ todos: many(todos) }));';

/** The board's contents' check of the project it reads, which a case calls after. */
const FORBIDDEN = '  if (project === undefined) forbidden();';

/** The board's guard, its import of the schema, and its answer, which a case calls before. */
const GUARD = 'publication.ts';
const GUARD_IMPORT = "import { projects } from '@/schema';";
const GUARD_RETURN = '  return { id: project.id, title: project.title };';

/** The module of the board's tables, which the board's contents import beside the schema. */
const HELD = 'board-tables.ts';

/** The board's contents. */
const CONTENTS = 'components/board-contents.reactive.tsx';

/** How the board's contents import the schema's tables. */
const CONTENTS_IMPORT = "import { projects, todos as todoTable } from '@/schema';";

/** How the board's contents import Drizzle's functions. */
const CONTENTS_DRIZZLE = "import { asc, count, eq, sql } from 'drizzle-orm';";

/** What the board's contents count the open to-dos by. */
const REMAINING_COUNT = `remaining: sql<number>\`count(*) FILTER (WHERE \${todoTable.completed} = 0)\`,`;

/** The fragment the board's tables count the open to-dos by. */
const REMAINING_SQL = `sql<number>\`count(*) FILTER (WHERE \${todos.completed} = 0)\``;

/** The board's contents, importing `names` of the board's tables beside the schema's, with `swaps`. */
async function holding(
  names: string,
  swaps: readonly (readonly [string, string])[] = [],
): Promise<string> {
  return edited(await source(CONTENTS), [
    [CONTENTS_IMPORT, lines(CONTENTS_IMPORT, `import { ${names} } from '@/board-tables';`)],
    ...swaps,
  ]);
}

/** The board's contents counting the open to-dos by `REMAINING` of the board's tables. */
async function countingRemaining(): Promise<string> {
  return holding('REMAINING', [
    [REMAINING_COUNT, 'remaining: REMAINING,'],
    [CONTENTS_DRIZZLE, "import { asc, count, eq } from 'drizzle-orm';"],
  ]);
}

/** The board's contents listing the to-dos of `listed` of the board's tables. */
async function listingListed(): Promise<string> {
  return holding('listed', [
    [
      '.from(todoTable)\n    .where(eq(todoTable.projectId, projectId))\n    .orderBy',
      '.from(listed)\n    .where(eq(todoTable.projectId, projectId))\n    .orderBy',
    ],
  ]);
}

/** The board, its contents and the hub's shell, each as the fixture keeps it. */
const KEPT = {
  board: { private: undefined, shared: true },
  contents: true,
  hub: { shell: SHELL, unshelled: undefined },
};

/** The board kept, and its contents and the hub's shell lost to the schema's `name`, its state. */
function stateOf(name: string): Record<string, unknown> {
  const state = `reaches \`${name}\` of \`schema.ts\`, a module's state`;
  return {
    board: { private: undefined, shared: true },
    contents: expect.stringContaining(state),
    hub: { shell: undefined, unshelled: expect.stringContaining(state) },
  };
}

describe("the compile of a chain of a builder's own methods", { timeout: COMPILE_MS }, () => {
  const judged = judgedOf(compilerApplications());

  describe("a chain of a builder's own methods", () => {
    it("keeps the board, its contents and the hub's shell over a schema of a view a view's builder made", async () => {
      const schema = await schemaWith(
        ["import { eq } from 'drizzle-orm';", VIEWS],
        "export const openTodos = sqliteView('open_todos').as((qb) => qb.select().from(todos).where(eq(todos.completed, false)));",
      );

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(KEPT);
    });

    it('keeps all three over a schema of a view that exists, of the columns it declares', async () => {
      const schema = await schemaWith(
        [VIEWS],
        "export const openTodos = sqliteView('open_todos', { id: text().primaryKey(), title: text().notNull() }).existing();",
      );

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(KEPT);
    });

    it("keeps all three over a schema of a column's builder a constant holds of its modifier", async () => {
      const schema = await schemaOf(
        'createdAt,',
        "const createdAt = integer('created_at').notNull();",
      );

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(KEPT);
    });

    it('keeps all three where a module the contents import holds a fragment of its decoder', async () => {
      const held = lines(
        SQL,
        "import { todos } from '@/schema';",
        '',
        `export const REMAINING = ${REMAINING_SQL}.mapWith(Number);`,
      );

      await expect(
        judged({ [CONTENTS]: await countingRemaining(), [HELD]: held }),
      ).resolves.toMatchObject(KEPT);
    });

    it("keeps all three where a module the contents import holds a fragment of a constant's, of its decoder", async () => {
      const held = lines(
        SQL,
        "import { todos } from '@/schema';",
        '',
        `const REMAINING_SQL = ${REMAINING_SQL};`,
        'export const REMAINING = REMAINING_SQL.mapWith(Number);',
      );

      await expect(
        judged({ [CONTENTS]: await countingRemaining(), [HELD]: held }),
      ).resolves.toMatchObject(KEPT);
    });

    it("keeps all three where a module the contents import holds a fragment of a constant's, of a decoder written in place", async () => {
      const held = lines(
        SQL,
        "import { todos } from '@/schema';",
        '',
        `const REMAINING_SQL = ${REMAINING_SQL};`,
        'export const REMAINING = REMAINING_SQL.mapWith((value) => Number(value));',
      );

      await expect(
        judged({ [CONTENTS]: await countingRemaining(), [HELD]: held }),
      ).resolves.toMatchObject(KEPT);
    });

    it("keeps all three over a schema of a PostgreSQL view of its options' builder", async () => {
      const schema = await schemaWith(
        ["import { pgTable, pgView, text as pgText } from 'drizzle-orm/pg-core';"],
        "export const audit = pgTable('audit', { id: pgText().primaryKey() });",
        "export const auditView = pgView('audit_view').with({ securityBarrier: true }).as((qb) => qb.select().from(audit));",
      );

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(KEPT);
    });

    it("keeps all three over a schema of a view a PostgreSQL schema's `view` made", async () => {
      const schema = await schemaWith(
        ["import { pgSchema, text as pgText } from 'drizzle-orm/pg-core';"],
        "const app = pgSchema('app');",
        "export const audit = app.table('audit', { id: pgText().primaryKey() });",
        "export const auditView = app.view('audit_view').as((qb) => qb.select().from(audit));",
      );

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(KEPT);
    });
  });

  describe('a constant of a built name', () => {
    it('keeps all three where a module the contents import holds a table by another name', async () => {
      const held = lines("import { todos } from '@/schema';", '', 'export const listed = todos;');

      await expect(
        judged({ [CONTENTS]: await listingListed(), [HELD]: held }),
      ).resolves.toMatchObject(KEPT);
    });

    it("keeps all three where a module the contents import takes the schema's whole apart", async () => {
      const held = lines(
        "import * as schema from '@/schema';",
        '',
        'export const { projects, todos } = schema;',
      );
      const contents = edited(await source(CONTENTS), [
        [CONTENTS_IMPORT, "import { projects, todos as todoTable } from '@/board-tables';"],
      ]);

      await expect(judged({ [CONTENTS]: contents, [HELD]: held })).resolves.toMatchObject(KEPT);
    });

    it('keeps all three over a schema of columns a function of its own makes, spread into a table (a pin)', async () => {
      const schema = await schemaOf(
        '...timestamps(),',
        lines(
          'const timestamps = () => ({',
          "  createdAt: integer('created_at').notNull(),",
          "  updatedAt: integer('updated_at'),",
          '});',
        ),
      );

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(KEPT);
    });
  });

  describe('the relations of tables made with a function', () => {
    it("keeps the board, its contents and the hub's shell over a schema of its tables' relations", async () => {
      const schema = await schemaWith([RELATIONS], ONE, MANY);

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(KEPT);
    });

    it('keeps all three where a module the contents import holds the relations of the schema’s tables', async () => {
      const held = lines(RELATIONS, "import { projects, todos } from '@/schema';", '', ONE, MANY);
      const contents = await holding('todoRelations', [
        [FORBIDDEN, `${FORBIDDEN}\n  void todoRelations;`],
      ]);

      await expect(judged({ [CONTENTS]: contents, [HELD]: held })).resolves.toMatchObject(KEPT);
    });
  });

  describe('what stays kept beside the relations of the schema’s tables (pins)', () => {
    // A timer's is the rule's row alone (`closed-kept.test.ts`): a component that reaches a module
    // that calls one as it loads reads `setTimeout`, which nothing tracks, whatever it is handed.
    it.each([
      ['a function handed to a helper', 'withCache(viewerName);', 'viewerName'],
      [
        'functions a list holds, by its `forEach`',
        'const FNS = [viewerName];\nFNS.forEach(withCache);',
        'FNS',
      ],
      [
        'a function a promise’s `then` hands one written there that gives it a member',
        'void Promise.resolve(viewerName).then((fn: any) => { fn.cache = new Map(); });',
        'viewerName',
      ],
      [
        'a function the relations give a member',
        'export const ownRelations = relations(todos, () => { (viewerName as any).cache = new Map(); return {}; });',
        'viewerName',
      ],
    ])('refuses all three of %s as the module loads', async (_what, statement, name) => {
      const held = lines(
        RELATIONS,
        "import { projects, todos } from '@/schema';",
        '',
        'function withCache(fn: any) { fn.cache = new Map(); }',
        'export function viewerName(id: string) { return id; }',
        statement,
        ONE,
      );
      const reading = "import { viewerName } from '@/board-tables';";
      const files = {
        [CONTENTS]: await holding('viewerName', [
          [FORBIDDEN, `${FORBIDDEN}\n  viewerName(projectId);`],
        ]),
        [GUARD]: edited(await source(GUARD), [
          [GUARD_IMPORT, `${GUARD_IMPORT}\n${reading}`],
          [GUARD_RETURN, `  viewerName(projectId);\n${GUARD_RETURN}`],
        ]),
        [HELD]: held,
      };
      const kept = `reaches \`${name}\` of \`${HELD}\``;

      await expect(judged(files)).resolves.toMatchObject({
        board: { private: expect.stringContaining(kept), shared: false },
        contents: expect.stringContaining(kept),
        hub: { shell: undefined, unshelled: expect.stringContaining(kept) },
      });
    });
  });

  describe("what stays the module's state", () => {
    it('refuses the contents and the shell over a schema of an object of columns spread into a table', async () => {
      const schema = await schemaOf(
        '...timestamps,',
        lines(
          'const timestamps = {',
          "  createdAt: integer('created_at').notNull(),",
          "  updatedAt: integer('updated_at'),",
          '};',
        ),
      );

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(stateOf('timestamps'));
    });

    it("refuses the contents and the shell over a schema of a list of an enumeration's values", async () => {
      const schema = await schemaOf(
        'status: text({ enum: STATUSES }).notNull(),',
        "export const STATUSES = ['open', 'done'] as const;",
      );

      await expect(judged({ 'schema.ts': schema })).resolves.toMatchObject(stateOf('STATUSES'));
    });
  });

  describe('what stays refused', () => {
    it("refuses all three where an action calls a modifier of a column's builder the schema holds", async () => {
      const files = {
        [PUBLICATION]: await actionsOf('', 'void createdAt.default(0);', [
          "import { createdAt } from '@/schema';",
        ]),
        'schema.ts': await schemaOf(
          'createdAt,',
          "export const createdAt = integer('created_at').notNull();",
        ),
      };
      const written = `reaches \`createdAt\` of \`schema.ts\`, which \`${PUBLICATION}\` writes between calls`;

      await expect(judged(files)).resolves.toMatchObject({
        board: { shared: false },
        contents: expect.stringContaining(written),
        hub: { shell: undefined, unshelled: expect.stringContaining(written) },
      });
    });
  });
});
