import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Found, REMEDIES } from '../src/compiler/closed-at-load-calls.ts';
import { ModulesAtLoad } from '../src/compiler/closed-at-load-reach.ts';
import type { Reaches } from '../src/compiler/closed-at-load-values.ts';
import { foundAtLoad } from '../src/compiler/closed-at-load.ts';
import type { Modules } from '../src/compiler/modules.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * What the closed rule finds that a module runs as it loads, beside Drizzle's builders
 * (`closed-at-load.ts`), a row a form: the module's code, after the imports of `IMPORTS`, and what a
 * reason says it runs, hands on or writes; none of what passes. And what the application's modules
 * reach (`closed-at-load-reach.ts`), by which the rule is asked of each.
 */

/** What a row says, and its code; and, where the rule counts it, what a reason says of it. */
type Row = readonly [string, string];
type Counting = readonly [...Row, string];

/** The imports of every row: of the application's modules, of packages, of Drizzle's. */
const IMPORTS = `
import { orm } from '@/db';
import { load, repo } from '@/repo';
import * as schema from '@/schema';
import { createTable, id, ROLES as SCHEMA_ROLES, status, todos } from '@/schema';
import { createLogger, getContainer, register, ROLES, services } from '@/lib/plain';
import { z } from 'zod';
import React, { cache } from 'react';
import { drizzle } from 'drizzle-orm/d1';
import { aliasedTable, eq, relations, sql } from 'drizzle-orm';
import { getTableConfig, index, integer, QueryBuilder, sqliteTable, sqliteTableCreator, text } from 'drizzle-orm/sqlite-core';
import { followDrizzle, followedDb } from '@arkorlab/reactive-state/drizzle';
import { reactiveDb } from '@arkorlab/reactive-state/db';
`;

/** How many functions, calls, and constants or modules the long cases write. */
const [CHAINED, CALLS, LONG] = [1600, 400, 2000];

/** What each module of the application's a row imports reaches; any other is a package's. */
const REACHES: Readonly<Record<string, Reaches>> = {
  '@/db': 'itself',
  '@/lib/plain': 'neither',
  '@/repo': 'database',
  '@/schema': 'builder',
};

/** What of `@/schema` a builder made. */
const BUILT: ReadonlySet<string> = new Set(['createTable', 'status', 'todos']);

