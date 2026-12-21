import { describe, expect, it } from 'vitest';

import { source } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { judgedOf } from './support/drizzle-client-formals.ts';
import { COMPILE_MS, edited, lines, SHELL } from './support/shell-helper-fixture.ts';

/**
 * An ordinary schema of Drizzle's, each form alone and together, over the D1 fixture's application
 * (`application()`, of `reactiveDb` of a Drizzle schema of SQLite's tables, whose tables are made
 * with a function, of their indexes and checks): `relations(…)` of `one` and `many`, in a module of
 * their own, over the schema's whole and over a whole another module exports again by a name; a
 * table's composite key, foreign key, indexes and check, as a list and as an object; a column's
 * reference, `$defaultFn`, `$onUpdate` and `$type`; tables a table's maker made, and their
 * relations; a view; and Drizzle's relational query in what a route reads. What a builder made is
 * no state, whatever function it was made with, and a builder's call writes nothing it is handed
 * (the package README, "What a builder made is no state"; `closed-kept-handed.ts`): each keeps the
 * board's view shared, `board-contents` a shared child and the hub's shell — the schema's own
 * relations of `one` and `many` together are `compiler-builder-chains.test.ts`'. The board's guard
 * and the contents read a module of the case's (`zz/probe.ts`), and the schema and the database's
 * module are the case's where it says so. A function of the application's handed a table as a
 * module loads keeps nothing either, whatever function the table was made with: a known limit, as
 * the rule follows no call (`mark(projects)` of one that writes `table.last`). Of an object or a
 * list a module writes of builders' values alone, a module's object of columns the client of a
 * transaction selects, and what a pattern takes of what `getTableColumns` answers, the board's view is shared, where its contents and the hub's shell
 * still reach a module's state (`STATE_FORMS`); what stays kept beside them, and a table a function
 * of the application's makes, refuse all three (`KEPT_FORMS`); and an object or a list the schema
 * exports is handed whole to the framework by the database's module (`EXPORTED`).
 */

/** The board's guard and contents, which read `probe` of the case's module. */
const GUARD = 'publication.ts';
const CONTENTS = 'components/board-contents.reactive.tsx';

/** The board, its contents and the hub's shell, each as the fixture keeps it. */
const KEPT = {
  board: { private: undefined, shared: true },
  contents: true,
  hub: { shell: SHELL, unshelled: undefined },
};

const RELATIONS = "import { relations } from 'drizzle-orm';";
const EQ = "import { eq } from 'drizzle-orm';";
const CORE =
  "import { foreignKey, primaryKey, sqliteTableCreator, sqliteView } from 'drizzle-orm/sqlite-core';";
const TABLES = "import { projects, todos } from '@/schema';";
const SQL = "import { sql } from 'drizzle-orm';";
const COLUMNS = "import { integer, text } from 'drizzle-orm/sqlite-core';";

/** The relations of the schema's to-dos, of `one`, and of its projects, of `many`. */
const ONE =
  'export const todoRelations = relations(todos, ({ one }) => ({ project: one(projects, { fields: [todos.projectId], references: [projects.id] }) }));';
const MANY =
  'export const projectRelations = relations(projects, ({ many }) => ({ todos: many(todos) }));';

/** What the case's module reads of nothing. */
const NOTHING = 'export async function probe(id: string) { return id; }';

/** What the case's module reads of the relations it holds. */
const READS_RELATIONS =
  'export async function probe(id: string) { return todoRelations && projectRelations ? id : id; }';

/** The case's module of `declared`, reading the `rel` it declares. */
function probing(...declared: readonly string[]): string {
  return lines(...declared, 'export async function probe(id: string) { return rel ? id : id; }');
}