/** What passes, as nothing it runs can read the database or make a query builder. */
const PASSING: readonly Row[] = [
  // The language's, and what it makes of values of no function.
  ['nothing it declares', 'export async function list() { return orm.select().from(todos); }'],
  ['a list frozen', "export const KINDS = Object.freeze(['board', 'list'] as const);"],
  [
    'a `Map` made of a list',
    "const KINDS = ['board', 'list'] as const;\nexport const ORDER = new Map(KINDS.map((kind, at) => [kind, at]));",
  ],
  [
    'what it derives of an apart module’s list',
    'const KNOWN = new Set(ROLES);\nexport const UP = ROLES.map((role) => role.toUpperCase());\nKNOWN.has(UP[0]);',
  ],
  [
    'variables of the environment',
    "const HOSTS = process.env.HOSTS?.split(',').map((host) => host.trim()).filter(Boolean) ?? [];\nexport const LIMIT = Math.min(Number(process.env.LIMIT ?? 10), HOSTS.length);",
  ],
  ['a warning where one is not set', "if (!process.env.SECRET) { console.warn('SECRET'); }"],
  [
    'a constant taken apart, with a default',
    "const CONFIG = { roles: ['admin'] };\nconst { roles, size = 10 } = CONFIG;\nexport const UP = roles.map((role) => role.padEnd(size));",
  ],
  [
    'an object that spreads a constant',
    'const BASE = { a: 1 };\nconst MORE = { ...BASE, b: 2 };\nexport const KEYS = Object.keys(MORE);',
  ],
  [
    'an `enum` of literals',
    "enum Role { Admin = 'admin', Guest = -1, Member = 2, None }\nexport const ALL = Object.values(Role);",
  ],
  ['a method of a template', `const P = 'board';\nexport const K = \`\${P}-list\`.toUpperCase();`],
  ['an error thrown', "if (ROLES.length === 0) { throw new Error('roles'); }"],
  ['a timer', "setInterval(() => { console.log('alive'); }, 1000);"],
  [
    'a constant filled in a loop of the list’s own',
    'const COUNTS = new Map<string, number>();\nROLES.forEach((role) => { COUNTS.set(role, 0); });\nexport const SIZE = COUNTS.get(ROLES[0]);',
  ],
  [
    'a record filled in a loop',
    'const ORDER: Record<string, number> = {};\nfor (const [at, role] of ROLES.entries()) { ORDER[role] = at; }\nconst KNOWN = new Set<string>();\nfor (const role of ROLES) { KNOWN.add(role.trim()); }',
  ],
  [
    'a constant filled by a function too',
    "const SEEN = new Map<string, number>();\nexport function see(id: string, at: number) { SEEN.set(id, at); }\nSEEN.set('first', 1);",
  ],
  // An apart module's.
  ['a logger an apart module makes', "const logger = createLogger('a');\nlogger.info('loaded');"],
  ['text written into an apart module’s object', "services.name = 'board';"],
  [
    'text written into what an apart module’s call answers',
    "const container = getContainer();\ncontainer.name = 'board';",
  ],
  ['an apart module handed a function that reads nothing', "register(() => ({ name: 'board' }));"],
  ['an apart module’s tag', `export const LABEL = register\`roles \${ROLES.length}\`;`],
  [
    'a module it loads, not waited for',
    "export const LATER = import('@/repo');\nrequire('@/repo');",
  ],
  // Functions of its own.
  [
    'a function of its own, called',
    "const role = (name: string) => name.toUpperCase();\nexport const ADMIN = role('admin').trim();",
  ],
  [
    'one called by a function it hands on',
    'const entry = (role: string) => [role, role.length] as const;\nexport const ENTRIES = new Map(ROLES.map((role) => entry(role)));',
  ],
  [
    'one that calls itself',
    'function count(depth: number): number { return depth === 0 ? 0 : count(depth - 1); }\nexport const DEPTH = count(3);',
  ],
  [
    'one that gives its parameters a default, and another value',
    'function page(options?: { size?: number }, by = 1) { options ??= {}; by += 1; by++; return Math.min(options.size ?? 10, by); }\nexport const PAGE = page();',
  ],
  [
    'one that asserts',
    'function invariant(held: unknown, message: string): asserts held { if (!held) { throw new Error(message); } }\ninvariant(ROLES.length > 0, "roles");',
  ],
  [
    'one handed a function that reads nothing, which it calls',
    'const once = (make: () => number) => make();\nexport const ONE = once(() => 1);',
  ],
  [
    'one a member of which it writes, as a compound component',
    'function Card() { return null; }\nfunction Title() { return null; }\nCard.Title = Title;\nCard.displayName = "Card";',
  ],
  ['a name of its own given `orm`', 'let held: unknown;\nheld = orm;'],
  [
    'a method given to the prototype of a class of its own',
    'class Repo {}\n(Repo.prototype as any).list = function () { return orm.select(); };',
  ],
  [
    'an object written whole where it is declared, of `orm` and of functions',
    'export const registry = { main: orm, list: () => orm.select() };',
  ],
  ['a class it declares, made by no one', 'export class Repo { list() { return orm.select(); } }'],
  ['an element of no call', 'export const ICON = <svg onClick={() => orm.select()} />;'],
  // A package's: its calls, and what they answer.
  [
    'a schema of a package’s',
    'export const Input = z.object({ id: z.string().min(1), status: z.enum(SCHEMA_ROLES).optional() });\nexport const Part = Input.partial();',
  ],
  [
    'one refined by a function of its own, and by one written there',
    "const isSlug = (text: string) => text !== '';\nexport const Slug = z.string().refine(isSlug).transform((text) => text.trim()).optional();",
  ],
  ['a constant of a package’s, handed to the language’s', 'export const ALL = new Set(z.KINDS);'],
  ['a package’s function, handed to the language’s', 'export const ALL = ROLES.map(z.parse);'],
  [
    'a function that reads, given to `cache` of React’s',
    'export const getTodos = cache(async (key: string) => orm.select().from(todos));\nconst { cache: kept } = React;\nexport const getAll = kept(() => orm.select());\nexport const getSome = React.cache(load);',
  ],
  [
    'what `cache` answered of a function that reads nothing, called',
    'const size = cache(() => ROLES.length);\nexport const SIZE = size();\nexport const UP = cache(() => ROLES)().map((role) => role.trim());',
  ],
  ['a package’s decorator', 'export class Repo { @z.injectable() list() {} }'],
  [
    'a pool kept between reloads, and closed',
    "import { Pool } from 'pg';\nconst held = globalThis as { pool?: Pool };\nconst pool = held.pool ?? new Pool({ connectionString: process.env.URL });\nif (process.env.NODE_ENV !== 'production') { held.pool = pool; }\nprocess.on('SIGTERM', () => { void pool.end(); });\nexport const db = drizzle(pool, { schema });",
  ],
  [
    'a package handed the database',
    "import NextAuth from 'next-auth';\nexport const { auth, handlers } = NextAuth({ adapter: z.adapter(orm) });",
  ],
  // The framework's.
  ['the framework’s call, awaited', 'export const { db, orm: own } = await reactiveDb(schema);'],
  [
    'a follow, its client and its database',
    "import { Pool } from 'pg';\nconst pool = new Pool();\nexport const follow = followDrizzle(schema);\nexport const own = drizzle(follow.client(pool), { schema });\nexport const db = followedDb(follow);",
  ],
  // A builder's.
  [
    'tables, their columns and indexes',
    `const audit = () => ({ at: integer('at').notNull().$defaultFn(() => Date.now()) });\nconst key = text('id');\nexport const notes = sqliteTable('notes', { ...audit(), id: key.primaryKey(), status: status('status').$type<'open'>() }, (table) => [index('i').on(table.id).where(sql\`\${table.id} is not null\`)]);`,
  ],
  [
    'columns a constant of another module holds, spread into a table',
    "export const notes = sqliteTable('notes', { ...SCHEMA_ROLES, title: text() });\nexport const tags = createTable('tags', { ...SCHEMA_ROLES });",
  ],
  [
    'tables of a maker, its own and another module’s',
    `const appTable = sqliteTableCreator((name) => \`app_\${name}\`);\nexport const tags = appTable('tags', { id: text() });\nexport const notes = createTable('notes', { id: text() }, (table) => [index('i').on(table.id)]);`,
  ],
  [
    'relations',
    'export const links = relations(todos, ({ one }) => ({ project: one(todos, { fields: [todos.id], references: [todos.id] }) }));',
  ],
  [
    'fragments, and methods that make another of one',
    `const LOWER = sql\`lower(\${todos.title})\`;\nexport const FIELDS = { lower: LOWER.as('lower'), total: sql\`count(*)\`.mapWith(Number), same: eq(todos.id, 'a') };`,
  ],
  [
    'a function that reads, given to a column',
    "export const notes = sqliteTable('notes', { id: text().$defaultFn(() => load()), by: text().$onUpdate(id) });",
  ],
  [
    'columns and their names, handed to the language’s',
    "export const COLUMNS = new Map([['title', todos.title]]);\nexport const NAMES = getTableConfig(todos).columns.map((column) => column.name).toSorted();\nexport const OPEN = new Set(todos.status.enumValues.filter((each) => each !== 'done'));",
  ],
  [
    'a table another module’s maker makes, and a list’s method of a column of one',
    "export const audit = createTable.table('audit', { id: text() });\nexport const OPEN = todos.status.enumValues.includes('open');",
  ],
  // What another module runs.
  [
    'what it exports again',
    "export { todos } from '@/schema';\nexport * from '@/repo';\nexport default orm;",
  ],
  [
    'types alone',
    "import type { Repo } from '@/repo';\nexport type Rows = Awaited<ReturnType<typeof repo.list>>;\ndeclare const made: Repo;",
  ],
];