/** A table of keys, indexes and a check, its third argument as `of` writes what it makes. */
function tagsOf(of: (...made: readonly string[]) => string): string {
  return `export const tags = sqliteTable('tags', { todoId: text('todo_id').notNull(), label: text().notNull() }, (table) => ${of(
    'primaryKey({ columns: [table.todoId, table.label] })',
    'foreignKey({ columns: [table.todoId], foreignColumns: [todos.id] })',
    "index('tags_label').on(table.label)",
    "uniqueIndex('tags_todo_label').on(table.todoId, table.label)",
    `check('tags_label_length', sql\`length(\${table.label}) <= 64\`)`,
  )});`;
}

/** An object of each of `made`, by a key of its place. */
function keyed(made: readonly string[]): string {
  const members = made.map((each, at) => `c${String(at)}: ${each}`);
  return `({ ${members.join(', ')} })`;
}

const TAGS_LIST = tagsOf((...made) => `[${made.join(', ')}]`);
const TAGS_OBJECT = tagsOf((...made) => keyed(made));
const TAG_RELATIONS =
  'export const tagRelations = relations(tags, ({ one }) => ({ todo: one(todos, { fields: [tags.todoId], references: [todos.id] }) }));';

/** Tables a table's maker made, of a function of its own and of one of the table's indexes. */
const MADE = [
  `const createTable = sqliteTableCreator((name) => \`app_\${name}\`);`,
  "export const labels = createTable('labels', { id: text().primaryKey(), todoId: text('todo_id').notNull() }, (table) => [index('labels_todo').on(table.todoId)]);",
];
const LABEL_RELATIONS =
  'export const labelRelations = relations(labels, ({ one }) => ({ todo: one(todos, { fields: [labels.todoId], references: [todos.id] }) }));';

const VIEW =
  "export const openTodos = sqliteView('open_todos').as((qb) => qb.select().from(todos).where(eq(todos.completed, false)));";

/** Columns of the schema's to-dos, after its last. */
const REFERENCE = "projectRef: text('project_ref').references(() => projects.id),";
const DEFAULT = 'slug: text().$defaultFn(() => crypto.randomUUID()),';
const UPDATE =
  "updatedAt: integer('updated_at', { mode: 'timestamp' }).$onUpdate(() => new Date()),";
const TYPED = "status: text().$type<'open' | 'done'>(),";

/** The case's module reading the to-dos with their project by Drizzle's relational query. */
const RELATIONAL = lines(
  EQ,
  "import { orm } from '@/db';",
  "import { todos } from '@/schema';",
  'export async function probe(id: string) { const rows = await orm.query.todos.findMany({ where: eq(todos.projectId, id), with: { project: true } }); return rows.length > 0 ? id : id; }',
);

/** What a case changes: the module the board and the contents read, the schema, other modules. */
interface Change {
  readonly probe?: string;
  /** The schema's own imports, before the fixture's, and declarations, after its tables. */
  readonly imports?: readonly string[];
  readonly declared?: readonly string[];
  /** The schema's declarations before its tables, which a table may spread. */
  readonly before?: readonly string[];
  /** Columns of the schema's to-dos, after its last. */
  readonly columns?: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
  /** Whether the database's module hands the framework the relations of `relations.ts` too. */
  readonly related?: true;
}

/** The last column of the schema's to-dos. */
const ESTIMATE = 'estimate: integer().notNull(),';

/** The schema's first table, which declarations of `Change.before` go before. */
const PROJECTS_TABLE = 'export const projects = sqliteTable(';

/** The database's module handing the framework the schema and the relations of their own module. */
async function databaseOfRelations(): Promise<string> {
  return edited(await source('db.ts'), [
    [
      "import * as schema from '@/schema';",
      "import * as schema from '@/schema';\nimport * as relationsOf from '@/relations';",
    ],
    ['await reactiveDb(schema);', 'await reactiveDb({ ...schema, ...relationsOf });'],
  ]);
}

/** The files of `change`, with the board's guard and its contents reading the case's module. */
async function filesOf(change: Change): Promise<Record<string, string>> {
  const { before, columns, declared, files = {}, imports, probe = NOTHING } = change;
  const changed: Record<string, string> = {
    [CONTENTS]: edited(await source(CONTENTS), [
      [
        "import { projects, todos as todoTable } from '@/schema';",
        "import { projects, todos as todoTable } from '@/schema';\nimport { probe } from '@/zz/probe';",
      ],
      [
        '  if (project === undefined) forbidden();',
        '  if (project === undefined) forbidden();\n  await probe(projectId);',
      ],
    ]),
    [GUARD]: edited(await source(GUARD), [
      [
        "import { projects } from '@/schema';",
        "import { projects } from '@/schema';\nimport { probe } from '@/zz/probe';",
      ],
      [
        '  return { id: project.id, title: project.title };',
        '  await probe(projectId);\n  return { id: project.id, title: project.title };',
      ],
    ]),
    'zz/probe.ts': probe,
    ...files,
  };
  if (declared !== undefined || columns !== undefined || before !== undefined) {
    const schema = await source('schema.ts');
    const widened = edited(schema, [
      ...(columns === undefined
        ? []
        : [[ESTIMATE, [ESTIMATE, ...columns].join('\n    ')] as const]),
      ...(before === undefined
        ? []
        : [[PROJECTS_TABLE, [...before, PROJECTS_TABLE].join('\n\n')] as const]),
    ]);
    changed['schema.ts'] = lines(...(imports ?? []), widened, ...(declared ?? []));
  }
  if (change.related === true) {
    changed['db.ts'] = await databaseOfRelations();
  }
  return changed;
}