/** What counts, with what a reason says of it. */
const COUNTING: readonly Counting[] = [
  // The application's code.
  ['a query', 'export const base = orm.select().from(todos).$dynamic();', 'runs `orm.select()`'],
  [
    'a query, over several lines',
    'export const base = orm\n  .select({ id: todos.id })\n  .from(todos);',
    'runs `orm.select(…)`',
  ],
  [
    'a function of a module that reaches the database',
    "export const ADMIN = load('admin');",
    'runs `load(…)`, of `@/repo`, a module that reaches the database',
  ],
  [
    'a method of a value of one',
    'export const ROWS = repo.todos.list();',
    'runs `repo.todos.list()`, of `@/repo`, a module that reaches the database',
  ],
  [
    'a function of a module that reaches a builder',
    'export const ID = id();',
    'runs `id()`, of `@/schema`, a module that reaches a builder',
  ],
  [
    'a tag of one',
    'export const ROWS = load`todos`;',
    'runs the tag `load`, of `@/repo`, a module that reaches the database',
  ],
  [
    'a class of one, made',
    'export const REPO = new load();',
    'runs `new load()`, of `@/repo`, a module that reaches the database',
  ],
  [
    'a list of its functions, spread',
    'export const RAN = [...repo].map((each) => each());',
    'runs `[...repo].map(…)`, of what holds `repo` of `@/repo`, a module that reaches the database',
  ],
  ['a module it requires, called', "require('@/repo').load();", 'runs `require(…)`'],
  ['a module whose name it computes', 'require(process.env.NAME);', 'runs `require(…)`'],
  [
    'a module it imports, then runs',
    "void import('@/repo').then((module) => module.load());",
    'runs `import(…)`',
  ],
  // The module's own.
  [
    'a function of its own that reads, called',
    'function rows() { return orm.select(); }\nrows();',
    'runs `orm.select()`',
  ],
  [
    'one a function it hands on calls',
    'const rows = (role: string) => orm.select();\nexport const ALL = ROLES.map((role) => rows(role));',
    'runs `orm.select()`',
  ],
  [
    'a class of its own, made',
    'class Repo {}\nexport const REPO = new Repo();',
    'runs `new Repo()`',
  ],
  [
    'a method of one',
    'class Repo { static make() { return 1; } }\nRepo.make();',
    'runs `Repo.make()`',
  ],
  ['a method of a `let`', "let roles = ['admin'];\nroles.push('member');", 'runs `roles.push(…)`'],
  [
    'a method of a `var` of a block',
    'if (ROLES) { var all = new Set(); }\nall.add(1);',
    'runs `all.add(…)`',
  ],
  ['a constant of a block', '{ const all = new Set(); all.add(1); }', 'runs `all.add(…)`'],
  [
    'a function of its own given another again',
    'function rows() { return 1; }\nrows = () => orm.select();\nrows();',
    'runs `rows()`',
  ],
  [
    'one given another by a pattern',
    'function rows() { return 1; }\n({ rows } = services);\nrows();',
    'runs `rows()`',
  ],
  ['a function written there, called', '(() => 1)();', 'runs `(…)()`'],
  [
    'a method of an object of its own',
    'const queries = { list: () => 1 };\nqueries.list();',
    'runs `queries.list()`',
  ],
  [
    'what a function of its own answers that is no plain value',
    'const make = () => ({ list: () => 1 });\nconst queries = make();\nqueries.list();',
    'runs `queries.list()`',
  ],
  ['a generator of its own', 'function* rows() { yield orm; }\nrows().next();', 'runs `rows()`'],
  [
    'a class’s fields, its own and its instances’',
    'export class Repo { rows = orm.select(); }',
    'runs `orm.select()`',
  ],
  [
    'a class’s static block',
    'export class Repo { static { orm.select(); } }',
    'runs `orm.select()`',
  ],
  [
    'a computed name of a class’s',
    'const key = () => { orm.select(); return "list"; };\nexport class Repo { [key()]() {} }',
    'runs `orm.select()`',
  ],
  [
    'a function of a namespace beside an `enum`',
    'enum Kind { A }\nnamespace Kind { export const make = () => 1; }\nKind.make();',
    'runs `Kind.make()`',
  ],
  [
    'a function of a namespace before an `enum`',
    'namespace Kind { export const make = () => 1; }\nenum Kind { A }\nKind.make();',
    'runs `Kind.make()`',
  ],
  // Decorators.
  [
    'a decorator of its own, which may run what it decorates',
    'const once = (method: any) => method();\nexport class Repo { @once static list() {} }',
    'runs `@once`',
  ],
  ['one of an apart module', '@register\nexport class Repo {}', 'runs `@register`'],
  [
    'one of a parameter, of another module',
    'export class Repo { list(@load() client: unknown) {} }',
    'runs `@load()`, of `@/repo`, a module that reaches the database',
  ],
  // What waits.
  [
    'an `await` of a read',
    'export const rows = await orm.select().from(todos);',
    'runs `await orm.select()`',
  ],
  [
    'an `await` of a module',
    "export const module = await import('@/lib/plain');",
    'runs `await import(…)`',
  ],
  [
    'an `await` of a package’s call, not the framework’s',
    'await z.connect();',
    'runs `await z.connect()`',
  ],
  ['an `await` of a value', 'export const rows = await services;', 'runs `await services`'],
  ['a `for await`', 'for await (const row of services) { }', 'runs `for await (…)`'],
  // What is handed on.
  ['`orm`, handed to an apart module’s', 'register(orm);', 'hands `orm` to `register(…)`'],
  [
    'a function of its own by its name, handed to the language’s',
    'const toEntry = (role: string) => [role];\nexport const ALL = ROLES.map(toEntry);',
    'hands `toEntry` to `ROLES.map(…)`',
  ],
  [
    'the same, once what it answers was read',
    "const toEntry = (role: string) => role.trim();\ntoEntry('a').trim();\nexport const ALL = ROLES.map(toEntry);",
    'hands `toEntry` to `ROLES.map(…)`',
  ],
  [
    'a value of a module that is not apart',
    'export const KNOWN = new Set(SCHEMA_ROLES);',
    'hands `SCHEMA_ROLES`, of `@/schema`, a module that reaches a builder, to `new Set(…)`',
  ],
  [
    'an object that holds one',
    'register({ roles: [SCHEMA_ROLES], title: todos.title });',
    'hands `{ roles: [SCHEMA_ROLES], title: todos.title }`, which holds `SCHEMA_ROLES` of `@/schema`, a module that reaches a builder, to `register(…)`',
  ],
  [
    'an object of a method',
    'JSON.stringify({ toJSON() { return 1; } });',
    'hands `{ toJSON() { return 1; } }` to `JSON.stringify(…)`',
  ],
  [
    'either of two functions',
    'const a = () => 1;\nregister(ROLES ? a : null);',
    'hands `ROLES ? a : null` to `register(…)`',
  ],
  ['`orm`, spread', 'register(...[orm]);', 'hands `[orm]` to `register(…)`'],
  ['`orm`, to a tag', `register\`\${orm}\`;`, 'hands `orm` to the tag `register`'],
  [
    'a `let` of a loop',
    'const all = new Set();\nfor (let role of ROLES) { all.add(role); }',
    'hands `role` to `all.add(…)`',
  ],
  [
    'a name of a loop over what is not plain',
    'for (const each of [orm]) { each.select(); }',
    'runs `each.select()`',
  ],
  [
    '`orm`, to a function of its own',
    'const keep = (client: unknown) => client;\nkeep(orm);',
    'hands `orm` to `keep(…)`',
  ],
  ['what a function that reads runs', 'register(() => orm.select());', 'runs `orm.select()`'],
  [
    'what a promise’s runs',
    'export const READY = Promise.resolve().then(() => { orm.select(); });',
    'runs `orm.select()`',
  ],
  [
    'a function that answers `orm`',
    'register(() => orm);',
    'hands a function that answers `orm` to `register(…)`',
  ],
  [
    'one that answers it before its last `return`',
    'ROLES.map((role) => { if (role) { return { orm }; } return 1; });',
    'hands a function that answers `{ orm }` to `ROLES.map(…)`',
  ],
  [
    'a generator',
    'register(function* () { yield orm; });',
    'hands `function* () { yield orm; }` to `register(…)`',
  ],
  [
    'a function that answers a function',
    'ROLES.map(() => () => 1);',
    'hands a function that answers `() => 1` to `ROLES.map(…)`',
  ],
  [
    'an element',
    'export const ROWS = ROLES.map((role) => <li>{role}</li>);',
    'hands a function that answers `<li>{role}</li>` to `ROLES.map(…)`',
  ],
  [
    'a parameter given a function that reads',
    'const run = (make?: () => unknown) => { make ??= () => orm.select(); return make(); };\nrun();',
    'runs `make()`',
  ],
  [
    'a parameter of a default that reads',
    'const run = (client = orm) => client.select();\nrun();',
    'runs `client.select()`',
  ],
  [
    'a default within a parameter’s pattern',
    'const run = ({ client = orm } = {}) => client.select();\nrun({});',
    'runs `client.select()`',
  ],
  [
    'a parameter a pattern gives a value',
    'const run = (make: any) => { [make] = services.all; return make(); };\nrun(1);',
    'runs `make()`',
  ],
  // What is written.
  [
    '`orm`, written into an apart module’s object',
    'services.orm = orm;',
    'writes `orm` into `services.orm`',
  ],
  [
    '`orm`, written into a global',
    '(globalThis as any).orm ??= orm;',
    'writes `orm` into `(globalThis as any).orm`',
  ],
  [
    'a function, written into an object of its own',
    'const queries: any = {};\nqueries.list = () => 1;',
    'writes `() => 1` into `queries.list`',
  ],
  [
    '`orm`, written into a member of a class’s member',
    'class Repo { static all = services; }\nRepo.all.orm = orm;',
    'writes `orm` into `Repo.all.orm`',
  ],
  [
    '`orm`, written into a function’s prototype',
    'function Repo() {}\nRepo.prototype.client = orm;',
    'writes `orm` into `Repo.prototype.client`',
  ],
  [
    '`orm`, written by a pattern',
    '[services.orm] = [orm];',
    'writes `[orm]` into `[services.orm]`',
  ],
  // A package's answer that may run what it was handed.
  [
    'what `cache` answered of a function that reads, called',
    'const rows = cache(() => orm.select());\nexport const ROWS = rows();',
    'runs `rows()`',
  ],
  [
    'what `cache` answered of a function that answers the database',
    'const client = cache(() => orm);\nclient().select();',
    'runs `client()`',
  ],
  [
    'what it answered of one that reads for nothing',
    'const warm = cache(() => { orm.select(); return 1; });\nwarm();',
    'runs `warm()`',
  ],
  [
    'what `cache` answered, handed the database',
    'const openOf = cache((client: any) => client.select());\nopenOf(orm);',
    'hands `orm` to `openOf(…)`',
  ],
  [
    'what it answered in place, handed a function that reads',
    'cache((make: any) => make())(() => orm.select());',
    'runs `orm.select()`',
  ],
  [
    'a list it answered, whose method is handed one',
    "const roles = cache(() => ['admin']);\nroles().map(() => orm.select());",
    'runs `orm.select()`',
  ],
  [
    'what `unstable_cache` answered of a function of such a module, called',
    "import { unstable_cache } from 'next/cache';\nconst base = unstable_cache(id);\nbase();",
    'runs `base()`',
  ],
  [
    'what `cache` answered of a function of a module that reaches a builder, called',
    'const base = cache(id);\nbase();',
    'runs `base()`',
  ],
  [
    'the same, by its `call`, and in place',
    'cache(() => orm.select()).call(null);',
    'runs `cache(…)`',
  ],
  [
    'the same, handed to the language’s',
    'const rows = cache(load);\nROLES.map(rows);',
    'hands `rows` to `ROLES.map(…)`',
  ],
  [
    'a method of what a package was handed the database for',
    'const store = z.store({ orm });\nstore.list();',
    'runs `store.list()`',
  ],
  [
    'a query through a driver’s Drizzle',
    'const client = drizzle(services.db);\nclient.select();',
    'runs `client.select()`',
  ],
  [
    'the same, of the driver’s module whole',
    "import * as d1 from 'drizzle-orm/d1';\nexport const client = d1.drizzle(services.db);\nclient.select();",
    'runs `client.select()`',
  ],
  [
    'the same, of a driver’s function an object holds',
    'const factories = { drizzle };\nexport const client = factories.drizzle(services.db);\nclient.select();',
    'runs `factories.drizzle(…)`',
  ],
  ['a driver’s function, handed on', 'register(drizzle);', 'hands `drizzle` to `register(…)`'],
  [
    'what `cache` an object holds answered, called',
    'const react = { cache };\nreact.cache(() => orm.select())();',
    'runs `react.cache(…)`',
  ],
  [
    'a constant of the database the compile names',
    'export const own = followedDb(services.follow);\nown.todos.list();',
    'runs `own.todos.list()`',
  ],
  // A builder's.
  [
    'a builder’s class, made',
    'export const made = new QueryBuilder();',
    'runs `new QueryBuilder()`',
  ],
  ['one by another name', 'const Made = QueryBuilder;\nnew Made();', 'runs `new Made()`'],
  [
    'one an object holds',
    'const BY = { sqlite: QueryBuilder };\nnew BY.sqlite();',
    'runs `new BY.sqlite()`',
  ],
  [
    'one handed on',
    'Reflect.construct(QueryBuilder, []);',
    'hands `QueryBuilder` to `Reflect.construct(…)`',
  ],
  ['a builder’s function, by its `call`', "text.call(null, 'a');", 'runs `text.call(…)`'],
  [
    'a column’s default, called',
    'todos.id.defaultFn();',
    'runs `todos.id.defaultFn()`, of `@/schema`, a module that reaches a builder',
  ],
  [
    'the database, handed to a builder’s',
    "aliasedTable(orm, 'a');",
    'hands `orm` to `aliasedTable(…)`',
  ],
  [
    'what the database’s module holds, and one that reaches it, handed to a builder’s',
    "import * as store from '@/db';\naliasedTable(store.orm, 'a');",
    'hands `store.orm` to `aliasedTable(…)`',
  ],
  [
    'what a module that reaches it holds',
    "aliasedTable(repo, 'a');",
    'hands `repo`, of `@/repo`, a module that reaches the database, to `aliasedTable(…)`',
  ],
  [
    'a method of a table by a name it computes',
    '(todos as any)[process.env.NAME]();',
    'runs `(todos as any)[process.env.NAME]()`, of `@/schema`, a module that reaches a builder',
  ],
  [
    'a function that reads, handed to the text a builder made',
    "todos.title.name.replace('a', () => orm.select());",
    'runs `orm.select()`',
  ],
  [
    'a value that holds it, handed to a builder’s tag',
    `const own = orm;\nsql\`\${[own]}\`;`,
    'hands `[own]` to the tag `sql`',
  ],
  [
    'a function that reads, handed to the list a builder’s answers',
    'getTableConfig(todos).columns.map(() => orm.select());',
    'runs `orm.select()`',
  ],
  [
    'a column of another module’s function, within a table',
    "export const notes = sqliteTable('notes', { id: id() });",
    'runs `id()`, of `@/schema`, a module that reaches a builder',
  ],
];