/** Each form of an ordinary schema, alone and together, by what a case changes. */
const FORMS: readonly (readonly [string, Change])[] = [
  ['relations of `one` in the schema', { declared: [ONE], imports: [RELATIONS] }],
  [
    'relations of tables imported by their names, in a module of their own',
    { probe: lines(RELATIONS, TABLES, ONE, MANY, READS_RELATIONS) },
  ],
  [
    'relations over the schema’s whole, in a module of their own',
    {
      probe: lines(
        RELATIONS,
        "import * as schema from '@/schema';",
        'export const todoRelations = relations(schema.todos, ({ one }) => ({ project: one(schema.projects, { fields: [schema.todos.projectId], references: [schema.projects.id] }) }));',
        'export const projectRelations = relations(schema.projects, ({ many }) => ({ todos: many(schema.todos) }));',
        READS_RELATIONS,
      ),
    },
  ],
  [
    'relations the database’s module hands the framework beside the schema',
    { files: { 'relations.ts': lines(RELATIONS, TABLES, ONE, MANY) }, related: true },
  ],
  [
    'relations the schema exports again',
    {
      declared: ["export * from './relations';"],
      files: {
        'relations.ts': lines(RELATIONS, "import { projects, todos } from './schema';", ONE, MANY),
      },
    },
  ],
  [
    'relations over a whole another module exports again by a name',
    {
      files: { 'zz/barrel.ts': "export * as tables from '@/schema';\n" },
      probe: probing(
        RELATIONS,
        "import { tables } from '@/zz/barrel';",
        'export const rel = relations(tables.todos, ({ one }) => ({ project: one(tables.projects, { fields: [tables.todos.projectId], references: [tables.projects.id] }) }));',
      ),
    },
  ],
  [
    'relations over a table of the module’s own made with no function',
    {
      probe: probing(
        RELATIONS,
        "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';",
        "const plain = sqliteTable('plain', { id: text().primaryKey() });",
        'export const rel = relations(plain, () => ({}));',
      ),
    },
  ],
  [
    'relations over a table of the module’s own made with a function',
    {
      probe: probing(
        RELATIONS,
        "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';",
        "const called = sqliteTable('called', { id: text().primaryKey() }, () => []);",
        'export const rel = relations(called, () => ({}));',
      ),
    },
  ],
  ['a table of keys, indexes and a check, as a list', { declared: [TAGS_LIST], imports: [CORE] }],
  ['the same, as an object', { declared: [TAGS_OBJECT], imports: [CORE] }],
  [
    'the same, as a list, with its relations',
    { declared: [TAGS_LIST, TAG_RELATIONS], imports: [RELATIONS, CORE] },
  ],
  ['a column’s reference', { columns: [REFERENCE] }],
  ['a column’s `$defaultFn`', { columns: [DEFAULT] }],
  ['a column’s `$onUpdate`', { columns: [UPDATE] }],
  ['a column’s `$type`', { columns: [TYPED] }],
  [
    'a column’s reference, with the schema’s relations',
    { columns: [REFERENCE], declared: [ONE, MANY], imports: [RELATIONS] },
  ],
  ['tables a table’s maker made', { declared: MADE, imports: [CORE] }],
  [
    'the same, with their relations',
    { declared: [...MADE, LABEL_RELATIONS], imports: [RELATIONS, CORE] },
  ],
  [
    'a split schema of a maker’s tables, their relations in a module of their own',
    {
      files: {
        'zz/extra.ts': lines(
          "import { index, text } from 'drizzle-orm/sqlite-core';",
          "import { createTable } from './maker';",
          "export const extra = createTable('extra', { id: text().primaryKey() }, (table) => [index('extra_id').on(table.id)]);",
        ),
        'zz/maker.ts': lines(
          "import { sqliteTableCreator } from 'drizzle-orm/sqlite-core';",
          `export const createTable = sqliteTableCreator((name) => \`app_\${name}\`);`,
        ),
        'zz/rel.ts': lines(
          RELATIONS,
          "import { extra } from './extra';",
          'export const extraRelations = relations(extra, () => ({}));',
        ),
        'zz/tables.ts': "export * from './extra';\n",
      },
      probe: lines(
        "import { extra } from '@/zz/tables';",
        "import { extraRelations } from '@/zz/rel';",
        'export async function probe(id: string) { return extra.id.name && extraRelations ? id : id; }',
      ),
    },
  ],
  [
    'a table a PostgreSQL schema made, of an index',
    {
      declared: [
        "const app = pgSchema('app');",
        "export const audit = app.table('audit', { id: pgText().primaryKey() }, (table) => [pgIndex('audit_id').on(table.id)]);",
      ],
      imports: [
        "import { index as pgIndex, pgSchema, text as pgText } from 'drizzle-orm/pg-core';",
      ],
    },
  ],
  [
    'a fragment’s decoder written in place, of a constant of a fragment',
    {
      probe: lines(
        SQL,
        'const REMAINING_SQL = sql`count(*)`;',
        'export const REMAINING = REMAINING_SQL.mapWith((value) => Number(value));',
        NOTHING,
      ),
    },
  ],
  [
    'the same, of a decoder the module declares',
    {
      probe: lines(
        SQL,
        'function toNumber(value: unknown) { return Number(value); }',
        'const REMAINING_SQL = sql`count(*)`;',
        'export const REMAINING = REMAINING_SQL.mapWith(toNumber);',
        NOTHING,
      ),
    },
  ],
  [
    'a column’s `$defaultFn` of a constant of a column’s builder',
    {
      probe: lines(
        COLUMNS,
        "const base = text('title');",
        "export const title = base.$defaultFn(() => 'x');",
        NOTHING,
      ),
    },
  ],
  [
    'a column’s reference of a constant of a column’s builder',
    {
      probe: lines(
        COLUMNS,
        TABLES,
        "const ref = text('project_ref');",
        'export const projectRef = ref.references(() => projects.id);',
        NOTHING,
      ),
    },
  ],
  [
    'a column’s `$onUpdate` of a constant of a column’s builder',
    {
      probe: lines(
        COLUMNS,
        "const at = integer('updated_at', { mode: 'timestamp' });",
        'export const updatedAt = at.$onUpdate(() => new Date());',
        NOTHING,
      ),
    },
  ],
  [
    'a table of the columns a function of the module’s makes, spread where it is declared',
    {
      probe: lines(
        COLUMNS,
        "import { sqliteTable } from 'drizzle-orm/sqlite-core';",
        "function auditColumns() { return { createdAt: integer('created_at'), updatedAt: integer('updated_at') }; }",
        "export const notes = sqliteTable('notes', { id: text().primaryKey(), ...auditColumns() });",
        'export async function probe(id: string) { return notes.id.name ? id : id; }',
      ),
    },
  ],
  ['a view', { declared: [VIEW], imports: [EQ, CORE] }],
  ['Drizzle’s relational query, of no relations', { probe: RELATIONAL }],
  [
    'Drizzle’s relational query, of the schema’s relations',
    { declared: [ONE, MANY], imports: [RELATIONS], probe: RELATIONAL },
  ],
  [
    'all of them together',
    {
      columns: [REFERENCE, DEFAULT, UPDATE, TYPED],
      declared: [ONE, MANY, TAGS_LIST, ...MADE, LABEL_RELATIONS, VIEW],
      imports: [RELATIONS, EQ, CORE],
      probe: RELATIONAL,
    },
  ],
];

/** A function of the application's handed, as a module loads, a table it writes a member of. */
const MARK = "function mark(table: any) { table.last = 'x'; }";

/** What the rule follows no call into, as the known limits say: a table handed so. */
const LIMITS: readonly (readonly [string, Change])[] = [
  [
    'a table of the schema’s, made with a function',
    { probe: lines("import { projects } from '@/schema';", MARK, 'mark(projects);', NOTHING) },
  ],
  [
    'a table of the module’s own, made with none',
    {
      probe: lines(
        "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';",
        "const plain = sqliteTable('plain', { id: text().primaryKey() });",
        MARK,
        'mark(plain);',
        NOTHING,
      ),
    },
  ],
  [
    'a table of the module’s own, made with a function',
    {
      probe: lines(
        "import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';",
        "const called = sqliteTable('called', { id: text().primaryKey() }, (table) => [index('called_id').on(table.id)]);",
        MARK,
        'mark(called);',
        NOTHING,
      ),
    },
  ],
];

/**
 * What stays kept: a function of the application's handed, as a module loads, to a method of a
 * column of a table another module exports, which is no table's maker (`makerOf`) and may call
 * what it was given, `$defaultFn(withCache)`, with what it is handed.
 */
const HANDED_TO_A_COLUMN: Change = {
  files: {
    'zz/notes.ts': lines(
      "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';",
      "export function withCache(fn: any) { fn.cache = new Map(); return 'x'; }",
      "export const notes = sqliteTable('notes', { id: text().$defaultFn(withCache as any) });",
    ),
  },
  probe: lines(
    "import { notes } from '@/zz/notes';",
    'export function viewerName(id: string) { return id; }',
    '(notes.id as any).defaultFn(viewerName);',
    NOTHING,
  ),
};

/** An object of columns' builders, which a table spreads, declared before it. */
const TIMESTAMPS = lines(
  'const timestamps = {',
  "  createdAt: integer('created_at').notNull(),",
  "  updatedAt: integer('updated_at'),",
  '};',
);

/** The case's module's own table of such an object, which the board and its contents reach. */
const STAMPED = lines(
  "import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';",
  "const timestamps = { createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at') };",
  "export const notes = sqliteTable('notes', { id: text().primaryKey(), ...timestamps });",
);

/** The case's module's imports of Drizzle's `eq`, the application's Drizzle and the to-dos. */
const QUERYING = lines(EQ, "import { orm } from '@/db';", "import { todos } from '@/schema';");

/** An object of the to-dos' columns a query selects. */
const FIELDS = 'const FIELDS = { id: todos.id, title: todos.title };';

/** The case's module reading the project's to-dos by `rows`, a query of `id`. */
function reading(rows: string): string {
  return `export async function probe(id: string) { const rows = await ${rows}; return rows.length > 0 ? id : id; }`;
}