/** What the rule does not see, the known limits of the package README. */
const UNSEEN: readonly Row[] = [
  [
    'a getter it reads',
    'const held = { get rows() { return orm.select(); } };\nexport const { rows } = held;',
  ],
  ['what a loop writes into a member', 'for (services.orm of [orm]) { }'],
  [
    'a function a builder runs as it is called',
    "sqliteTable('a', { id: text() }, () => { orm.select(); return []; });",
  ],
  ['a function a package runs as it is called', 'z.KINDS.forEach(() => { orm.select(); });'],
  [
    'a function of a module that reaches a builder alone, which a package’s answer calls',
    'const base = z.memoize(id);\nbase();',
  ],
  [
    'a package’s instance handed the database by a method of its',
    'const store = z.store();\nstore.use(orm);\nstore.list();',
  ],
  [
    'a column’s own default, reached through a list',
    'getTableConfig(todos).columns.map((column) => column.defaultFn());',
  ],
  ['an operand a value is made text of', `export const TEXT = \`\${services}\`;`],
];

/** What the rule finds that a module of `code` runs, after the imports of every row. */
function foundBy(api: API, code: string): Found | undefined {
  using parsed = parseModule(api, 'module.tsx', `${IMPORTS}\n${code}`);
  return foundAtLoad(parsed.sourceFile, {
    built: (name) => BUILT.has(name),
    // As `databaseNames` reads them: a constant of one among them.
    handles: new Set(['orm', 'own']),
    reaches: (specifier) => REACHES[specifier],
  });
}