/** The to-dos of a project, as `client` selects `FIELDS` of them. */
function selected(client: string): string {
  return `${client}.select(FIELDS).from(todos).where(eq(todos.projectId, id))`;
}

/** A function of the application's that writes a member of what it is handed. */
const WRITES = "function mark(value: any) { value.last = 'x'; }";

/** The case's module's imports of `getTableColumns` and the to-dos. */
const COLUMNS_OF = lines(
  "import { getTableColumns } from 'drizzle-orm';",
  "import { todos } from '@/schema';",
);

/** The to-dos' columns but the estimate, taken apart of what `getTableColumns` answers. */
const LISTED = lines(
  "import { eq, getTableColumns } from 'drizzle-orm';",
  "import { orm } from '@/db';",
  "import { todos } from '@/schema';",
  'const { estimate, ...listed } = getTableColumns(todos);',
);

/**
 * Forms whose route's judgement takes no state where a shared child's and a shell's take a module's
 * state (`module-state.ts`), each with the name and the module:
 * an object or a list of builders' values, a module's object of columns a transaction's client
 * selects, and what a pattern takes of what `getTableColumns` answers.
 */
const STATE_FORMS: readonly (readonly [string, Change, string, string])[] = [
  [
    'an object of columns spread into a table',
    { before: [TIMESTAMPS], columns: ['...timestamps,'] },
    'timestamps',
    'schema.ts',
  ],
  [
    'the same, read by its member',
    { before: [TIMESTAMPS], columns: ['createdAt: timestamps.createdAt,'] },
    'timestamps',
    'schema.ts',
  ],
  [
    'a list of builders’ values a query spreads',
    {
      probe: lines(
        QUERYING,
        "import { asc, desc } from 'drizzle-orm';",
        'const ORDER = [asc(todos.title), desc(todos.id)];',
        reading('orm.select().from(todos).where(eq(todos.projectId, id)).orderBy(...ORDER)'),
      ),
    },
    'ORDER',
    'zz/probe.ts',
  ],
  [
    'a module’s object of columns a transaction’s client selects',
    {
      probe: lines(QUERYING, FIELDS, reading(`orm.transaction(async (tx) => ${selected('tx')})`)),
    },
    'FIELDS',
    'zz/probe.ts',
  ],
  [
    'the same, by the client of a transaction within one',
    {
      probe: lines(
        QUERYING,
        FIELDS,
        reading(
          `orm.transaction(async (tx) => tx.transaction(async (inner) => ${selected('inner')}))`,
        ),
      ),
    },
    'FIELDS',
    'zz/probe.ts',
  ],
  [
    'the columns a pattern takes of what `getTableColumns` answers',
    {
      probe: lines(
        LISTED,
        reading('orm.select(listed).from(todos).where(eq(todos.projectId, id))'),
      ),
    },
    'estimate',
    'zz/probe.ts',
  ],
];

/**
 * What stays kept beside them, and a table a function of the application's makes, which the rule
 * follows no call into (the package README, "A table a function makes"): each refuses all three,
 * naming the name and the module.
 */