/** What a reason says of it (`foundBy`). */
function foundOf(api: API, code: string): string | undefined {
  return foundBy(api, code)?.said;
}

/** What it says to do of it (`foundBy`). */
function remedyOf(api: API, code: string): string | undefined {
  return foundBy(api, code)?.remedy;
}

/** 1,600 functions, each calling the next, the last answering `last`, and a call of the first. */
function chainOf(last: string): string {
  const functions = Array.from(
    { length: CHAINED },
    (_, at) => `function f${String(at)}(): unknown { return f${String(at + 1)}(); }`,
  );
  return [...functions, `function f${String(CHAINED)}() { return ${last}; }`, 'f0();'].join('\n');
}

/** A module that calls `make` of the module `name` as it loads. */
function calling(name: string): string {
  return `import { make } from './${name}';\nmake();`;
}

/** A module whose `make` calls the one of the module `name`. */
function through(name: string): string {
  return `import { make as next } from './${name}';\nexport const make = () => next();`;
}

/** The modules `code` imports by `./<name>`. */
function importsOf(code = ''): readonly string[] {
  const named = [...code.matchAll(/(?:from|import) '\.\/(?<name>[^']+)'/gu)];
  return named.map((each) => `${each.groups?.['name'] ?? ''}.ts`);
}

describe('what a module runs as it loads', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(PASSING)('passes %s', (_what, code) => {
    expect(foundOf(api, code)).toBeUndefined();
  });

  it.each(COUNTING)('counts %s', (_what, code, said) => {
    expect(foundOf(api, code)).toBe(said);
  });

  it.each(UNSEEN)('does not see %s', (_what, code) => {
    expect(foundOf(api, code)).toBeUndefined();
  });

  it('reads a chain of 1,600 functions, of 400 calls and of 2,000 constants', () => {
    const calls = `const ALL = new Map();\nALL${".set('a', 1)".repeat(CALLS)};`;
    const constants = Array.from(
      { length: LONG },
      (_, at) => `const C${String(at + 1)} = [C${String(at)}, C${String(at)}];`,
    );
    const made = [`const C0 = 'a';`, ...constants, `C${String(LONG)}.map(String);`].join('\n');

    expect(foundOf(api, chainOf('1'))).toBeUndefined();
    expect(foundOf(api, chainOf('orm.select()'))).toBe('runs `orm.select()`');
    expect(foundOf(api, calls)).toBeUndefined();
    // Past how deep a value is read, it counts.
    expect(foundOf(api, made)).toBe(`runs \`C${String(LONG)}.map(…)\``);
  });

  it('asks for a constant of columns of a call in a table’s object alone', () => {
    expect(remedyOf(api, "sqliteTable('a', { id: id() });")).toBe('columns');
    expect(remedyOf(api, "sqliteTable('a', { id: text().default(id()) });")).toBe('columns');
    expect(remedyOf(api, 'export const same = eq(todos.title, id());')).toBe('module');
  });
});