const KEPT_FORMS: readonly (readonly [string, Change, string, string])[] = [
  [
    'an object of a column’s builder and a `Map`',
    {
      before: [
        "const timestamps = { createdAt: integer('created_at').notNull(), cache: new Map<string, string>() };",
      ],
    },
    'timestamps',
    'schema.ts',
  ],
  [
    'a builder’s changing method of a member of an object of columns, each time a function is called',
    {
      probe: lines(
        STAMPED,
        'export async function probe(id: string) { timestamps.createdAt.notNull(); return id; }',
      ),
    },
    'timestamps',
    'zz/probe.ts',
  ],
  [
    'an object of columns handed to a function of the application’s each time a function is called',
    {
      probe: lines(
        STAMPED,
        WRITES,
        'export async function probe(id: string) { mark(timestamps); return id; }',
      ),
    },
    'timestamps',
    'zz/probe.ts',
  ],
  [
    'a module’s object of columns a parameter named `tx` selects, of a function no transaction is handed',
    {
      probe: lines(
        QUERYING,
        FIELDS,
        `function run(tx: any, id: string) { return ${selected('tx')}; }`,
        reading('run(orm, id)'),
      ),
    },
    'FIELDS',
    'zz/probe.ts',
  ],
  [
    'a pattern of what another call answers',
    {
      probe: lines(
        'function load() { return { a: 1, b: { n: 0 } }; }',
        'const { a, ...rest } = load();',
        'export async function probe(id: string) { return rest.b && a ? id : id; }',
      ),
    },
    'a',
    'zz/probe.ts',
  ],
  [
    'the rest a pattern takes of what `getTableColumns` answers, handed to a function of the application’s',
    {
      probe: lines(
        LISTED,
        WRITES,
        'export async function probe(id: string) { mark(listed); return id; }',
      ),
    },
    'listed',
    'zz/probe.ts',
  ],
  [
    'a list of objects a module makes of its own table’s enumeration, each toggled by a helper',
    {
      probe: lines(
        "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';",
        "export const tasks = sqliteTable('tasks', { id: text().primaryKey(), status: text({ enum: ['open', 'done'] }) });",
        'const FILTERS = { status: tasks.status.enumValues.map((value) => ({ value, selected: false })) };',
        'function toggle(option: { value: string; selected: boolean }, value: string) { option.selected = option.value === value; }',
        'export async function probe(id: string) { for (const option of FILTERS.status) toggle(option, id); return FILTERS.status.some((each) => each.selected) ? id : id; }',
      ),
    },
    'FILTERS',
    'zz/probe.ts',
  ],
  [
    'a list of objects a module makes of the columns of a table’s configuration, each hidden by a helper',
    {
      probe: lines(
        "import { getTableConfig } from 'drizzle-orm/sqlite-core';",
        "import { todos } from '@/schema';",
        'const CONFIG = getTableConfig(todos);',
        'const GRID = { columns: CONFIG.columns.map((column) => ({ key: column.name, hidden: false })) };',
        'function hide(column: { key: string; hidden: boolean }, key: string) { column.hidden = column.key === key; }',
        'export async function probe(id: string) { for (const column of GRID.columns) hide(column, id); return GRID.columns.filter((each) => !each.hidden).length > 0 ? id : id; }',
      ),
    },
    'GRID',
    'zz/probe.ts',
  ],
  [
    'an object of a fragment, the list of its chunks answered by an exported function',
    {
      probe: lines(
        SQL,
        'const QUERIES = { listing: sql`select 1` };',
        'export function listingChunks() { return QUERIES.listing.queryChunks; }',
        NOTHING,
      ),
    },
    'QUERIES',
    'zz/probe.ts',
  ],
  [
    'what a pattern within a pattern of what `getTableColumns` answers takes, handed to a function of the application’s',
    {
      probe: lines(
        COLUMNS_OF,
        WRITES,
        'const { title: { config } } = getTableColumns(todos) as any;',
        'export async function probe(id: string) { mark(config); return id; }',
      ),
    },
    'config',
    'zz/probe.ts',
  ],
  [
    'a column of an object of what a record of columns holds, spread, handed to a function of the application’s',
    {
      probe: lines(
        COLUMNS_OF,
        WRITES,
        'const FIELDS = { ...getTableColumns(todos) };',
        'export async function probe(id: string) { mark(FIELDS.title); return id; }',
      ),
    },
    'FIELDS',
    'zz/probe.ts',
  ],
  [
    'a table a function of the application’s makes',
    {
      probe: lines(
        "import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';",
        "function auditable(name: string, columns: Record<string, any>) { return sqliteTable(name, { ...columns, createdAt: integer('created_at') }); }",
        "export const notes = auditable('notes', { id: text().primaryKey() });",
        'export async function probe(id: string) { return notes.id.name ? id : id; }',
      ),
    },
    'notes',
    'zz/probe.ts',
  ],
  [
    'a table’s repository a function of the application’s makes',
    {
      probe: lines(
        "import { orm } from '@/db';",
        "import { todos } from '@/schema';",
        'function repository(table: any) { return { table, async all() { return orm.select().from(table); } }; }',
        'export const todoRepo = repository(todos);',
        'export async function probe(id: string) { return todoRepo.table ? id : id; }',
      ),
    },
    'todoRepo',
    'zz/probe.ts',
  ],
];