describe('what the application’s modules run as they load', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /**
   * What the modules `sources` writes run as they load, each by its name without `.ts`, `db` the
   * database's and `todos` what a builder made; and how many times each's imports were read.
   */
  function modulesOf(sources: Readonly<Record<string, string>>) {
    const reads = new Map<string, number>();
    const codeOf = (file: string): string | undefined => sources[path.basename(file, '.ts')];
    const reached = (files: Iterable<string>): ReadonlySet<string> => {
      const all = new Set<string>();
      const queue = [...files];
      for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
        if (!all.has(file)) {
          all.add(file);
          queue.push(...importsOf(codeOf(file)));
        }
      }
      return all;
    };
    const builds = (file: string): boolean => codeOf(file)?.includes("from 'drizzle-orm") === true;
    const modules = {
      parse: (file: string) => {
        const { sourceFile } = parseModule(api, file, codeOf(file) ?? '');
        return { name: file, sourceFile };
      },
      targetOf: (specifier: string) => ({ file: importsOf(`import '${specifier}'`)[0] }),
    } as unknown as Modules;
    const loads = new ModulesAtLoad(modules, {
      builds,
      built: (_file, name) => name === 'todos',
      database: 'db.ts',
      databaseBuilds: () => [...reached(['db.ts'])].some((file) => builds(file)),
      handles: () => new Set(['orm']),
      imports: (file) => {
        reads.set(file, (reads.get(file) ?? 0) + 1);
        return importsOf(codeOf(file)).map((each) => ({ file: each, value: true }));
      },
      reached,
    });
    return { loads, reads };
  }

  const DATABASE = {
    db: "import { reactiveDb } from '@arkorlab/reactive-state/db';\nimport * as schema from './schema';\nexport const { db, orm } = await reactiveDb(schema);",
    schema:
      "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';\nexport const todos = sqliteTable('todos', { id: text() });",
  };

  const SHARES = 'which may make a query builder or read rows that every request would share';

  it('takes a module apart that reaches neither the database’s nor a builder, whatever it runs itself', () => {
    const { loads } = modulesOf({
      ...DATABASE,
      apart:
        'export class Log {}\nexport const make = () => new Log();\nexport const log = new Log();',
      board: calling('apart'),
    });

    expect(loads.firstIn(['board.ts'])).toBeUndefined();
  });

  it('takes none apart that reaches either through three modules, or in a ring of them', () => {
    const { loads } = modulesOf({
      ...DATABASE,
      a: through('b'),
      b: through('c'),
      board: calling('a'),
      c: "import { orm } from './db';\nexport const make = () => orm.select();",
      ring: `${through('round')}\nimport { todos } from './schema';`,
      round: through('ring'),
      table: calling('round'),
    });

    expect(loads.firstIn(['board.ts'])).toBe(
      `\`board.ts\` runs \`make()\`, of \`./a\`, a module that reaches the database — ${SHARES}: ${REMEDIES.module}`,
    );
    expect(loads.firstIn(['table.ts'])).toBe(
      `\`table.ts\` runs \`make()\`, of \`./round\`, a module that reaches a builder — ${SHARES}: ${REMEDIES.module}`,
    );
  });

  it('reads the database’s module, and what it reaches, beside any other', () => {
    const { loads } = modulesOf({
      ...DATABASE,
      db: `${DATABASE.db}\nimport './warm';`,
      board: 'export const BOARD = 1;',
      warm: "import { orm } from './db';\nexport const rows = orm.select();",
    });
    const warm = `\`warm.ts\` runs \`orm.select()\` — ${SHARES}: ${REMEDIES.reads}`;

    expect(loads.firstIn(['board.ts'])).toBe(warm);
    // And past a call of an operation, beside a builder.
    expect(loads.pastCall(['board.ts'], false)).toBe(warm);
  });

  it('says of a table’s column made by another module’s function what to write instead', () => {
    const { loads } = modulesOf({
      ...DATABASE,
      columns:
        "import { text } from 'drizzle-orm/sqlite-core';\nexport const id = () => text().primaryKey();",
      schema: `import { id } from './columns';\n${DATABASE.schema.replace('text() }', 'id() }')}`,
    });

    expect(loads.firstIn([])).toBe(
      `\`schema.ts\` runs \`id()\`, of \`./columns\`, a module that reaches a builder — ${SHARES}: ${REMEDIES.columns}`,
    );
  });

  it('reads what each of 2,000 modules imports twice at most, however many import it', () => {
    const modules = Array.from({ length: LONG }, (_, at): [string, string] => {
      const imported = [at + 1, at + 2, LONG - 1].filter((each) => each > at && each < LONG);
      const lines = [...new Set(imported)].map((each) => `import './m${String(each)}';`);
      return [`m${String(at)}`, [...lines, 'export const make = () => 1;'].join('\n')];
    });
    const { loads, reads } = modulesOf({
      ...DATABASE,
      ...Object.fromEntries(modules),
      board: calling('m0'),
    });

    expect(loads.firstIn(['board.ts'])).toBeUndefined();
    expect(Math.max(...reads.values())).toBeLessThanOrEqual(2);
  });
});