/**
 * An object or a list of builders' values the schema exports, which the database's module hands the
 * framework whole (`reactiveDb(schema)`): of `as const` too, as the builders' values it holds change
 * by their own methods, which no assertion stops.
 */
const EXPORTED: readonly (readonly [string, Change, string])[] = [
  [
    'a list of builders’ values',
    {
      declared: ['export const ORDER = [asc(todos.title), desc(todos.id)];'],
      imports: ["import { asc, desc } from 'drizzle-orm';"],
    },
    'ORDER',
  ],
  [
    'an object of columns spread into a table, `as const`',
    {
      before: [`export ${TIMESTAMPS.replace('};', '} as const;')}`],
      columns: ['...timestamps,'],
    },
    'timestamps',
  ],
];

describe('the compile of an ordinary schema of Drizzle’s', { timeout: COMPILE_MS }, () => {
  const judged = judgedOf(compilerApplications());

  it.each(FORMS)(
    "keeps the board, its contents and the hub's shell of %s",
    async (_what, change) => {
      await expect(judged(await filesOf(change))).resolves.toMatchObject(KEPT);
    },
  );

  it.each(LIMITS)(
    'keeps all three where a function that writes a member of what it is handed is handed, as the module loads, %s, as the known limits say',
    async (_what, change) => {
      await expect(judged(await filesOf(change))).resolves.toMatchObject(KEPT);
    },
  );

  it.each(STATE_FORMS)(
    "keeps the board shared of %s, where its contents and the hub's shell reach a module's state",
    async (_what, change, name, file) => {
      const state = `reaches \`${name}\` of \`${file}\`, a module's state`;

      await expect(judged(await filesOf(change))).resolves.toMatchObject({
        board: { private: undefined, shared: true },
        contents: expect.stringContaining(state),
        hub: { shell: undefined, unshelled: expect.stringContaining(state) },
      });
    },
  );

  it.each(KEPT_FORMS)('refuses all three of %s', async (_what, change, name, file) => {
    const kept = `reaches \`${name}\` of \`${file}\``;

    await expect(judged(await filesOf(change))).resolves.toMatchObject({
      board: { private: expect.stringContaining(kept), shared: false },
      contents: expect.stringContaining(kept),
      hub: { shell: undefined, unshelled: expect.stringContaining(kept) },
    });
  });

  it.each(EXPORTED)(
    'refuses all three where the schema exports %s, which the database’s module hands the framework',
    async (_what, change, name) => {
      const handed = `\`${name}\` of \`schema.ts\`, which \`db.ts\` hands on`;

      await expect(judged(await filesOf(change))).resolves.toMatchObject({
        board: { private: expect.stringContaining(handed), shared: false },
        contents: expect.stringContaining(`reaches \`${name}\` of \`schema.ts\`, a module's state`),
        hub: { shell: undefined, unshelled: expect.stringContaining(handed) },
      });
    },
  );

  it("refuses all three where a function is handed to a method of a column of another module's table as the module loads", async () => {
    const kept = 'reaches `viewerName` of `zz/probe.ts`';

    await expect(judged(await filesOf(HANDED_TO_A_COLUMN))).resolves.toMatchObject({
      board: { private: expect.stringContaining(kept), shared: false },
      contents: expect.stringContaining(kept),
      hub: { shell: undefined, unshelled: expect.stringContaining(kept) },
    });
  });
});
