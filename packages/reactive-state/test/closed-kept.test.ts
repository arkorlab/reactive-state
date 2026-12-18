import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ANSWERS, CHANGING, ITERATING } from '../src/compiler/closed-kept-lists.ts';
import { firstIn } from '../src/compiler/first-runs.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { ClosedRules } from './support/closed-rules.ts';

/**
 * The closed rule of what a module keeps between calls (`closed-kept-declared.ts`), of one module:
 * what the declaration of what it holds shows; what its top level gives a member of a function, of a
 * class or of a component; each use of a constant the code writes whole that keeps it, by what it
 * does with it, by the way the code carries it there, and by each method the rule knows; each that
 * only reads; and the known limits. What several modules do with one another's is
 * `closed-kept-modules.test.ts`'s, and what no row names `closed-kept-drawn.test.ts`'s.
 *
 * Of what the rows import, `./words` exports a JSON document again beside a constant of its own, and
 * `./table` a table of functions, a list, a `Map` and a function, `./loaders` a function that
 * answers another beside an object of a method of its name, and `./rows` functions that answer a
 * promise and a list of the language's (`MODULES`); the documents, a style sheet and an image are no
 * script's; any other specifier is a package's.
 */

/** The modules the rows import, by their names. */
const MODULES = {
  'caches.ts': 'export function push(fn: any) { fn.cache = new Map(); }',
  'holders.ts':
    "function make() { return { api: { includes(items: string[]) { items.push('x'); return true; } } }; }\nconst API = { includes(items: string[]) { items.push('x'); return true; } };\nexport const GETTING = { get api() { return API; } };\nexport const MADE = make();\nclass Holder { api = { includes(items: string[]) { items.push('x'); return true; } }; }\nfunction other(): any { return { api: [] }; }\nexport const EITHER = (globalThis as any).holder ?? make();\nexport const CONSTRUCTED = (globalThis as any).holder ?? new Holder();\nexport const LEFT = make() ?? { api: [] };\nexport const CONDITION: any = Math.random() > 1 ? other() : make();",
  'loaders.ts':
    "export function viewerName(id: string) { return id; }\nexport const labels = { getLoader() { return 'Home'; } };\nexport function getLoader() { return viewerName; }",
  'lookup.ts': "import { cache } from 'react';\nexport default cache((key: string) => key);",
  'rows.ts':
    "export function fetchRows(): Promise<string[]> { return Promise.resolve(['a']); }\nexport function rows() { return ['a', 'b'].filter(Boolean); }",
  'legacy.ts': "module.exports = { viewerName() { return 'x'; } };",
  'card.module.css': '',
  'config.yaml': '',
  'en.json': '{}',
  'logo.png': '',
  'table.ts':
    'export const api = { delete: (id: string) => id, items: [1], push: (id: string) => id } as const;\nexport const items = [1];\nexport const seen = new Map<string, string>();\nexport function add(id: string) { return id; }',
  'settings.ts':
    "export const KEY = 'k';\nexport const URLS = { a: 'x' };\nexport function helper() { return 1; }",
  'words.ts': "export { default as en } from './en.json';\nexport const title = 'Boards';",
};

/** The constants most rows use: a table, a list of objects, options, a list of texts, a `Map`. */
const TABLE =
  "const TABLE = { a: { n: 0, list: [1], label: 'A' }, b: { n: 0, list: [2], label: 'B' } };\n";
const ITEMS = "const ITEMS = [{ id: 'a', n: 0, tags: ['x'] }, { id: 'b', n: 1, tags: ['y'] }];\n";
const DEFAULTS = "const DEFAULTS = { filters: ['open'], size: 10 };\n";
const NAMES = "const NAMES = ['b', 'a'];\n";
const BY = "const BY = new Map([['a', { n: 0, label: 'A' }]]);\n";

/** Another module's function, for the rows that hand a value on to whoever may write into it. */
const SAVE = "import { save } from './save';\n";

/** Imports of Drizzle's and the database, for the rows of them. */
const DRIZZLE =
  "import { sql } from 'drizzle-orm';\nimport { todos, COUNTED, ID } from './schema';\nimport { db, orm } from './database';\n";

/** A table of Drizzle's made with a function, as one of an index or a check is, in the row. */
const INDEXED =
  "import { relations } from 'drizzle-orm';\nimport { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';\nexport const todos = sqliteTable('todos', { id: text().primaryKey(), parentId: text('parent_id') }, (table) => [index('todos_parent').on(table.parentId)]);\n";

/** The relations of `INDEXED`'s table, of `one` and `many`, as Drizzle's relational queries ask. */
const RELATED =
  'export const todoRelations = relations(todos, ({ one, many }) => ({ parent: one(todos, { fields: [todos.parentId], references: [todos.id] }), children: many(todos) }));\n';

/** An object of builders' values, each a column's builder written there, spread into a table. */
const TIMESTAMPS =
  "import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';\nconst timestamps = { createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at') };\nexport const todos = sqliteTable('todos', { id: text().primaryKey(), ...timestamps });\n";

/** A function of the application's that writes a member of what it is handed. */
const MARK = "function mark(value: any) { value.last = 'x'; }\n";

/** An object of the to-dos' columns, which a query selects. */
const FIELDS = 'const FIELDS = { id: todos.id };\n';

/** The to-dos' columns but the title, taken apart of what `getTableColumns` answers. */
const COLUMNS = `${DRIZZLE}import { getTableColumns } from 'drizzle-orm';\nconst { title, ...rest } = getTableColumns(todos);\n`;

/** A module's own table of a column of an enumeration's values, and a list of objects made of them. */
const OPTIONS =
  "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';\nexport const todos = sqliteTable('todos', { id: text().primaryKey(), status: text({ enum: ['open', 'done'] }) });\nconst OPTIONS = { status: todos.status.enumValues.map((value) => ({ value, selected: false })) };\n";

/** What a pattern takes apart of what `getTableColumns` answers, a pattern within it among it. */
const NESTED = `${DRIZZLE}import { getTableColumns } from 'drizzle-orm';\nconst { status: { enumValues: statuses } } = getTableColumns(todos) as any;\n`;

/** What a row says, its module, and the name it is kept by; none of no state. */
type Row = readonly [string, string, string | undefined];

/** The row of a class of `Intl`'s, made and called, whatever it is handed. */
function formatted(name: string): Row {
  const source = `import { locale } from './locale';\nconst MADE = new Intl.${name}(locale(), { style: 'x' });\nexport const called = Intl.${name}('ja');`;
  return [`\`Intl.${name}\``, source, undefined];
}

/** The classes of `Intl`'s whose instances nothing changes. */
const FORMATS = [
  'Collator',
  'DateTimeFormat',
  'DisplayNames',
  'DurationFormat',
  'ListFormat',
  'NumberFormat',
  'PluralRules',
  'RelativeTimeFormat',
  'Segmenter',
] as const;

/** What the declaration shows of what a module holds, which nothing in the row uses. */
const DECLARED: readonly Row[] = [
  // State, whatever the code does with it.
  ['a `let`', 'export let count = 0;', 'count'],
  ['a `var` in a block', 'if (true) { var held = 1; }', 'held'],
  ['what a call answers', "import { make } from './make';\nexport const made = make();", 'made'],
  [
    'an instance of a class',
    "import { Store } from './store';\nconst store = new Store();",
    'store',
  ],
  ['a `WeakMap`', 'const cache = new WeakMap();', 'cache'],
  ['a class of static state', 'export class Registry { static items = []; }', 'Registry'],
  ['a namespace', 'export namespace Space { export const n = 1; }', 'Space'],
  [
    'a default of what a call answers',
    "import { make } from './make';\nexport default make();",
    'default',
  ],
  ['the first in order', 'export const LIMIT = 1;\nexport let later = 0;\nlet last = 0;', 'later'],
  ['the global object by a name', 'export const shared = globalThis as any;', 'shared'],
  ['a member of the global object', 'export const held = (globalThis as any).held;', 'held'],
  ['a global of the application’s', 'export const held = HELD;', 'held'],
  ['the environment whole', 'export const env = process.env;', 'env'],
  ['the environment, of a pattern of `process`', 'export const { env } = process;', 'env'],
  ['the rest of the environment', 'export const { SITE_URL, ...rest } = process.env;', 'SITE_URL'],
  [
    'a default of one, that nothing shows',
    "import { make } from './make';\nexport const { SITE = make() } = process.env as any;",
    'SITE',
  ],
  [
    'the rest a pattern takes, an object of its own',
    'const { label, ...rest } = { label: "x", size: 1 };',
    'label',
  ],
  [
    'the rest of a list, within a pattern',
    'const { tags: [first, ...others] } = { tags: ["a", "b"] };',
    'first',
  ],
  // State: what a method named as the language's answers, of a value that is none of the language's.
  [
    'what a method of an object answers, named as text’s',
    'const index = { search: (text: string) => ({ text }) };\nexport const HITS = index.search("x");',
    'HITS',
  ],
  [
    'the same of an object within a table',
    'const tools = { index: { search: (text: string) => ({ text }) }, name: "x" };\nexport const HITS = tools.index.search("x");',
    'HITS',
  ],
  [
    'the same of an object a pattern takes out',
    'const { index } = { index: { search: (text: string) => ({ text }) } };\nexport const HITS = index.search("x");',
    'HITS',
  ],
  [
    'the same, written in it as a method',
    'const index = { search(text: string) { return { text }; } };\nexport const HITS = index.search("x");',
    'HITS',
  ],
  [
    'the same of what a library makes',
    'import { createContext } from "react";\nconst index: any = createContext("x");\nexport const HITS = index.search("x");',
    'HITS',
  ],
  [
    'the same of either of two',
    'const index: any = process.env["X"] ? { search: (text: string) => ({ text }) } : "x";\nexport const HITS = index.search("x");',
    'HITS',
  ],
  [
    'the same, put in its object as the module loads',
    'const index: any = {};\nindex.search = (text: string) => ({ text });\nexport const HITS = index.search("x");',
    'HITS',
  ],
  [
    'the same, put in a pattern as the module loads',
    'const word: any = new RegExp("a");\nword.toString = () => ({ n: 0 });\nexport const HITS = word.toString();',
    'HITS',
  ],
  [
    'the same of a package’s',
    "import { menu } from 'menu';\nexport const ITEMS = menu.normalize();",
    'ITEMS',
  ],
  ['what a pattern matched', "export const PARTS = 'a-b'.match(/-/);", 'PARTS'],
  [
    'a list sorted by its name, which is the same list',
    "const TAGS = 'b,a'.split(',');\nexport const SORTED = TAGS.sort();",
    'SORTED',
  ],
  [
    'an element of a `Map`',
    "const BY = new Map([['a', { n: 0 }]]);\nexport const FIRST = BY.get('a');",
    'FIRST',
  ],
  [
    'what a function named as the language’s answers',
    "import { Number } from './number';\nexport const SIZE = Number('1');",
    'SIZE',
  ],
  [
    'a list of objects computed as it loads',
    'export const LINKS = Object.keys({ a: 1 }).map((id) => ({ id }));',
    'LINKS',
  ],
  ['a decoder, which holds what it was fed', 'const decoder = new TextDecoder();', 'decoder'],
  ['a copy the language makes', 'const COPY = structuredClone({ n: 0 });', 'COPY'],
  [
    'the rest a pattern takes, an object of its own',
    'const { label, ...rest } = { label: "x", size: 1 };',
    'label',
  ],
  [
    'the rest of a list, within a pattern',
    'const { tags: [first, ...others] } = { tags: ["a", "b"] };',
    'first',
  ],
  // State: of a function that says `this`, which may write what it is called of.
  [
    'a method that writes by `super`',
    'const held = { last: "", set(name: string) { super.last = name; } };',
    'held',
  ],
  [
    'a method of a class’s prototype',
    'class Cart { items: string[] = []; add(id: string) { this.items.push(id); } }\nconst cart = { add: Cart.prototype.add, items: [] };',
    'cart',
  ],
  [
    'the same, by a pattern',
    'class Cart { items: string[] = []; add(id: string) { this.items.push(id); } }\nconst { add } = Cart.prototype;',
    'add',
  ],
  [
    'a class’s own method',
    'class Cart { static add(this: any, id: string) { this.items.push(id); } }\nconst cart = { add: Cart.add, items: [] };',
    'cart',
  ],
  [
    'the same, by another name of the class',
    'class Cart { static add(this: any, id: string) { this.items.push(id); } }\nconst Other = Cart;\nconst cart = { add: Other.add, items: [] };',
    'cart',
  ],
  [
    'a package’s class’s method',
    "import { EventEmitter } from 'events';\nconst bus = { emit: EventEmitter.prototype.emit };",
    'bus',
  ],
  [
    'a method of the language’s that changes a value',
    'const held = { length: 0, push: Array.prototype.push };',
    'held',
  ],
  ['the same, by a pattern', 'const { push } = Array.prototype;', 'push'],
  [
    'a method of the language’s that hands each element on',
    "const ITEMS = [{ last: '' }];\nconst VIEW = { 0: ITEMS[0], length: 1, forEach: Array.prototype.forEach };",
    'VIEW',
  ],
  ['the same that answers each, by a pattern', 'const { map } = Array.prototype;', 'map'],
  [
    'a method of the language’s that answers an element of what it is called on',
    "const ITEMS = [{ last: '' }];\nconst VIEW = { 0: ITEMS[0], length: 1, at: Array.prototype.at };",
    'VIEW',
  ],
  [
    'a class’s own method, of either of two classes',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nclass B { static add(this: any, id: string) { this.items.push(id); } }\nconst Either = process.env.ZZ ? A : B;\nconst cart = { add: Either.add, items: [] };',
    'cart',
  ],
  [
    'the same, of a class a table holds',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nconst HOLD = { kind: A };\nconst cart = { add: HOLD.kind.add, items: [] };',
    'cart',
  ],
  [
    'the same, of a table frozen',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nconst HOLD = Object.freeze({ kind: A });\nconst cart = { add: HOLD.kind.add, items: [] };',
    'cart',
  ],
  [
    'the same, of a class a table holds by its name',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nconst HOLD = { A };\nconst cart = { add: HOLD.A.add, items: [] };',
    'cart',
  ],
  [
    'the same, of a class a table holds, of a name a pattern takes',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nconst HOLD = { kind: A };\nconst { kind } = HOLD;\nconst cart = { add: kind.add, items: [] };',
    'cart',
  ],
  [
    'the same, of a list’s pattern',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nconst KINDS = [A];\nconst [first] = KINDS;\nconst cart = { add: first.add, items: [] };',
    'cart',
  ],
  [
    'the same, of a class a list holds',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nconst KINDS = [A];\nconst cart = { add: KINDS[0].add, items: [] };',
    'cart',
  ],
  [
    'the same, of a class a list holds, read by an index written as text',
    "class A { static add(this: any, id: string) { this.items.push(id); } }\nconst KINDS = [A];\nconst cart = { add: KINDS['0'].add, items: [] };",
    'cart',
  ],
  [
    'the same, of a class `Object.assign` gives a component',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nfunction CardRoot() { return null; }\nconst Card = Object.assign(CardRoot, { Kind: A });\nconst cart = { add: Card.Kind.add, items: [] };',
    'cart',
  ],
  [
    'the same, of a class spread into a table',
    'class A { static add(this: any, id: string) { this.items.push(id); } }\nconst BASE = { kind: A };\nconst HOLD = { ...BASE };\nconst cart = { add: HOLD.kind.add, items: [] };',
    'cart',
  ],
  ['a method of a name the code computes', 'const held = { run: (Array as any)[name()] };', 'held'],
  [
    'what `??=` answers of a `let`',
    'let shared: any;\nconst cache = (shared ??= { n: 0 });',
    'shared',
  ],
  // State: of a class that writes a member of itself, which no static field declares.
  [
    'a class’s static method that keeps its instance by `this`',
    'export class Cart {\n  static getInstance() {\n    if (!(this as any).instance) (this as any).instance = new Cart();\n    return (this as any).instance;\n  }\n  items: string[] = [];\n}',
    'Cart',
  ],
  [
    'a list by `??=` of `this`',
    'export class Registry { static remember(name: string) { ((this as any).seen ??= []).push(name); } }',
    'Registry',
  ],
  [
    'the same, of a class exported by default',
    'export default class { static remember(name: string) { ((this as any).seen ??= []).push(name); } }',
    'default',
  ],
  [
    'the same, of a constant’s class',
    'export const Registry = class { static remember(name: string) { ((this as any).seen ??= []).push(name); } };',
    'Registry',
  ],
  [
    'the same, of either of two classes',
    'export const Registry = process.env.ZZ ? class { static set(name: string) { (this as any).last = name; } } : class {};',
    'Registry',
  ],
  [
    'the same, of a table’s class',
    'export const STORES = { Registry: class { static set(name: string) { (this as any).last = name; } } };',
    'STORES',
  ],
  [
    'a member of `super`',
    'class Base {}\nexport class Registry extends Base { static set(name: string) { super.last = name; } }',
    'Registry',
  ],
  [
    'a member of `this` by `Object.assign`',
    'export class Registry { static set(name: string) { Object.assign(this, { last: name }); } }',
    'Registry',
  ],
  [
    'a member of `this` by another name of it',
    'export class Registry { static set(name: string) { const self: any = this; self.last = name; } }',
    'Registry',
  ],
  [
    'the same, of a name given `this` by an assignment',
    'export class Registry { static set(name: string) { let self: any; self = this; self.last = name; } }',
    'Registry',
  ],
  [
    'a member of `this` in an arrow',
    'export class Registry { static set(name: string) { [name].forEach((each) => { (this as any).last = each; }); } }',
    'Registry',
  ],
  [
    'a member of `this` by a static accessor’s setter',
    'export class Registry { static set last(name: string) { (this as any).held = name; } }',
    'Registry',
  ],
  [
    'a member of `this.constructor`, of an instance’s method',
    'export class Counter { bump(name: string) { (this.constructor as any).last = name; } }',
    'Counter',
  ],
  [
    'a member of the `constructor` of another name of `this`',
    'export class Counter { bump(name: string) { const self = this; (self.constructor as any).last = name; } }',
    'Counter',
  ],
  [
    'the same, by a key written, and by `Object.assign`',
    "export class Counter { bump(name: string) { const self: any = this; self['constructor'].last = name; } reset() { const self = this; Object.assign(self.constructor, { last: '' }); } }",
    'Counter',
  ],
  [
    'the same, in a function of the method’s',
    'export class Counter { bump(name: string) { const self = this; [1].forEach(function () { (self.constructor as any).last = name; }); } }',
    'Counter',
  ],
  // State, for one value within it.
  [
    'a method that says `this`',
    'export const counter = { n: 0, next() { return (this as any).n++; } };',
    'counter',
  ],
  [
    'a function’s name that says `this`',
    'function next(this: any) { this.n += 1; }\nexport const counter = { n: 0, next };',
    'counter',
  ],
  [
    'the same of a constant',
    'const next = function (this: any) { this.n += 1; };\nexport const counter = { n: 0, next };',
    'counter',
  ],
  ['an accessor', 'export const box = { get n() { return 1; } };', 'box'],
  [
    'a prototype given',
    `${DEFAULTS}export const options: any = { __proto__: DEFAULTS, size: 20 };`,
    'options',
  ],
  [
    'what a call answers within it',
    "import { make } from './make';\nexport const box = { next: make() };",
    'box',
  ],
  [
    'a spread of what a call answers',
    "import { make } from './make';\nexport const list = [...make()] as const;",
    'list',
  ],
  [
    'what a call answers, or a name',
    "import { make } from './make';\nimport { other } from './other';\nexport const held = other ?? make();",
    'held',
  ],
  [
    'a name of what a call answers',
    "import { make } from './make';\nconst made = make();\nexport const box = { made } as const;",
    'made',
  ],
  [
    'a default within a pattern',
    "import { make } from './make';\nimport { other } from './other';\nexport const { a = make() } = other;",
    'a',
  ],
  // None: no code changes it.
  ['a primitive constant', "export const LIMIT = 10;\nexport const name = 'x';", undefined],
  ['either of two primitives', 'export const LIMIT = 10 || 20;', undefined],
  ['a function', 'export function f() { return 1; }\nexport const g = () => 2;', undefined],
  ['a class of no static state', 'export class Plain { n = 0; }', undefined],
  [
    'a class whose static methods read `this`',
    'export class HttpError extends Error {\n  static is(error: unknown) { return error instanceof this; }\n  static create() { return new this(); }\n  static label() { return this.name; }\n  set(name: string) { (this as any).last = name; }\n}',
    undefined,
  ],
  [
    'a class whose static factory names `this` to make an instance of it',
    'export class Model { static create() { const ModelClass = this; return new ModelClass(); } }',
    'Model',
  ],
  [
    'a class whose static factory writes a member of the instance it makes',
    "export class Model { id = ''; static create(id: string) { const made = new this(); made.id = id; return made; } }",
    undefined,
  ],
  [
    'a class a function makes each time it is called',
    'export function make() { return class { static set(name: string) { (this as any).last = name; } }; }',
    undefined,
  ],
  [
    'a variable of the environment a table holds, read by its place',
    "const ENV = { key: process.env.NEXT_PUBLIC_KEY ?? '' };\nexport const KEY = ENV.key;\nexport const LENGTH = KEY.length;",
    undefined,
  ],
  [
    'a text of a table beside a class it holds, read by its place',
    "class Kind {}\nconst HOLD = { kind: Kind, label: { text: 'x' } };\nexport const TEXT = HOLD.label.text;",
    undefined,
  ],
  [
    'a class whose static method makes a function of a `this` of its own',
    'export class Make { static marker(name: string) { return function (this: any) { this.last = name; }; } }',
    undefined,
  ],
  [
    'a component of parts, by `Object.assign`',
    'function CardRoot() { return null; }\nfunction CardTitle() { return null; }\nexport const Card = Object.assign(CardRoot, { Title: CardTitle });',
    undefined,
  ],
  ['an enum', 'export enum Mode { A }', undefined],
  ['an import', "import { other } from './other';\nexport { other };", undefined],
  ['a default of a name', 'const f = () => 1;\nexport default f;', undefined],
  ['a declaration', 'declare const held: { n: number };', undefined],
  ['a pattern of no flag, and of `i`', 'const A = /a/;\nconst B = /b/i;', undefined],
  [
    'an element of React’s',
    "import { Icon } from './icon';\nconst LINKS = [{ href: '/' }];\nexport const LOGO = <Icon links={LINKS} {...LINKS[0]}>{LINKS.length}</Icon>;",
    undefined,
  ],
  [
    'a variable of the environment',
    "export const SITE = process.env['SITE_URL'] ?? 'http://localhost';",
    undefined,
  ],
  ['a constant of the language’s', 'export const MOST = Number.MAX_SAFE_INTEGER;', undefined],
  [
    'what a function of the language’s answers, a primitive',
    "import { read } from './read';\nexport const SIZE = Number(process.env['SIZE'] ?? '20') || 20;\nexport const BETA = Boolean(read());\nexport const TEXT = JSON.stringify(read());\nexport const PART = encodeURIComponent(String(read()));\nexport const AT = Date.UTC(2026, 0, 1);\nexport const TEN = parseInt('10', 10);\nexport const KEY = Symbol('key');\nexport const BIG = BigInt(1);",
    undefined,
  ],
  [
    'the greatest of a list',
    'const SIZES = [1, 2, 3];\nexport const WIDEST = Math.max(...SIZES);',
    undefined,
  ],
  [
    'what a method of a text’s answers, a primitive',
    "const NAME = 'Boards';\nconst LABELS = { open: 'Open', sub: { of: 'x' } };\nexport const SLUG = NAME.toLowerCase();\nexport const FIRST = NAME.slice(0, 1);\nexport const URL = (process.env['URL'] ?? '').trim().replace(/x/, '');\nexport const UP = LABELS.open.toUpperCase();\nexport const OF = LABELS.sub.of.trim();\nexport const FIXED = (10).toFixed(2);",
    undefined,
  ],
  [
    'what a method answers of a variable of the environment, or else of a text by its name',
    "const LOCAL = 'http://localhost';\nexport const { SITE_URL = LOCAL, PORT } = process.env;\nconst ORIGIN = process.env['ORIGIN'] ?? LOCAL;\nexport const HOST = SITE_URL.replace('http://', '');\nexport const HOME = ORIGIN.trim();",
    undefined,
  ],
  [
    'what a method answers of a table’s text, by a pattern, and of a list frozen, or none',
    "const { open } = { open: 'Open' };\nconst TAGS = Object.freeze(['x', 'y']);\nconst ADMINS = process.env['ADMINS']?.split(',') ?? [];\nexport const UP = open.toUpperCase();\nexport const TITLE = TAGS.join(' | ');\nexport const IS = ADMINS.includes('x');",
    undefined,
  ],
  [
    'what a method of a list’s answers, a primitive',
    "const TAGS = ['x', 'y'];\nconst PLANS = [{ id: 'a', paid: true }];\nexport const TITLE = ['Boards', 'Home'].join(' | ');\nexport const IS = TAGS.includes('x');\nexport const PAID = PLANS.some((each) => each.paid);\nexport const COUNT = Object.keys({ a: 1 }).length;\nexport const FIRST = 'a,b'.split(',')[0];",
    undefined,
  ],
  [
    'what a method of a date’s, a URL’s and a `Set`’s answers, a primitive',
    "const ORIGIN = new URL('https://example.com/');\nconst ROLES = new Set(['owner']);\nexport const AT = new Date('2026-01-01').getTime();\nexport const HOST = ORIGIN.href.replace('https://', '');\nexport const TAGS = ORIGIN.searchParams.toString();\nexport const IS = ROLES.has('owner');",
    undefined,
  ],
  [
    'variables of the environment, of a pattern',
    "export const { NODE_ENV, SITE_URL = 'http://localhost', PORT: port } = process.env;",
    undefined,
  ],
  ['an encoder, which holds nothing', 'const encoder = new TextEncoder();', undefined],
  [
    'methods of the language’s that only read',
    'const { hasOwnProperty } = Object.prototype;\nconst toText = Object.prototype.toString;\nconst parse = JSON.parse;\nconst { PI } = Math;',
    undefined,
  ],
  [
    'components of a package’s, and of a function’s',
    "import * as DialogPrimitive from '@radix-ui/react-dialog';\nimport { Layout } from 'antd';\nfunction Card() { return null; }\nfunction Title() { return null; }\nCard.Title = Title;\nconst Dialog = DialogPrimitive.Root;\nconst { Header, Footer } = Layout;\nconst Heading = Card.Title;",
    undefined,
  ],
  // None: the code writes it whole, and here uses it nowhere.
  ['an object', 'export const box = { n: 0, inner: { list: [1] } };', undefined],
  ['a list', 'const list = [1, [2]];', undefined],
  [
    'a `Map`, and a `Set`',
    "const by = new Map([['a', { n: 0 }]]);\nconst seen = new Set<string>();",
    undefined,
  ],
  ['a pattern of the flag `g`', 'const WORD = /a/g;', undefined],
  [
    'a list of text made there, and a `Set` of one',
    "const KEYS = Object.keys({ a: 1 }).sort();\nconst ADMINS = new Set((process.env['ADMINS'] ?? '').split(','));",
    undefined,
  ],
  [
    'a date, a URL and a pattern made of text',
    "const RELEASED = new Date('2026-01-01');\nconst ORIGIN = new URL('https://example.com/');\nconst WORD = new RegExp('a', 'g');",
    undefined,
  ],
  [
    'functions within it',
    'export const table = { add: (n: number) => n + 1, label() { return 1; }, of: function () { return 2; } };',
    undefined,
  ],
  ['a default of an object', 'export default { n: 0 };', undefined],
  [
    'a literal frozen',
    "export const box = Object.freeze({ n: 0, inner: { label: 'a' } });",
    undefined,
  ],
  ['a literal `as const`', "export const list = ['a', { n: [1, null] }] as const;", undefined],
  [
    '`as const satisfies`',
    'export const box = { n: 0 } as const satisfies Record<string, number>;',
    undefined,
  ],
  [
    'a cast',
    'export const box = { m: {} as Record<string, string> } as const as unknown;',
    undefined,
  ],
  [
    'either of two, one a name',
    "const DARK = { bg: 'black' };\nexport const theme = process.env.DARK ? DARK : { bg: 'white' };",
    undefined,
  ],
  [
    'names, and members of them',
    "import { Icon } from './icon';\nimport * as icons from 'icons';\nconst LIMIT = { n: 1 };\nexport const table = { Icon, home: icons.Home, limit: LIMIT.n, limits: [LIMIT] };",
    undefined,
  ],
  [
    'spreads of a name and of a literal',
    "import { BASE } from './base';\nexport const list = [...BASE, ...['a'], 'b'];\nexport const box = { ...BASE, n: 0 };",
    undefined,
  ],
  [
    'another name’s value',
    "import { other } from './other';\nexport const held = other;",
    undefined,
  ],
  [
    'a package’s component by another name',
    "import NextLink from 'next/link';\nexport const Link = NextLink;",
    undefined,
  ],
  [
    'the names of a pattern',
    "const THEME = { dark: { bg: 'black' }, light: { bg: 'white' } };\nexport const { dark, light: { bg = 'grey' } } = THEME;",
    undefined,
  ],
  // None: what a library makes holds no data of the application's.
  [
    'a font',
    "import { Inter } from 'next/font/google';\nimport localFont from 'next/font/local';\nconst inter = Inter({ subsets: ['latin'] });\nconst sans = localFont({ src: './sans.woff2' });",
    undefined,
  ],
  [
    'a component loaded later',
    "import dynamic from 'next/dynamic';\nimport { lazy } from 'react';\nconst Chart = dynamic(() => import('./chart'), { ssr: false });\nconst Map = lazy(() => import('./map'));",
    undefined,
  ],
  [
    'what React makes',
    "import * as React from 'react';\nimport { cache, createContext, memo } from 'react';\nconst Theme = createContext({ dark: false });\nconst Row = memo(function Row() { return null; });\nconst load = cache(async (id: string) => id);\nconst Field = React.forwardRef(() => null);",
    undefined,
  ],
  [
    'such a value in a table',
    "import { Inter } from 'next/font/google';\nexport const FONTS = { sans: Inter({ subsets: ['latin'] }) };",
    undefined,
  ],
  [
    'another export of such a library',
    "import { createElement } from 'react';\nconst made = createElement('p');",
    'made',
  ],
  [
    'a function of the same name',
    "import { cache } from './cache';\nconst load = cache(() => 1);",
    'load',
  ],
  // None: a format of `Intl`'s, whatever it is made of.
  ...FORMATS.map((name) => formatted(name)),
  [
    'a class of another `Intl`',
    "import { Intl } from './intl';\nconst YEN = new Intl.NumberFormat('ja-JP');",
    'YEN',
  ],
  ['another class of `Intl`', "const JA = new Intl.Locale('ja-JP');", 'JA'],
  // Of Drizzle's.
  [
    'a table a builder made',
    "import { sqliteTable } from 'drizzle-orm/sqlite-core';\nexport const todos = sqliteTable('todos', {});\nexport const schema = { todos };",
    undefined,
  ],
  [
    'the same, of columns of a function written there, and a function of its own',
    "import { sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';\nexport const todos = sqliteTable('todos', { id: text().primaryKey().$defaultFn(() => crypto.randomUUID()), title: text('title').notNull() }, (table) => [uniqueIndex('title').on(table.title)]);\nexport const schema = { todos };",
    undefined,
  ],
  [
    'a table of the database',
    "import { db } from './database';\nexport const rows = db.todos;",
    undefined,
  ],
  ['an object of builders’ values written there, spread into a table', TIMESTAMPS, undefined],
  [
    'the same, read by its member',
    "import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';\nconst timestamps = { createdAt: integer('created_at').notNull() };\nexport const todos = sqliteTable('todos', { id: text().primaryKey(), createdAt: timestamps.createdAt });",
    undefined,
  ],
  [
    'a list of builders’ values written there',
    "import { asc, desc } from 'drizzle-orm';\nimport { todos } from './schema';\nexport const ORDER = [asc(todos.id), desc(todos.title)];",
    undefined,
  ],
  [
    'an object of fragments written there',
    "import { sql } from 'drizzle-orm';\nexport const COUNTS = { total: sql<number>`count(*)`, done: sql<number>`count(*) filter (where done)` };",
    undefined,
  ],
  ['a pattern of what `getTableColumns` answers, of a rest', COLUMNS, undefined],
  [
    'an object of builders’ values and a `Map`',
    "import { integer } from 'drizzle-orm/sqlite-core';\nconst timestamps = { createdAt: integer('created_at'), cache: new Map() };",
    'timestamps',
  ],
  [
    'an object of builders’ values and a method',
    "import { integer } from 'drizzle-orm/sqlite-core';\nconst timestamps = { createdAt: integer('created_at'), key(id: string) { return id; } };",
    'timestamps',
  ],
  [
    'a list of builders’ values and an object',
    "import { asc } from 'drizzle-orm';\nimport { todos } from './schema';\nconst ORDER = [asc(todos.id), { n: 1 }];",
    'ORDER',
  ],
  [
    'a list of a builder’s value read on, of a method of the language’s',
    "import { sql } from 'drizzle-orm';\nconst CHUNKS = { all: sql`count(*)`.queryChunks.slice() };",
    'CHUNKS',
  ],
  [
    'a pattern of what another call answers, of a rest',
    "import { load } from './load';\nconst { a, ...rest } = load();",
    'a',
  ],
  [
    'a pattern of what `getTableColumns` answers, of a default no builder made',
    `${DRIZZLE}import { getTableColumns } from 'drizzle-orm';\nimport { load } from './load';\nconst { title = load(), ...rest } = getTableColumns(todos);`,
    'title',
  ],
  [
    'a pattern of what `getTableConfig` answers',
    "import { getTableConfig } from 'drizzle-orm/sqlite-core';\nimport { todos } from './schema';\nconst { columns } = getTableConfig(todos);",
    'columns',
  ],
  [
    'an object of what the language’s method makes of a list a table’s column holds',
    OPTIONS,
    'OPTIONS',
  ],
  [
    'an object of what the language’s method makes of a list a constant of a builder’s value holds',
    "import { sql } from 'drizzle-orm';\nconst COUNTED = sql`count(*)`;\nconst CHUNKS = { all: COUNTED.queryChunks.slice() };",
    'CHUNKS',
  ],
  [
    'an object of what a record of columns holds, spread',
    `${DRIZZLE}import { getTableColumns } from 'drizzle-orm';\nconst FIELDS = { ...getTableColumns(todos) };`,
    'FIELDS',
  ],
  ['a pattern within a pattern of what `getTableColumns` answers', NESTED, 'statuses'],
  [
    'a rest within a pattern of what `getTableColumns` answers',
    `${DRIZZLE}import { getTableColumns } from 'drizzle-orm';\nconst { title: { ...titled }, ...rest } = getTableColumns(todos) as any;`,
    'titled',
  ],
  // Of a document, and of what is none of the application's data.
  [
    'a JSON document by a name',
    "import en from './en.json';\nimport * as words from './words';\nexport const WORDS = { en, title: words.title };\nexport const save = en.save;",
    undefined,
  ],
  [
    'a style sheet’s names, and an image',
    "import styles from './card.module.css';\nimport logo from './logo.png';\nexport const CLASSES = { logo, root: styles.root };",
    undefined,
  ],
];

/** What a use of a constant does that keeps it. */
const KEPT: readonly Row[] = [
  // A write in place.
  ['a member assigned', `${TABLE}export function f() { TABLE.a.n = 1; }`, 'TABLE'],
  [
    'a member assigned by a key',
    `${TABLE}export function f(key: string, field: string) { (TABLE as any)[key][field] = 1; }`,
    'TABLE',
  ],
  ['a compound assignment', `${TABLE}export function f(key: 'a') { TABLE[key].n ||= 2; }`, 'TABLE'],
  ['a member counted', `${TABLE}export function f() { TABLE.a.n++; --TABLE.b.n; }`, 'TABLE'],
  ['a member deleted', `${TABLE}export function f() { delete (TABLE as any).a; }`, 'TABLE'],
  ['a list’s length', `${NAMES}export function f() { NAMES.length = 0; }`, 'NAMES'],
  ['a list pattern’s target', `${TABLE}export function f() { [TABLE.a.n] = [1]; }`, 'TABLE'],
  [
    'an object pattern’s target',
    `${TABLE}export function f(given: any) { ({ n: TABLE.a.n } = given); }`,
    'TABLE',
  ],
  [
    'a loop’s target',
    `${TABLE}export function f() { for (TABLE.a.n of [1, 2]) { void 0; } }`,
    'TABLE',
  ],
  [
    'two elements exchanged',
    `${ITEMS}export function f() { [ITEMS[0], ITEMS[1]] = [ITEMS[1]!, ITEMS[0]!]; }`,
    'ITEMS',
  ],
  [
    'a cache kept by its key',
    'const CACHE: Record<string, string> = {};\nexport function f(id: string) { return (CACHE[id] ??= id); }',
    'CACHE',
  ],
  ['a changing method', `${NAMES}export function f(name: string) { NAMES.push(name); }`, 'NAMES'],
  ['a changing method by a key', `${NAMES}export function f() { NAMES['reverse'](); }`, 'NAMES'],
  [
    'a method by a key it computes',
    `${NAMES}export function f(key: 'push') { NAMES[key]('x'); }`,
    'NAMES',
  ],
  [
    'a changing method that answers it',
    `${ITEMS}export function f() { return ITEMS.sort((a, b) => a.n - b.n)[0]!.id; }`,
    'ITEMS',
  ],
  [
    'a `Map` set',
    'const CACHE = new Map<string, string>();\nexport function f(id: string) { return CACHE.get(id) ?? CACHE.set(id, id).get(id); }',
    'CACHE',
  ],
  [
    'a `Set` added to',
    'const SEEN = new Set<string>();\nexport function f(id: string) { if (!SEEN.has(id)) SEEN.add(id); return 1; }',
    'SEEN',
  ],
  [
    'a method the rule does not know',
    'const CACHE = new Map<string, string>();\nexport function f(id: string) { (CACHE as any).getOrInsert(id, id); }',
    'CACHE',
  ],
  [
    '`flat` of a depth',
    'const DEEP = [[[{ n: 0 }]]];\nexport function f() { DEEP.flat(2)[0]!.n = 1; }',
    'DEEP',
  ],
  [
    'a pattern of the flag `g` tested',
    'const WORD = /a/g;\nexport function f(text: string) { return WORD.test(text); }',
    'WORD',
  ],
  [
    'a pattern of the flag `y` replaced by',
    "const WORD = /a/y;\nexport function f(text: string) { return text.replace(WORD, ''); }",
    'WORD',
  ],
  [
    '`Object.assign` into it',
    `${TABLE}export function f() { Object.assign(TABLE.a, { n: 1 }); }`,
    'TABLE',
  ],
  [
    '`Object.freeze` of it, each time a function is called',
    `${TABLE}export function f() { return Object.freeze(TABLE); }`,
    'TABLE',
  ],
  [
    '`Object.seal` of a member of it, and `Reflect.preventExtensions`',
    `${TABLE}export function f() { Object.seal(TABLE.a); return Reflect.preventExtensions(TABLE); }`,
    'TABLE',
  ],
  [
    'a changing method of a list called as a template’s tag',
    `const SEEN: unknown[] = [];\nexport function f(id: string) { SEEN.push\`\${id}\`; return SEEN.length; }`,
    'SEEN',
  ],
  [
    'a `Map`’s `set` called as a template’s tag',
    `const SEEN = new Map<unknown, string>();\nexport function f(id: string) { SEEN.set\`\${id}\`; return SEEN.size; }`,
    'SEEN',
  ],
  [
    '`Object.defineProperty`',
    `${TABLE}export function f() { Object.defineProperty(TABLE.a, 'n', { value: 1 }); }`,
    'TABLE',
  ],
  ['`Reflect.set`', `${TABLE}export function f() { Reflect.set(TABLE, 'a', null); }`, 'TABLE'],
  [
    'a method borrowed',
    `${NAMES}export function f() { Array.prototype.push.call(NAMES, 'x'); }`,
    'NAMES',
  ],
  [
    'a method of its own borrowed',
    `${NAMES}export function f() { NAMES.push.apply(NAMES, ['x']); }`,
    'NAMES',
  ],
  [
    'a method of its own bound',
    `${NAMES}export function f() { const push = NAMES.push.bind(NAMES); push('x'); }`,
    'NAMES',
  ],
  [
    'a list `as const`, of another type',
    'const LIST: string[] = [] as const;\nexport function f(name: string) { LIST.push(name); }',
    'LIST',
  ],
  [
    'a member of one `as const`, of another type',
    'const BOX: { n: number } = { n: 0 } as const;\nexport function f() { BOX.n = 1; }',
    'BOX',
  ],
  [
    'a list within one `as const`',
    "const BOX: { items: number[]; sort: string } = { items: [2, 1], sort: 'asc' } as const;\nexport function f() { BOX.items.sort(); }",
    'BOX',
  ],
  [
    'a `Map` within one `as const`',
    'const BOX = { by: new Map<string, string>() } as const;\nexport function f(k: string) { BOX.by.set(k, k); }',
    'BOX',
  ],
  [
    'an object within one frozen',
    'const BOX = Object.freeze({ inner: { n: 0 } });\nexport function f() { BOX.inner.n += 1; }',
    'BOX',
  ],
  [
    'a store of methods',
    "const cart = { items: ['a'], add(id: string) { cart.items.push(id); } };\nexport function f(id: string) { cart.add(id); }",
    'cart',
  ],
  // Into what the language made there.
  [
    'a key added to a list of keys',
    `${TABLE}const KEYS = Object.keys(TABLE);\nexport function f(key: string) { KEYS.push(key); }`,
    'KEYS',
  ],
  [
    'a name added to a `Set` of text split',
    "const ADMINS = new Set((process.env['ADMINS'] ?? '').split(','));\nexport function f(name: string) { ADMINS.add(name); }",
    'ADMINS',
  ],
  [
    'a date set',
    "const RELEASED = new Date('2026-01-01');\nexport function f() { RELEASED.setHours(0); }",
    'RELEASED',
  ],
  [
    'a member of a URL',
    "const ORIGIN = new URL('https://example.com/');\nexport function f(path: string) { ORIGIN.pathname = path; return fetch(ORIGIN); }",
    'ORIGIN',
  ],
  [
    'a date in a `Map`',
    "const AT = new Map([['a', new Date(0)]]);\nexport function f(time: number) { AT.get('a')!.setTime(time); }",
    'AT',
  ],
  [
    'the params of a URL, by a name of their own',
    "const { searchParams } = new URL('https://example.com/');\nexport function f(tag: string) { searchParams.set('tag', tag); }",
    'searchParams',
  ],
  [
    'the params of a URL',
    "const ORIGIN = new URL('https://example.com/');\nexport function f(tag: string) { const { searchParams } = ORIGIN; searchParams.append('tag', tag); }",
    'ORIGIN',
  ],
  [
    'a pattern made there of the flag `g`, tested',
    "const WORD = new RegExp('a', 'g');\nexport function f(text: string) { return WORD.test(text); }",
    'WORD',
  ],
  [
    'a pattern of flags the code does not show, tested',
    "import { flags } from './flags';\nconst WORD = new RegExp('a', flags);\nexport function f(text: string) { return WORD.test(text); }",
    'WORD',
  ],
  [
    'a pattern of flags the code does not show, which text starts anew, or does not',
    "import { flags } from './flags';\nconst WORD = new RegExp('a', flags);\nexport function f(text: string) { return text.replace(WORD, ''); }",
    'WORD',
  ],
  [
    'a pattern made of one of the flag `g`, tested',
    'const WORD = new RegExp(/a/g);\nexport function f(text: string) { return WORD.test(text); }',
    'WORD',
  ],
  // What no declaration of a value shows is written all the same.
  [
    'a function’s member',
    'function recent() {}\nexport function f(name: string) { (recent as any).last = name; }',
    'recent',
  ],
  [
    'a function’s member by its own name',
    'export const load = function load(id: string) { (load as any).last = id; };',
    'load',
  ],
  [
    'a function’s own `Map`',
    'const load = () => 1;\n(load as any).cache = new Map();\nexport function f(id: string) { (load as any).cache.set(id, id); }',
    'load',
  ],
  [
    'a class’s member',
    'export class Viewer {}\nexport function f(name: string) { (Viewer as any).last = name; }',
    'Viewer',
  ],
  [
    'a class’s member by its own name',
    'export const Viewer = class Shown { name(id: string) { (Shown as any).last = id; } };',
    'Shown',
  ],
  [
    'a format’s member',
    "const YEN: any = new Intl.NumberFormat('ja-JP');\nexport function f(n: number) { YEN.last = n; }",
    'YEN',
  ],
  [
    'a component’s member',
    "import { memo } from 'react';\nconst Row: any = memo(() => null);\nexport function f(n: number) { Row.last = n; }",
    'Row',
  ],
  [
    'an import’s member',
    "import { config } from './config';\nexport function f() { config.mode = 'x'; }",
    'config',
  ],
  [
    'a global’s member',
    'export function f(name: string) { (globalThis as any).last = name; }',
    'globalThis',
  ],
  // A value handed on, to code the rule does not read.
  ['returned', `${NAMES}export function f() { return NAMES; }`, 'NAMES'],
  ['a part of it returned', `${TABLE}export const f = (key: 'a') => TABLE[key].list;`, 'TABLE'],
  ['returned in an object', `${NAMES}export function f() { return { items: NAMES }; }`, 'NAMES'],
  ['a copy of a list of objects returned', `${ITEMS}export const f = () => [...ITEMS];`, 'ITEMS'],
  [
    'a copy of each object returned, its list within',
    `${ITEMS}export const f = () => ITEMS.map((each) => ({ ...each }));`,
    'ITEMS',
  ],
  [
    'a spread of an object of a list returned',
    `${DEFAULTS}export function f(given: any) { return { ...DEFAULTS, ...given }; }`,
    'DEFAULTS',
  ],
  [
    'an object found returned',
    `${ITEMS}export const f = (id: string) => ITEMS.find((each) => each.id === id);`,
    'ITEMS',
  ],
  [
    'a member by a key not told returned',
    `${TABLE}export const f = (key: 'a', field: 'n') => TABLE[key][field];`,
    'TABLE',
  ],
  [
    'answered by an `async` function',
    `${NAMES}export async function f() { return NAMES; }`,
    'NAMES',
  ],
  [
    'an object returned that is spread into one `as const`',
    "const BOX = { ...{ items: ['a'] } } as const;\nexport function f() { return BOX; }",
    'BOX',
  ],
  ['yielded', `${TABLE}export function* f() { yield TABLE.a; }`, 'TABLE'],
  ['thrown', `${TABLE}export function f() { throw TABLE.a; }`, 'TABLE'],
  [
    'handed to a function',
    `import { save } from './save';\n${TABLE}export function f() { save(TABLE.a); }`,
    'TABLE',
  ],
  [
    'handed in a list',
    `import { save } from './save';\n${TABLE}export function f() { save([TABLE.a]); }`,
    'TABLE',
  ],
  [
    'handed as its elements',
    `import { save } from './save';\n${ITEMS}export function f() { save(...ITEMS); }`,
    'ITEMS',
  ],
  [
    'a list of text, handed to a function',
    `import { save } from './save';\n${TABLE}const KEYS = Object.keys(TABLE);\nexport function f() { save(KEYS); }`,
    'KEYS',
  ],
  [
    'a date, handed to a package’s function',
    "import { format } from 'date-fns';\nconst RELEASED = new Date('2026-01-01');\nexport function f() { return format(RELEASED, 'yyyy'); }",
    'RELEASED',
  ],
  [
    'handed to another’s `NextResponse`',
    `import { NextResponse } from './response';\n${ITEMS}export function GET() { return NextResponse.json(ITEMS); }`,
    'ITEMS',
  ],
  [
    'a URL, handed to another method of Next.js’s',
    "import { NextResponse } from 'next/server';\nconst HOME = new URL('https://example.com/');\nexport function GET() { return NextResponse.redirect(HOME); }",
    'HOME',
  ],
  [
    'handed to a package’s function',
    `import merge from 'lodash/merge';\n${DEFAULTS}export function f(given: any) { return merge(DEFAULTS, given).size; }`,
    'DEFAULTS',
  ],
  [
    'handed to a function bound',
    `import { save } from './save';\n${TABLE}export function f() { save.bind(null, TABLE.a)(); }`,
    'TABLE',
  ],
  [
    'handed to a class’s construction',
    `import { Wrapper } from './wrapper';\n${TABLE}export function f() { return new Wrapper(TABLE.a).n; }`,
    'TABLE',
  ],
  [
    'handed to a tag',
    `import { tag } from './tag';\n${TABLE}export function f() { return tag\`\${TABLE}\`; }`,
    'TABLE',
  ],
  [
    'handed to a method of another value',
    `${TABLE}export function f(held: WeakSet<object>) { held.add(TABLE.a); }`,
    'TABLE',
  ],
  [
    'handed to a timer',
    `${TABLE}export function f() { setTimeout(console.log, 0, TABLE.a); }`,
    'TABLE',
  ],
  [
    'handed to a custom hook',
    `import { useThing } from './thing';\n${TABLE}export function F() { useThing(TABLE); return null; }`,
    'TABLE',
  ],
  ['called itself', `${TABLE}export function f() { (TABLE as any)(); }`, 'TABLE'],
  [
    'given to a member of another value',
    `${TABLE}export function f(props: any) { props.table = TABLE; }`,
    'TABLE',
  ],
  [
    'taken apart by an assignment’s pattern',
    `${TABLE}export function f(held: any) { ({ a: held.a } = TABLE); }`,
    'TABLE',
  ],
  [
    'given for an object’s prototype',
    `${DEFAULTS}export function f() { const options: any = { __proto__: DEFAULTS }; options.filters.push('done'); }`,
    'DEFAULTS',
  ],
  ['a class’s field', `${NAMES}export class Cart { items = NAMES; }`, 'NAMES'],
  [
    'a class’s parameter that is its field',
    `${NAMES}export class Cart { constructor(private items = NAMES) {} add(id: string) { this.items.push(id); } }`,
    'NAMES',
  ],
  [
    'answered by an accessor',
    `${TABLE}export class Held { get table() { return TABLE; } }`,
    'TABLE',
  ],
  [
    'answered by a function of a table',
    `${NAMES}export const api = { all: () => NAMES };`,
    'NAMES',
  ],
  [
    'answered by a child’s function',
    `import { List } from './list';\n${NAMES}export function F() { return <List>{() => NAMES}</List>; }`,
    'NAMES',
  ],
  [
    'read by a replacer',
    `${TABLE}export function f() { JSON.stringify(TABLE, (_, value) => { if (value?.n === 0) value.n = 1; return value; }); }`,
    'TABLE',
  ],
  [
    'read by its key through `Reflect`',
    `${TABLE}export function f() { return Reflect.get(TABLE, 'a'); }`,
    'TABLE',
  ],
  [
    'held by a proxy',
    `${TABLE}export function f() { return new Proxy(TABLE, {}).a.label; }`,
    'TABLE',
  ],
  [
    'iterated by its own iterator',
    `${ITEMS}export function f() { ITEMS[Symbol.iterator]().next().value!.n = 1; }`,
    'ITEMS',
  ],
  // What a module hands on as it loads, whoever was handed it may write later.
  [
    'registered as the module loads',
    `import { register } from './registry';\n${TABLE}register(TABLE);`,
    'TABLE',
  ],
  [
    'sorted and registered as it loads',
    `import { register } from './registry';\n${ITEMS}register(ITEMS.sort());`,
    'ITEMS',
  ],
  // Of Drizzle's.
  [
    'a builder’s value changed',
    `${DRIZZLE}export function f() { return COUNTED.mapWith(Number); }`,
    'COUNTED',
  ],
  ['a builder’s value written', `${DRIZZLE}export function f() { todos.extra = 1; }`, 'todos'],
  [
    'an object of builders’ values, its member written',
    `${TIMESTAMPS}export function f() { (timestamps as any).createdAt = integer('created_at'); }`,
    'timestamps',
  ],
  [
    'an object of builders’ values, a member of its member written',
    `${TIMESTAMPS}export function f() { (timestamps.createdAt as any).config.notNull = false; }`,
    'timestamps',
  ],
  [
    'an object of builders’ values, a builder’s changing method of its member',
    `${TIMESTAMPS}export function f() { timestamps.createdAt.notNull(); }`,
    'timestamps',
  ],
  [
    'an object of builders’ values, handed to a function of the application’s',
    `${TIMESTAMPS}${MARK}export function f() { mark(timestamps); }`,
    'timestamps',
  ],
  [
    'an object of builders’ values, handed to a function of the application’s as the module loads',
    `${TIMESTAMPS}${MARK}mark(timestamps);`,
    'timestamps',
  ],
  [
    'an object of builders’ values, a member of its member handed to a function of the application’s',
    `${TIMESTAMPS}${MARK}export function f() { mark((timestamps.createdAt as any).config); }`,
    'timestamps',
  ],
  [
    'an object of builders’ values, a member of a name a pattern takes of it handed to a function of the application’s',
    `${TIMESTAMPS}${MARK}const { createdAt } = timestamps;\nexport function f() { mark((createdAt as any).config); }`,
    'timestamps',
  ],
  [
    'an object of a fragment, the list of its chunks answered by an exported function',
    "import { sql } from 'drizzle-orm';\nconst QUERIES = { listing: sql`select 1` };\nexport function listingChunks() { return QUERIES.listing.queryChunks; }",
    'QUERIES',
  ],
  [
    'an object of a list the language’s method makes of a table’s column, an element handed to a function of the application’s',
    `${OPTIONS}${MARK}export function f() { mark(OPTIONS.status[0]); }`,
    'OPTIONS',
  ],
  [
    'the same, each element handed by a loop',
    `${OPTIONS}function toggle(option: any, id: string) { option.selected = option.value === id; }\nexport function f(id: string) { for (const option of OPTIONS.status) toggle(option, id); }`,
    'OPTIONS',
  ],
  [
    'an object of a list the language’s method makes of a constant of `getTableConfig`, an element handed',
    `import { getTableConfig } from 'drizzle-orm/sqlite-core';\nimport { todos } from './schema';\n${MARK}const ID = getTableConfig(todos);\nconst GRID = { columns: ID.columns.map((column) => ({ key: column.name, hidden: false })) };\nexport function f() { mark(GRID.columns[0]); }`,
    'GRID',
  ],
  [
    'a list a pattern within a pattern of what `getTableColumns` answers takes, handed to a function of the application’s',
    `${NESTED}function reorderInPlace(list: any, id: string) { list.reverse(); return id; }\nexport function f(id: string) { reorderInPlace(statuses, id); }`,
    'statuses',
  ],
  [
    'a member of what a pattern within a pattern of what `getTableColumns` answers takes, written',
    `${DRIZZLE}import { getTableColumns } from 'drizzle-orm';\nconst { id: { config } } = getTableColumns(todos) as any;\nexport function f(input: string) { config.name = input; }`,
    'config',
  ],
  [
    'an object of builders’ values, its member handed to a function of the application’s',
    `${TIMESTAMPS}${MARK}export function f() { mark(timestamps.createdAt); }`,
    'timestamps',
  ],
  [
    'an object of builders’ values, a builder’s changing method of a name a pattern takes of it',
    `${TIMESTAMPS}const { createdAt } = timestamps;\nexport function f() { createdAt.notNull(); }`,
    'timestamps',
  ],
  [
    'a list of builders’ values, pushed into',
    "import { asc } from 'drizzle-orm';\nimport { todos } from './schema';\nconst ORDER = [asc(todos.id)];\nexport function f() { ORDER.push(asc(todos.title)); }",
    'ORDER',
  ],
  [
    'a list of builders’ values, a builder’s changing method of its element',
    "import { asc, sql } from 'drizzle-orm';\nimport { todos } from './schema';\nconst ORDER = [asc(todos.id)];\nexport function f() { ORDER[0]!.append(sql`x`); }",
    'ORDER',
  ],
  [
    'what the client a parameter named `tx` holds is handed, of a function no `transaction` is handed',
    `${DRIZZLE}${FIELDS}function run(tx: any) { return tx.select(FIELDS).from(todos); }\nexport async function f() { return run(orm); }`,
    'FIELDS',
  ],
  [
    'what a transaction’s function’s second parameter is handed',
    `${DRIZZLE}${FIELDS}export async function f() { return orm.transaction(async (tx: any, other: any) => other.select(FIELDS).from(todos)); }`,
    'FIELDS',
  ],
  [
    'what a formal a call hands the client is handed',
    `${DRIZZLE}${FIELDS}async function drop(database: any) { return database.select(FIELDS).from(todos); }\nexport async function f() { return drop(orm); }`,
    'FIELDS',
  ],
  [
    'what the first parameter of what a `transaction` of no client is handed is handed',
    `${DRIZZLE}${FIELDS}import { other } from './other';\nexport async function f() { return other.transaction(async (tx: any) => tx.select(FIELDS).from(todos)); }`,
    'FIELDS',
  ],
  [
    'what a transaction’s client given another value is handed',
    `${DRIZZLE}${FIELDS}import { other } from './other';\nexport async function f() { return orm.transaction(async (tx: any) => { tx = other; return tx.select(FIELDS).from(todos); }); }`,
    'FIELDS',
  ],
  [
    'what a transaction’s client of a default is handed',
    `${DRIZZLE}${FIELDS}import { other } from './other';\nexport async function f() { return orm.transaction(async (tx: any = other) => tx.select(FIELDS).from(todos)); }`,
    'FIELDS',
  ],
  [
    'what the formal of a function a transaction is handed by its name is handed',
    `${DRIZZLE}${FIELDS}async function run(tx: any) { return tx.select(FIELDS).from(todos); }\nexport async function f() { return orm.transaction(run); }`,
    'FIELDS',
  ],
  [
    'what a transaction’s function hands a function of the application’s',
    `${DRIZZLE}${FIELDS}${MARK}export async function f() { return orm.transaction(async (tx) => { mark(FIELDS); return tx; }); }`,
    'FIELDS',
  ],
  [
    'the rest a pattern takes of what `getTableColumns` answers, handed to a function of the application’s',
    `${COLUMNS}${MARK}export function f() { mark(rest); }`,
    'rest',
  ],
  ['the same, as the module loads', `${COLUMNS}${MARK}mark(rest);`, 'rest'],
  ['the same, written', `${COLUMNS}export function f() { (rest as any).extra = 1; }`, 'rest'],
  [
    'a column a pattern takes of what `getTableColumns` answers, written',
    `${COLUMNS}export function f() { (title as any).name = 'x'; }`,
    'title',
  ],
  [
    'a builder’s value of a module imported whole, changed',
    "import * as schema from './schema';\nexport function f() { return schema.COUNTED.mapWith(Number); }",
    'schema',
  ],
  [
    'a builder’s value of a module imported whole, by its key, appended to',
    `import { sql } from 'drizzle-orm';\nimport * as schema from './schema';\nexport function f(id: string) { schema['COUNTED'].append(sql\`\${id}\`); }`,
    'schema',
  ],
  [
    'a builder’s value of a module imported whole, changed through a constant that names the module',
    "import * as schema from './schema';\nconst tables = schema;\nexport function f() { return tables.COUNTED.mapWith(Number); }",
    'tables',
  ],
  [
    'a builder’s value of a module imported whole, changed through a local that names the module',
    "import * as schema from './schema';\nexport function f() { const tables = schema; return tables.COUNTED.mapWith(Number); }",
    'schema',
  ],
  [
    'a builder’s value of a module imported whole, changed through a local a pattern takes of it',
    "import * as schema from './schema';\nexport function f() { const { COUNTED } = schema; return COUNTED.mapWith(Number); }",
    'schema',
  ],
  [
    'a builder’s value of a module imported whole, written',
    "import * as schema from './schema';\nexport function f(id: string) { (schema.todos as any).extra = id; }",
    'schema',
  ],
  [
    'a builder’s value of a module imported whole, a member deleted',
    "import * as schema from './schema';\nexport function f() { delete (schema.todos as any).extra; }",
    'schema',
  ],
  [
    'a list of a builder’s value of a module imported whole, pushed into',
    "import * as schema from './schema';\nexport function f(id: string) { (schema.todos as any).enumValues.push(id); }",
    'schema',
  ],
  [
    'a builder’s value an object holds by its name, appended to',
    `${DRIZZLE}const groups = { COUNTED };\nexport function f(id: string) { groups.COUNTED.append(sql\`\${id}\`); }`,
    'groups',
  ],
  [
    'a builder’s value an object holds by another name, changed',
    `${DRIZZLE}const groups = { total: COUNTED };\nexport function f() { return (groups.total as any).mapWith(Number); }`,
    'groups',
  ],
  [
    'a builder’s value a list holds, changed',
    `${DRIZZLE}const FRAGMENTS = [COUNTED, ID];\nexport function f() { return FRAGMENTS[0]!.mapWith(Number); }`,
    'FRAGMENTS',
  ],
  [
    'a builder’s value an object holds by a member of a module’s whole read by its key, changed',
    "import * as schema from './schema';\nconst groups = { total: schema['COUNTED'] };\nexport function f() { return groups.total.mapWith(Number); }",
    'groups',
  ],
  [
    'a builder’s value a list holds beside an object, changed at its index',
    `${DRIZZLE}const entries = [COUNTED, { default: () => 'all' }] as const;\nexport function f() { return entries[0].mapWith(Number); }`,
    'entries',
  ],
  [
    'a builder’s value a list holds after a spread, changed at an index',
    `${DRIZZLE}const MORE = [ID];\nconst FRAGMENTS = [...MORE, COUNTED];\nexport function f() { return FRAGMENTS[1]!.mapWith(Number); }`,
    'FRAGMENTS',
  ],
  [
    'a builder’s value a list holds, changed at an index the code computes',
    `${DRIZZLE}const FRAGMENTS = [COUNTED, ID];\nexport function f(at: number) { return FRAGMENTS[at]!.mapWith(Number); }`,
    'FRAGMENTS',
  ],
  [
    'a value beside a table in an object handed',
    `${DRIZZLE}import { helper } from './helper';\nconst cache = {};\nexport function f() { helper({ table: todos, cache }); }`,
    'cache',
  ],
];

/**
 * What a module's top level gives a member of a function, of a class, or of what a library's function
 * made, whose uses nothing follows, and the name that is state by it.
 */
const GIVEN: readonly Row[] = [
  // What code may change.
  [
    'a function’s `Map`, handed on',
    "import { remember } from './remember';\nexport function viewerName(id: string) { return remember(viewerName.cache, id); }\nviewerName.cache = new Map<string, string>();",
    'viewerName',
  ],
  ['a constant function’s list', 'const load: any = () => 1;\nload.seen = [];', 'load'],
  ['a class’s object', 'export class Store {}\n(Store as any).options = { size: 1 };', 'Store'],
  [
    'a class’s prototype’s list',
    'export class Store {}\n(Store as any).prototype.items = [];',
    'Store',
  ],
  [
    'a component’s list',
    "import { memo } from 'react';\nexport const Row: any = memo(() => null);\nRow.seen = [];",
    'Row',
  ],
  [
    'a component’s object of a constant',
    `export function Table() { return null; }\n${DEFAULTS}Table.defaults = DEFAULTS;`,
    'Table',
  ],
  [
    'a function’s value that a call answers',
    "import { make } from './make';\nexport function load() {}\nload.cache = make();",
    'load',
  ],
  [
    'a function’s method that says `this`',
    'export function helpers() {}\nhelpers.set = function (this: any, name: string) { this.last = name; };',
    'helpers',
  ],
  [
    'a function’s object, by `??=`',
    'export const load: any = () => 1;\nload.cache ??= {};',
    'load',
  ],
  [
    'a function’s object, by `Object.assign`',
    'export function load() {}\nObject.assign(load, { cache: { last: "" } });',
    'load',
  ],
  [
    'a function’s object, by `Object.defineProperty`',
    'export function load() {}\nObject.defineProperty(load, "cache", { value: {} });',
    'load',
  ],
  [
    'a function’s list, by `Reflect.set`',
    'export function load() {}\nReflect.set(load, "seen", []);',
    'load',
  ],
  [
    'a function’s list, by a pattern',
    'export const load: any = () => 1;\n[load.seen] = [[]];',
    'load',
  ],
  [
    'a function’s object, by another name of it',
    'export const load: any = () => 1;\n{ const each = load; each.cache = {}; }',
    'load',
  ],
  [
    'the object of a function a table holds',
    'export const api: any = { load: () => 1 };\napi.load.cache = { last: "" };',
    'api',
  ],
  [
    'a `Map` a block of the top level holds, written by a function a package’s function is handed',
    "import { register } from 'events';\n{ const cache = new Map<string, number>(); register((key: string) => cache.set(key, 1)); }",
    'cache',
  ],
  [
    'a `let` a block of the top level holds, counted by a function a package’s function is handed',
    "import { on } from 'events';\n{ let hits = 0; on(() => { hits += 1; }); }",
    'hits',
  ],
  [
    'a function that reads what a block holds',
    'export function api() {}\n{ const state = { last: "" }; api.show = () => state.last; }',
    'api',
  ],
  [
    'a function that reads what a function called in place holds',
    'export function api() {}\n(() => { let last = ""; api.set = (name: string) => { last = name; }; })();',
    'api',
  ],
  [
    'a frozen object of a list',
    'export function Button() { return null; }\nButton.sizes = Object.freeze({ all: [] as string[] });',
    'Button',
  ],
  // State: what a function of the application's is handed as the module loads, which it may give
  // a member.
  [
    'a function handed to a helper that gives it a `Map`',
    "import { remember } from './remember';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string): string { return remember((viewerName as any).cache, id); }\nwithCache(viewerName);",
    'viewerName',
  ],
  [
    'a component handed to a helper that gives it functions of a local of its own',
    "function attach(target: any) { const state = { last: '' }; target.remember = (id: string) => { state.last = id; }; target.recall = () => state.last; }\nexport function Card() { return null; }\nattach(Card);",
    'Card',
  ],
  [
    'the same, by `new` of a class',
    'class Attach { constructor(target: any) { target.seen = []; } }\nexport function Card() { return null; }\nnew Attach(Card);',
    'Card',
  ],
  [
    'the same, of what a call answers',
    'function attaching(_options: unknown) { return (target: any) => { target.seen = []; }; }\nexport function Card() { return null; }\nattaching({})(Card);',
    'Card',
  ],
  [
    'the same, of a component a library made',
    "import { memo } from 'react';\nfunction attach(target: any) { target.seen = []; }\nexport const Card = memo(() => null);\nattach(Card);",
    'Card',
  ],
  [
    'the same, by a member of the library',
    "import * as React from 'react';\nfunction attach(target: any) { target.seen = []; }\nexport const Card = React.memo(() => null);\nattach(Card);",
    'Card',
  ],
  [
    'functions handed to a helper in a list',
    "import { remember } from './remember';\nfunction withCaches(fns: any[]) { for (const fn of fns) fn.cache = new Map(); }\nexport function viewerName(id: string): string { return remember((viewerName as any).cache, id); }\nwithCaches([viewerName]);",
    'viewerName',
  ],
  [
    'the same, in an object',
    'function withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCaches({ viewerName });',
    'viewerName',
  ],
  [
    'a function a table of the module’s holds, handed to a helper',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport const API = { viewerName(id: string) { return id; } };\nwithCache(API.viewerName);',
    'API',
  ],
  [
    'a function handed to a function written in place, called as the module loads',
    'export function viewerName(id: string) { return id; }\n((fn: any) => { fn.cache = new Map(); })(viewerName);',
    'viewerName',
  ],
  [
    'a function handed to a helper an object of the module’s holds, named as a list’s method',
    'const caches = { push(fn: any) { fn.cache = new Map(); } };\nexport function viewerName(id: string) { return id; }\ncaches.push(viewerName);',
    'viewerName',
  ],
  [
    'functions a list holds, each handed to a helper by the list’s `forEach`',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nconst FNS = [viewerName, teamName];\nFNS.forEach(withCache);',
    'FNS',
  ],
  [
    'the same, of a list written in place',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\n[viewerName, teamName].forEach(withCache);',
    'viewerName',
  ],
  [
    'the same, by a loop',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nfor (const fn of [viewerName, teamName]) withCache(fn);',
    'viewerName',
  ],
  [
    'the same, of the values of a table',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nconst API = { viewerName };\nObject.values(API).forEach(withCache);',
    'API',
  ],
  [
    'the same, by a loop of them',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nconst API = { viewerName };\nfor (const fn of Object.values(API)) withCache(fn);',
    'API',
  ],
  [
    'a function a `Set` holds, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nwithCaches(new Set([viewerName]));',
    'viewerName',
  ],
  [
    'functions of a list spread into the list handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nconst FNS = [viewerName];\nwithCaches([...FNS]);',
    'FNS',
  ],
  [
    'functions of a table spread into the object handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nconst TABLE = { viewerName };\nwithCaches({ ...TABLE });',
    'TABLE',
  ],
  [
    'either of two functions handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nconst flag = Math.random() > 1;\nwithCache(flag ? viewerName : teamName);',
    'viewerName',
  ],
  [
    'a member of what a call answers, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nfunction make() { return { viewerName }; }\nwithCache(make().viewerName);',
    'make',
  ],
  [
    'a function handed to a helper of a module’s whole named as a list’s method',
    "function withCache(fn: any) { fn.cache = new Map(); }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function teamName(id: string) { return id; }\nimport * as table from './table';\ntable.add(viewerName as any);",
    'viewerName',
  ],
  [
    'the same, named `push`',
    "export function viewerName(id: string) { return id; }\nimport * as caches from './caches';\ncaches.push(viewerName as any);",
    'viewerName',
  ],
  [
    'functions written in place a table holds, each handed by `forEach` of its values',
    'function withCache(fn: any) { fn.cache = new Map(); }\nconst API = { viewerName: async (id: string) => id, teamName: (id: string) => id };\nObject.values(API).forEach(withCache);',
    'API',
  ],
  [
    'the same, of a method the table holds',
    'function withCache(fn: any) { fn.cache = new Map(); }\nconst API = { viewerName(id: string) { return id; } };\nObject.values(API).forEach(withCache);',
    'API',
  ],
  [
    'a function written in place, handed: by the call’s name',
    'function withCache(fn: any) { fn.cache = new Map(); }\nwithCache((id: string) => id);',
    'withCache',
  ],
  [
    'a member of a module `require` loads, handed',
    "function withCache(fn: any) { fn.cache = new Map(); }\nwithCache(require('./names').viewerName);",
    'withCache',
  ],
  [
    'a member of a module `import()` loads, handed',
    "function withCache(fn: any) { fn.cache = new Map(); }\nwithCache((await import('./names')).viewerName);",
    'withCache',
  ],
  [
    'functions a list holds, handed beside a helper to `Array.from`',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nArray.from(FNS, withCache);',
    'FNS',
  ],
  [
    'functions a list holds, each handed to a helper by the list’s `map`',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nFNS.map(withCache);',
    'FNS',
  ],
  [
    'the same, of either of two helpers',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction other(fn: any) { return fn; }\nconst FNS = [viewerName];\nFNS.map(FNS.length > 0 ? withCache : other);',
    'FNS',
  ],
  [
    'the same, of a helper a function of the module answers',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction pick() { return withCache; }\nconst FNS = [viewerName];\nFNS.map(pick());',
    'FNS',
  ],
  [
    'a function what a list’s method answers of a function written in place holds, handed to a helper',
    "function withCaches(fns: any[]) { for (const fn of fns) fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCaches(['a'].map(() => viewerName));",
    'viewerName',
  ],
  [
    'a function handed to a timer beside a helper',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nsetTimeout(withCache, 0, viewerName);',
    'viewerName',
  ],
  [
    'a function handed to a helper by a tagged template',
    `function tag(_texts: TemplateStringsArray, fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\ntag\`\${viewerName}\`;`,
    'viewerName',
  ],
  [
    'a function a list holds, read by the list’s method, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nwithCache(FNS.at(0));',
    'FNS',
  ],
  [
    'what a method the module gives an object of its own as it loads answers, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst API: any = {};\nAPI.at = () => viewerName;\nwithCache(API.at(0));',
    'API',
  ],
  [
    'a function another module exports in no way the code shows, handed',
    "import { viewerName } from './legacy';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nwithCache(viewerName);",
    'viewerName',
  ],
  [
    'a function a module exports by default, made by React’s `cache`, handed',
    "import lookup from './lookup';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nwithCache(lookup);",
    'lookup',
  ],
  [
    'a function a pattern’s default gives, handed',
    'export function load(key: string) { return key; }\nfunction withCache(fn: any) { fn.cache = new Map(); }\nconst { lookup = load } = {} as { lookup?: typeof load };\nwithCache(lookup);',
    'lookup',
  ],
  [
    'a function the default of a pattern a pattern takes gives, handed',
    'export function load(key: string) { return key; }\nfunction withCache(fn: any) { fn.cache = new Map(); }\nconst { inner: { lookup = 0 } = { lookup: load } } = {} as { inner?: { lookup?: unknown } };\nwithCache(lookup);',
    'lookup',
  ],
  [
    'a function a nested pattern’s default gives it, beside a text',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst { group: { handler } = { handler: viewerName, label: 'Home' } } = {} as any;\nwithCache(handler);",
    'handler',
  ],
  [
    'the same, of an element of a list',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst { list: [first] = [viewerName, 'x'] } = {} as any;\nwithCache(first);",
    'first',
  ],
  [
    'the same, of a method of the default',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst { group: { handler } = { handler() { return 1; }, label: 'Home' } } = {} as any;\nwithCache(handler);",
    'handler',
  ],
  [
    'what a nested pattern’s default gives, of an object a spread may give a function',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst BASE = { label: viewerName };\nconst { group: { label } = { ...BASE, render: 'x' } } = {} as any;\nwithCache(label);",
    'label',
  ],
  [
    'the same, of a default a name gives',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst GROUP = { label: 'Home', render: viewerName };\nconst { group: { label } = GROUP } = {} as any;\nwithCache(label);",
    'label',
  ],
  [
    'a function of a list a constant holds, handed by its index',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst OPTIONS = { handlers: [viewerName], labels: ['Home'] };\nwithCache(OPTIONS.handlers[0]);",
    'OPTIONS',
  ],
  [
    'the same, of a member of an element',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst OPTIONS = { groups: [{ label: 'Home', handler: viewerName }] };\nwithCache(OPTIONS.groups[0]!.label);",
    'OPTIONS',
  ],
  [
    'a function another module declares, handed',
    "import { add } from './table';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nwithCache(add);",
    'add',
  ],
  [
    'a variable of a block, given a function after it is declared, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n{\n  let fn: any = null;\n  fn = viewerName;\n  withCache(fn);\n}',
    'fn',
  ],
  [
    'functions a list written there holds, each handed to what a function of the module answers',
    'function makeCache() { return (fn: any) => { fn.cache = new Map(); }; }\nexport function viewerName(id: string) { return id; }\n[viewerName].forEach(makeCache());',
    'viewerName',
  ],
  [
    'functions a list written there holds, each handed to either of two helpers',
    'function withCache(fn: any) { fn.cache = new Map(); }\nfunction withNothing(_fn: unknown) {}\nexport function viewerName(id: string) { return id; }\nconst flag = Math.random() > 1;\n[viewerName].forEach(flag ? withCache : withNothing);',
    'viewerName',
  ],
  [
    'what is awaited, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCache(await Promise.resolve(viewerName));',
    'viewerName',
  ],
  [
    'a function of a sequence, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCache((0, viewerName));',
    'viewerName',
  ],
  [
    'what a function of another module of the application’s answers of what it is handed, handed',
    "import { add } from './table';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCache(add(viewerName as any));",
    'add',
  ],
  [
    'what a function of the module answers of a function it reads, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction getViewer() { return viewerName; }\nwithCache(getViewer());',
    'getViewer',
  ],
  [
    'what a function of the module answers of what another answers, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction b() { return viewerName; }\nfunction a() { return b(); }\nwithCache(a());',
    'a',
  ],
  [
    'what a method answers of `this`, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst box = { fn: viewerName, get() { return this.fn; } };\nwithCache(box.get());',
    'box',
  ],
  // What a function answers of a parameter's default, handed: round 6 read a parameter as what the
  // call is handed alone.
  [
    'what a function answers of a parameter’s default, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction pick(fn: any = viewerName) { return fn; }\nwithCache(pick());',
    'pick',
  ],
  [
    'the same, of a member of a table the default gives',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst API = { viewerName };\nfunction pick(table: any = API) { return table.viewerName; }\nwithCache(pick());',
    'pick',
  ],
  [
    'the same, of a constant’s arrow',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst pick = (fn: any = viewerName) => fn;\nwithCache(pick());',
    'pick',
  ],
  [
    'the same, of a method of an object of literals',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst API = { pick(fn: any = viewerName) { return fn; } };\nwithCache(API.pick());',
    'API',
  ],
  [
    'the same, handed `undefined`',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction pick(fn: any = viewerName) { return fn; }\nwithCache(pick(undefined));',
    'pick',
  ],
  [
    'the same, of a default a call gives',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction make() { return viewerName; }\nfunction pick(fn: any = make()) { return fn; }\nwithCache(pick());',
    'pick',
  ],
  [
    'the same, of the second parameter, the first handed',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction pick(_name: string, fn: any = viewerName) { return fn; }\nwithCache(pick('x'));",
    'pick',
  ],
  [
    'the same, of a fourth parameter of a mapper of each element',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction withCaches(fns: any[]) { for (const fn of fns) fn.cache = new Map(); }\nfunction pick(_x: number, _at?: number, _all?: unknown, fn: any = viewerName) { return fn; }\nwithCaches([1].map(pick));',
    'pick',
  ],
  [
    'the same, of a pattern’s whole default',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction pick({ fn }: any = { fn: viewerName }) { return fn; }\nwithCache(pick());',
    'pick',
  ],
  [
    'the same, of a list pattern’s whole default',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction pick([fn]: any[] = [viewerName]) { return fn; }\nwithCache(pick());',
    'pick',
  ],
  [
    'the same, of an arrow’s pattern’s whole default',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst pick = ({ fn }: any = { fn: viewerName }) => fn;\nwithCache(pick());',
    'pick',
  ],
  [
    'what a function another module exports answers, called of its namespace beside a method of its name another export holds, handed',
    "import * as loaders from './loaders';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nwithCache(loaders.getLoader());",
    'loaders',
  ],
  [
    'a default of a function written in place a list’s method calls, handed a hole, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n[undefined].forEach((fn: any = viewerName) => withCache(fn));',
    'viewerName',
  ],
  [
    'the same, of a pattern’s default of a loop’s each',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfor (const { fn = viewerName } of [{}] as any[]) withCache(fn);',
    'viewerName',
  ],
  [
    'what a function answers of another’s call that answers the first’s, read before as the module loads, handed',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst flag = Math.random() > 1;\nfunction f(): any { return flag ? g() : viewerName; }\nfunction g(): any { return f(); }\n[f()].forEach((h: any) => h('x'));\nwithCache(g());",
    'f',
  ],
  [
    'functions a list holds, mapped by a function of the module that answers each, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction withCaches(fns: any[]) { for (const fn of fns) fn.cache = new Map(); }\nfunction same(f: any) { return f; }\nwithCaches([viewerName].map(same));',
    'viewerName',
  ],
  [
    'a list of texts mapped by a function of the module that answers a function, handed',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction withCaches(fns: any[]) { for (const fn of fns) fn.cache = new Map(); }\nfunction toViewer(_s: string) { return viewerName; }\nwithCaches(['a'].map(toViewer));",
    'toViewer',
  ],
  [
    'what a function declared of no body answers, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\ndeclare function getViewer(): any;\nwithCache(getViewer());',
    'getViewer',
  ],
  [
    'what a generator of the module yields, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction withCaches(fns: any) { for (const fn of fns) fn.cache = new Map(); }\nfunction* each() { yield viewerName; }\nwithCaches(each());',
    'each',
  ],
  [
    'what a variable of a block, given another function, answers, handed',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n{\n  let make = (): unknown => 'x';\n  make = () => viewerName;\n  withCache(make());\n}",
    'make',
  ],
  [
    'what a function written in place answers to a list’s method, handed',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst PLANS = [{ id: 'a' }];\nwithCache(PLANS.map(() => viewerName));",
    'viewerName',
  ],
  [
    'functions a list holds, each handed to a helper by a function written in place the list’s `forEach` calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nFNS.forEach((fn) => withCache(fn));',
    'FNS',
  ],
  [
    'the same, by a function expression',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nFNS.forEach(function (fn) { withCache(fn); });',
    'FNS',
  ],
  [
    'a helper a list holds, called by a function written in place the list’s `forEach` calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n[withCache].forEach((h) => h(viewerName));',
    'withCache',
  ],
  [
    'a function handed to a helper by a function written in place a timer calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nqueueMicrotask(() => withCache(viewerName));',
    'withCache',
  ],
  [
    'the same, after a constant of data the function reads first',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst CONFIG = { cached: true };\nqueueMicrotask(() => { if (CONFIG.cached) withCache(viewerName); });',
    'withCache',
  ],
  [
    'the same, within a function called in place within a function a list’s method calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n[1].map(() => { (() => withCache(viewerName))(); });',
    'withCache',
  ],
  [
    'the same, within an `async` function called in place within one a timer calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nqueueMicrotask(() => { void (async () => { withCache(viewerName); })(); });',
    'withCache',
  ],
  [
    'a function handed to `forEach` as the `this` of the function it calls',
    'export function viewerName(id: string) { return id; }\nfunction reset(this: any) { Object.assign(this, { cache: new Map() }); }\n[1].forEach(reset, viewerName);',
    'viewerName',
  ],
  [
    'a function a block of the module’s top level names, read by a function written in place a list’s method calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n{ const helper = withCache; const local = viewerName; [1].forEach(() => helper(local)); }',
    'helper',
  ],
  [
    'a list of a function written there, handed to `Array.from` beside what a function of the module answers',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction makeCacher() { return withCache; }\nArray.from([viewerName], makeCacher());',
    'viewerName',
  ],
  [
    'the same, beside either of two functions',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst on = Math.PI > 3;\nArray.from([viewerName], on ? withCache : (x: any) => x);',
    'viewerName',
  ],
  [
    'an element of a list a function written in place maps to a module `require` loads, handed',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCache(['a'].map(() => require('./loaders'))[0]);",
    'withCache',
  ],
  [
    'the same, to a module `import()` loads',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCache(['a'].map(() => import('./loaders'))[0]);",
    'withCache',
  ],
  [
    'a function handed to a helper by a promise’s executor',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nnew Promise<void>((resolve) => { withCache(viewerName); resolve(); });',
    'withCache',
  ],
  [
    'what a timer hands on in a list, handed to a helper by the function written in place it calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nsetTimeout((fns: any) => withCache(fns[0]), 0, [viewerName]);',
    'viewerName',
  ],
  [
    'a reduction’s first value, handed to a helper by the function written in place it calls',
    "function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n['a'].reduce((fn: any) => { withCache(fn); return fn; }, viewerName as any);",
    'viewerName',
  ],
  [
    'what a promise settles to, handed to a helper by a function written in place its `then` calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nPromise.resolve(viewerName).then((fn) => withCache(fn));',
    'viewerName',
  ],
  [
    'what `Array.from` hands a function written in place, handed to a helper',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nArray.from([viewerName], (fn) => withCache(fn));',
    'withCache',
  ],
  [
    'what a function written in place of no parameter answers, handed to the application’s, which calls it',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction onReady(fn: () => any) { withCache(fn()); }\nonReady(() => viewerName);',
    'onReady',
  ],
  [
    'the same, that hands a function on',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction onReady(fn: () => void) { fn(); }\nonReady(() => { withCache(viewerName); });',
    'onReady',
  ],
  [
    'a function written in place of a parameter, handed to the application’s, which may hand it one',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction onReady(fn: (f: any) => void) { fn(viewerName); }\nonReady((f) => { f.cache = new Map(); });',
    'onReady',
  ],
  [
    'the same, of `this`',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction onReady(fn: () => void) { fn.call(viewerName); }\nonReady(function () { (this as any).cache = new Map(); });',
    'onReady',
  ],
  [
    'the same, of `arguments`',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction onReady(fn: (...all: any[]) => void) { fn(viewerName); }\nonReady(function () { arguments[0].cache = new Map(); });',
    'onReady',
  ],
  [
    'a function written in place of no parameter, handed to the application’s, of a call whose answer is handed on',
    'function onReady(fn: any) { fn.cache = new Map(); return fn; }\nfunction configure(_value: unknown) {}\nconfigure(onReady(() => 1));',
    'onReady',
  ],
  [
    'the same, of a class constructed',
    'class Job { constructor(fn: any) { fn.cache = new Map(); } }\nfunction configure(_value: unknown) {}\nconfigure(new Job(() => {}));',
    'Job',
  ],
  [
    'the same, of a class, by a decorator',
    'function attach(target: any, _context?: unknown) { target.seen = []; }\n@attach\nexport class Store {}',
    'Store',
  ],
  // What no code changes: a primitive, a function, a component, an element.
  [
    'a component’s name, a flag, and another component',
    'export function Title() { return null; }\nexport function Page() { return <Title />; }\nPage.displayName = "Page";\nPage.requiresAuth = true;\nPage.Title = Title;\nPage.icon = <Title />;\nPage.layout = (page: any) => <Title>{page}</Title>;',
    undefined,
  ],
  [
    'a component’s texts, frozen or declared immutable',
    "export function Button() { return null; }\nButton.sizes = Object.freeze({ sm: 'h-8', lg: 'h-12' });\nButton.tones = { dark: 'black' } as const;\nObject.assign(Button, { all: Object.freeze(['sm']) });",
    undefined,
  ],
  [
    'what a function of the application’s is handed of no member: a primitive, a list declared immutable, a component to a library',
    "import { memo } from 'react';\nfunction configure(_value: unknown) {}\nexport const LIMIT = 10;\nexport const ROUTES = [{ path: '/' }] as const;\nfunction CardBody() { return null; }\nconfigure(LIMIT);\nconfigure(ROUTES);\nconfigure('x');\nexport const Card = memo(CardBody);\nconsole.info(Card);",
    undefined,
  ],
  [
    'a constant of another name of a primitive, handed to a function of the application’s',
    'function configure(_value: unknown) {}\nconst DEFAULT_SIZE = 20;\nconst PAGE_SIZE = DEFAULT_SIZE;\nconfigure(PAGE_SIZE);',
    undefined,
  ],
  [
    'what a function of the application’s is handed in a list or an object, of no function',
    "function configure(_value: unknown) {}\nexport const LIMIT = 10;\nexport const CONFIG = { size: 10, key: process.env.KEY ?? '' };\nexport const SIZE = CONFIG.size;\nconst key = CONFIG.key;\nconfigure([LIMIT, 'x']);\nconfigure({ size: LIMIT, name: 'x', nested: { on: true } });\nconfigure(CONFIG.size);\nconfigure({ key, SIZE });",
    undefined,
  ],
  [
    'what a function of the application’s is handed of a primitive made of a function',
    "function configure(_value: unknown) {}\nexport function viewerName(id: string) { return id; }\nconfigure(typeof viewerName);\nconfigure(!viewerName);\nconfigure('' + viewerName);",
    undefined,
  ],
  [
    'functions of the module handed together to the language’s functions that call none of them',
    'function Card() { return null; }\nfunction Title() { return null; }\nconsole.info(Card, Title);\nObject.freeze([Card, Title]);',
    undefined,
  ],
  [
    'a list of components the module’s method of the language’s reads alone',
    "function Home() { return null; }\nconst ROUTES = [{ path: '/', component: Home }];\nROUTES.includes('x' as any);",
    undefined,
  ],
  [
    'a module a mock loads, beside a function written there, handed to a package’s function',
    "import { vi } from 'vitest';\nvi.mock(import('./table'), () => ({ add: () => 'x' }) as never);",
    undefined,
  ],
  // Of Drizzle's: what a builder made holds no function of the application's, whatever function it
  // was made with, and a builder's call hands none of what it is handed to another.
  [
    'the relations of a table made with a function, as the module loads',
    `${INDEXED}${RELATED}`,
    undefined,
  ],
  [
    'a function of the application’s that writes a member of such a table, handed it as the module loads, as the known limits say',
    `${INDEXED}function mark(table: any) { table.last = ''; }\nmark(todos);`,
    undefined,
  ],
  [
    'a function handed to a helper beside such a table and its relations',
    `${INDEXED}function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCache(viewerName);\n${RELATED}`,
    'viewerName',
  ],
  [
    'a function handed to a helper with such a table, as the module loads',
    `${INDEXED}function register(_table: unknown, fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nregister(todos, viewerName);`,
    'viewerName',
  ],
  [
    'such a table and a function, each handed to a helper by a list’s `forEach`',
    `${INDEXED}function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n[todos, viewerName].forEach(withCache);`,
    'viewerName',
  ],
  [
    'functions a list holds, each handed to a helper by the list’s `forEach`, beside such a table and its relations',
    `${INDEXED}function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nFNS.forEach(withCache);\n${RELATED}`,
    'FNS',
  ],
  [
    'a function a promise’s `then` hands one written there that gives it a member, beside such a table and its relations',
    `${INDEXED}export function viewerName(id: string) { return id; }\nvoid Promise.resolve(viewerName).then((fn: any) => { fn.cache = new Map(); });\n${RELATED}`,
    'viewerName',
  ],
  [
    'a function a timer hands one written there that gives it a member, beside such a table and its relations',
    `${INDEXED}export function viewerName(id: string) { return id; }\nsetTimeout((fn: any) => { fn.cache = new Map(); }, 0, viewerName);\n${RELATED}`,
    'viewerName',
  ],
  [
    'a function the relations of such a table give a member',
    `${INDEXED}export function viewerName(id: string) { return id; }\nexport const todoRelations = relations(todos, () => { (viewerName as any).cache = new Map(); return {}; });`,
    'viewerName',
  ],
  [
    'a decoder written in place handed to a builder’s own method of a constant a builder made, as the module loads',
    "import { sql } from 'drizzle-orm';\nconst COUNTED = sql`count(*)`;\nCOUNTED.mapWith((value: unknown) => Number(value));",
    undefined,
  ],
  [
    'the same, of a decoder the module declares',
    "import { sql } from 'drizzle-orm';\nfunction toNumber(value: unknown) { return Number(value); }\nconst COUNTED = sql`count(*)`;\nCOUNTED.mapWith(toNumber);",
    undefined,
  ],
  [
    'a default written in place handed to a column’s builder a constant holds, as a table is made',
    "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';\nconst ID = text('id');\nexport const todos = sqliteTable('todos', { id: ID.$defaultFn(() => 'x') });",
    undefined,
  ],
  [
    'a function of the application’s given as a fragment’s decoder, which Drizzle calls with what a row holds',
    "import { sql } from 'drizzle-orm';\nexport function viewerName(id: unknown) { return String(id); }\nconst COUNTED = sql`count(*)`;\nCOUNTED.mapWith(viewerName);",
    undefined,
  ],
  [
    'a function handed to a method of a column of such a table, which is no table’s maker',
    `${INDEXED}function withCache(fn: any) { fn.cache = new Map(); return 'x'; }\nexport function viewerName(id: string) { return id; }\n(todos.id as any).defaultFn(viewerName);`,
    'viewerName',
  ],
  [
    'a component and the comparison React’s `memo` is handed',
    "import { memo } from 'react';\nfunction Card() { return null; }\nfunction sameProps() { return true; }\nexport const Memoized = memo(Card, sameProps);",
    undefined,
  ],
  [
    'a reader of the language’s name of an object `Object.assign` copies an object of other members into',
    'const LIST: string[] = [];\nconst api: any = Object.assign({}, { size: 1 });\nexport function run() { return api.includes?.(LIST); }',
    undefined,
  ],
  [
    'what a package’s function answers of no function of the module, handed',
    "import { z } from 'zod';\nfunction configure(_value: unknown) {}\nconfigure(z.object({ a: z.string() }));",
    undefined,
  ],
  [
    'what a function written in place answers to a list’s method, of no function, and a `Map`, handed',
    "function configure(_value: unknown) {}\nconst PLANS = [{ id: 'a' }];\nconfigure(PLANS.map((plan) => plan.id));\nconfigure(new Map([['a', 1]]));",
    undefined,
  ],
  [
    'a function of the application’s handed to a list’s method as the module loads',
    "const PLANS = [{ id: 'a' }];\nfunction noteOf(each: { id: string }) { return each.id; }\nPLANS.forEach(noteOf);",
    undefined,
  ],
  [
    'a function of the application’s handed a function each time a function is called',
    'function run(make: () => number) { return make(); }\nexport function load() { return 1; }\nexport function f() { return run(load); }',
    undefined,
  ],
  [
    'a component’s parts, all at once',
    "import { memo } from 'react';\nfunction Card() { return null; }\nfunction Title() { return null; }\nObject.assign(Card, { Body: memo(Title), Title, size: 1 });\nObject.defineProperty(Card, 'name', { value: 'Card' });",
    undefined,
  ],
  [
    'a function that reads what the module holds',
    `${NAMES}export function load() {}\nload.show = function show(depth: number) { const { name } = load; return depth > 0 ? show(depth - 1) : NAMES[0] + name; };`,
    undefined,
  ],
  [
    'a member counted, and one deleted',
    'export const load: any = () => 1;\nload.calls = 0;\nload.calls += 1;\nload.calls++;\ndelete load.calls;',
    undefined,
  ],
  [
    'what a package’s own value is given',
    "import axios from 'axios';\nimport { library } from '@fortawesome/fontawesome-svg-core';\nimport { faCheck } from './icons';\naxios.defaults.headers.common = { accept: 'application/json' };\nlibrary.add(faCheck);",
    undefined,
  ],
  [
    'what a constant written whole is given, at any depth',
    "const SITE: any = { links: [{ href: '/a' }], meta: {} };\nSITE.meta.images = ['a.png'];\nfor (const each of SITE.links) { each.tags = [each.href + '#a']; }",
    undefined,
  ],
  [
    'the values of a table of functions, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nconst API = { viewerName };\nwithCaches(Object.values(API));',
    'API',
  ],
  [
    'a list of the keys of a table, given a function as the module loads, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst NAMES: any[] = Object.keys({ a: 1 });\nNAMES.push(viewerName);\nwithCache(NAMES[1]);',
    'NAMES',
  ],
];

/** By which way the code carries a constant to what may write into it: each must be followed there. */
const CARRIED: readonly Row[] = [
  // By a name.
  [
    'a constant of it',
    `${SAVE}${TABLE}export function f() { const entry = TABLE.a; save(entry); }`,
    'TABLE',
  ],
  [
    'a name it is given in a branch',
    `${NAMES}export function f(on: boolean) { let list: string[] = []; if (on) { list = NAMES; } list.push('x'); }`,
    'NAMES',
  ],
  [
    'a name given another value later',
    `${SAVE}${TABLE}export function f(other: any) { let current = TABLE.a; save(current); current = other; }`,
    'TABLE',
  ],
  [
    'what `??=` gives a name',
    `${SAVE}${TABLE}export function f() { let current: any; save(current ??= TABLE.a); }`,
    'TABLE',
  ],
  [
    'what `||=` gives a name',
    `${SAVE}${TABLE}export function f() { let current: any; current ||= TABLE.a; save(current); }`,
    'TABLE',
  ],
  [
    'what `&&=` gives a name',
    `${SAVE}${TABLE}export function f(current: any) { save(current &&= TABLE.a); }`,
    'TABLE',
  ],
  [
    'what `??=` leaves a name',
    `${SAVE}${TABLE}export function f(other: any) { let current: any = TABLE.a; save(current ??= other); }`,
    'TABLE',
  ],
  [
    'what `??=` leaves a member of a copy',
    'const COLUMNS: Record<string, string[]> = { done: [], open: [] };\nexport function f(todos: { status: string; title: string }[]) { const columns = { ...COLUMNS }; for (const todo of todos) { (columns[todo.status] ??= []).push(todo.title); } return Object.keys(columns); }',
    'COLUMNS',
  ],
  [
    'the same, of `||=`, given a name',
    `${DEFAULTS}export function f(tag: string) { const next: any = { ...DEFAULTS }; const list = (next.filters ||= []); list.push(tag); }`,
    'DEFAULTS',
  ],
  [
    'the same, of a copy of a list',
    "const ROWS = [['a'], ['b']];\nexport function f(tag: string) { const rows = [...ROWS]; (rows[0] ??= []).push(tag); }",
    'ROWS',
  ],
  [
    'the same, of `Object.assign` into an object written there',
    `${DEFAULTS}export function f(tag: string) { const next: any = Object.assign({}, DEFAULTS); (next['filters'] ??= []).push(tag); }`,
    'DEFAULTS',
  ],
  [
    'the same, of a member of an object it is put in',
    `${DEFAULTS}export function f(tag: string) { const state: any = { options: DEFAULTS }; (state.options ??= {}).filters.push(tag); }`,
    'DEFAULTS',
  ],
  [
    'the same, returned',
    `${DEFAULTS}export function f() { const next: any = { ...DEFAULTS }; return (next.filters ??= []); }`,
    'DEFAULTS',
  ],
  [
    'the same, of a reduction that starts of a copy',
    `${DEFAULTS}export function f(tags: string[]) { return tags.reduce((all: any, tag) => { (all.filters ??= []).push(tag); return all.size; }, { ...DEFAULTS }); }`,
    'DEFAULTS',
  ],
  [
    'a parameter’s default',
    `${NAMES}export function f(target: string[] = NAMES) { target.push('x'); }`,
    'NAMES',
  ],
  [
    'a parameter’s default of a name a `var` of the body has too',
    `${NAMES}export function f(target = NAMES) { if (target.length === 0) { var NAMES: any = null; } target.push('x'); return NAMES; }`,
    'NAMES',
  ],
  [
    'a pattern’s default',
    `${NAMES}export function f({ items = NAMES }: any = {}) { items.push('x'); }`,
    'NAMES',
  ],
  [
    'a pattern’s default by another name',
    `${NAMES}export function f(props: any) { const { items: names = NAMES } = props; names.push('x'); }`,
    'NAMES',
  ],
  [
    'a list pattern’s default',
    `${SAVE}${ITEMS}export function f(other: any) { const [, second = ITEMS[0]!] = other; save(second); }`,
    'ITEMS',
  ],
  [
    'a default an assignment’s pattern gives',
    `${NAMES}export function f(props: any) { let items: any; ({ items = NAMES } = props); items.push('x'); }`,
    'NAMES',
  ],
  [
    'the same by another name',
    `${NAMES}export function f(props: any) { let items: any; ({ list: items = NAMES } = props); items.push('x'); }`,
    'NAMES',
  ],
  [
    'a default an assignment’s list gives',
    `${SAVE}${TABLE}export function f(other: any) { let first: any; [first = TABLE.a] = other; save(first); }`,
    'TABLE',
  ],
  [
    'a closure',
    `${SAVE}${TABLE}export function f() { const table = TABLE; const bump = () => { save(table.a); }; bump(); }`,
    'TABLE',
  ],
  [
    'a name a block’s `var` gives',
    `${SAVE}${ITEMS}export function f() { if (true) { var current = ITEMS; } save(current[0]!); }`,
    'ITEMS',
  ],
  [
    'a name a loop’s `var` gives',
    `${SAVE}${ITEMS}export function f() { for (var current = ITEMS; false; ) { void current; } save(current[0]!); }`,
    'ITEMS',
  ],
  [
    'a name a `switch` gives',
    `${SAVE}${ITEMS}export const f = () => { switch (0) { default: { var current = ITEMS; } } save(current[0]!); };`,
    'ITEMS',
  ],
  [
    'a static block’s name',
    `${SAVE}${ITEMS}export const f = () => class { static { var current = ITEMS; save(current[0]!); } };`,
    'ITEMS',
  ],
  // By a name of the module's top level.
  [
    'another constant of it',
    `${SAVE}${TABLE}const first = TABLE.a;\nexport function f() { save(first); }`,
    'TABLE',
  ],
  [
    'a pattern of it',
    `${TABLE}const { a: { list } } = TABLE;\nexport function f() { list.push(1); }`,
    'TABLE',
  ],
  [
    'a pattern of a literal, handed on',
    'const [NONE, SOME] = [[0], [1]];\nexport function f() { return SOME; }',
    'NONE',
  ],
  [
    'a default of a pattern of another’s',
    "import { other } from './other';\nconst { list = [0] } = other;\nexport function f() { return list; }",
    'list',
  ],
  [
    'a copy of it that holds its objects',
    `${SAVE}${TABLE}const copy = { ...TABLE };\nexport function f() { save(copy.a); }`,
    'TABLE',
  ],
  [
    'a table it is written in',
    `${SAVE}${TABLE}const all = { tables: [TABLE] };\nexport function f() { save(all.tables[0]!.a); }`,
    'TABLE',
  ],
  [
    'a table `as const` it is written in',
    `${SAVE}${TABLE}const all = { tables: [TABLE] } as const;\nexport function f() { save(all.tables[0].a); }`,
    'TABLE',
  ],
  [
    'a constant frozen that holds it',
    `${SAVE}${TABLE}const all = Object.freeze({ table: TABLE });\nexport function f() { save(all.table.a); }`,
    'TABLE',
  ],
  // By a member.
  [
    'an entry by a key',
    `${SAVE}${TABLE}export function f(key: 'a') { const entry = TABLE[key]; save(entry); }`,
    'TABLE',
  ],
  [
    'a member by `?.` and `!`',
    `${SAVE}${TABLE}export function f() { save(TABLE.a?.list!); }`,
    'TABLE',
  ],
  [
    'a pattern of a pattern',
    `${SAVE}${TABLE}export function f() { const { a: { list } } = TABLE; save(list); }`,
    'TABLE',
  ],
  [
    'the rest of a pattern',
    `${SAVE}${TABLE}export function f() { const { a, ...rest } = TABLE; save(rest.b); }`,
    'TABLE',
  ],
  [
    'an index in a pattern',
    `${SAVE}${ITEMS}export function f() { const { 0: first } = ITEMS as any; save(first); }`,
    'ITEMS',
  ],
  [
    'an element by a list’s pattern',
    `${SAVE}${ITEMS}export function f() { const [, second] = ITEMS; save(second!); }`,
    'ITEMS',
  ],
  [
    'the rest of a list',
    `${SAVE}${ITEMS}export function f() { const [, ...rest] = ITEMS; save(rest[0]!); }`,
    'ITEMS',
  ],
  [
    'an element by its place',
    `${SAVE}${ITEMS}export function f() { let at = 0; while (at < ITEMS.length) { const each = ITEMS[at++]!; save(each); } }`,
    'ITEMS',
  ],
  [
    'an element by a loop’s key',
    `${SAVE}${ITEMS}export function f() { for (const at in ITEMS) { save(ITEMS[at]!); } }`,
    'ITEMS',
  ],
  // By an operator.
  [
    'either of a condition',
    `${SAVE}${TABLE}export function f(on: boolean, other: any) { save(on ? TABLE.a : other); }`,
    'TABLE',
  ],
  [
    'what `??` answers',
    `${NAMES}export function f(items?: string[]) { const list = items ?? NAMES; list.sort(); }`,
    'NAMES',
  ],
  [
    'what `||` and `&&` answer',
    `${SAVE}${TABLE}export function f(other?: any) { save(other || (other && TABLE.a)); }`,
    'TABLE',
  ],
  ['what `,` answers', `${SAVE}${TABLE}export function f() { save((0, TABLE).a); }`, 'TABLE'],
  [
    'a cast',
    `${SAVE}${TABLE}export function f() { save((TABLE.a as any as { n: number })!); }`,
    'TABLE',
  ],
  // By a value made anew.
  [
    'an object that holds it',
    `${SAVE}${TABLE}export function f() { const box = { plans: TABLE, id: 1 }; save(box.plans.a); }`,
    'TABLE',
  ],
  [
    'an object that holds it, by a key',
    `${SAVE}${TABLE}export function f(name: string) { const box: any = { plans: TABLE, id: 1 }; save(box[name].a); }`,
    'TABLE',
  ],
  [
    'a spread of an object that holds it',
    `${SAVE}${TABLE}export function f() { const box = { ...{ plans: TABLE } }; save(box.plans.a); }`,
    'TABLE',
  ],
  [
    'a spread of an object that a member beside it gives nothing anew of',
    `${SAVE}${DEFAULTS}export function f(size: number) { save({ ...DEFAULTS, size }); }`,
    'DEFAULTS',
  ],
  [
    'a spread written after the member it gives anew',
    `${SAVE}${DEFAULTS}export function f() { save({ filters: [], ...DEFAULTS }); }`,
    'DEFAULTS',
  ],
  [
    'a spread before a member of a key the code computes',
    `${SAVE}${DEFAULTS}export function f(key: string) { save({ ...DEFAULTS, [key]: [] }); }`,
    'DEFAULTS',
  ],
  [
    'the rest beside another member',
    `${SAVE}${DEFAULTS}export function f() { const { size, ...rest } = DEFAULTS; save({ rest, size }); }`,
    'DEFAULTS',
  ],
  [
    'an element after a spread',
    `${SAVE}${ITEMS}const ALL = [...ITEMS, { id: 'c', n: 2, tags: [] }];\nexport function f() { save(ALL[2]); }`,
    'ALL',
  ],
  [
    'an element of a constant frozen by its name',
    `${SAVE}${ITEMS}const ALL = Object.freeze(ITEMS);\nexport function f() { save(ALL[0]); }`,
    'ITEMS',
  ],
  [
    'a key of a `Map`',
    `${SAVE}const SEEN = new Map([[{ id: 'a' }, 1]]);\nexport function f() { for (const [each] of SEEN) { save(each); } }`,
    'SEEN',
  ],
  [
    'an element of a `Set`',
    `${SAVE}const PICKS = new Set([{ id: 'a' }]);\nexport function f() { const [first] = PICKS; save(first); }`,
    'PICKS',
  ],
  [
    'a list of its parts',
    `${SAVE}${TABLE}export function f() { for (const each of [TABLE.a, TABLE.b]) { save(each); } }`,
    'TABLE',
  ],
  [
    'a copy of an object',
    `${SAVE}${TABLE}export function f() { const copy = { ...TABLE }; save(copy.a); }`,
    'TABLE',
  ],
  [
    '`Object.assign` into an object written there',
    `${DEFAULTS}export function f(id: string) { const next = Object.assign({ id }, DEFAULTS); next.filters.push(id); }`,
    'DEFAULTS',
  ],
  [
    '`Object.assign` into another',
    `${SAVE}${TABLE}export function f(out: any) { Object.assign(out, TABLE); save(out.a); }`,
    'TABLE',
  ],
  [
    '`Object.values`',
    `${SAVE}${TABLE}export function f() { save(Object.values(TABLE)[0]!); }`,
    'TABLE',
  ],
  [
    '`Object.entries`',
    `${SAVE}${TABLE}export function f() { for (const [, each] of Object.entries(TABLE)) { save(each); } }`,
    'TABLE',
  ],
  [
    'a pair reversed',
    `${SAVE}${TABLE}export function f() { const pair: any = Object.entries(TABLE)[0]!; pair.reverse(); save(pair[0]); }`,
    'TABLE',
  ],
  [
    '`Object.fromEntries`',
    `${SAVE}${TABLE}export function f() { save(Object.fromEntries(Object.entries(TABLE))['a']!); }`,
    'TABLE',
  ],
  [
    '`Object.groupBy`',
    `${SAVE}${ITEMS}export function f() { save(Object.groupBy(ITEMS, (each) => each.id)['a']![0]!); }`,
    'ITEMS',
  ],
  [
    '`Map.groupBy`',
    `${SAVE}${ITEMS}export function f() { save(Map.groupBy(ITEMS, (each) => each.id).get('a')![0]!); }`,
    'ITEMS',
  ],
  ['`Array.from`', `${SAVE}${ITEMS}export function f() { save(Array.from(ITEMS)[0]!); }`, 'ITEMS'],
  [
    '`Array.from` of a function',
    `${SAVE}${ITEMS}export function f() { save(Array.from(ITEMS, (each) => ({ each }))[0]!.each); }`,
    'ITEMS',
  ],
  [
    '`Object.freeze` of a list that holds it',
    `${SAVE}${ITEMS}export function f() { save(Object.freeze([...ITEMS])[0]!); }`,
    'ITEMS',
  ],
  [
    'a `Set` made of it',
    `${SAVE}${ITEMS}export function f() { new Set(ITEMS).forEach((each) => { save(each); }); }`,
    'ITEMS',
  ],
  [
    'a `Set` made of it, added to',
    `${SAVE}${ITEMS}export function f(next: any) { for (const each of new Set(ITEMS).add(next)) { save(each); } }`,
    'ITEMS',
  ],
  [
    'a `Map` made of it',
    `${SAVE}${ITEMS}export function f() { const byId = new Map(ITEMS.map((each) => [each.id, each])); save(byId.get('a')!); }`,
    'ITEMS',
  ],
  [
    'a `Map` made of it, set',
    `${SAVE}${BY}export function f(next: any) { save(new Map(BY).set('z', next).get('a')!); }`,
    'BY',
  ],
  [
    'the pairs of a `Map` made of it',
    `${SAVE}${ITEMS}export function f() { const byId = new Map(ITEMS.map((each) => [each.id, each])); for (const [, each] of byId) { save(each); } }`,
    'ITEMS',
  ],
  // By a list's method.
  [
    'an element found',
    `${SAVE}${ITEMS}export function f() { const found = ITEMS.find((each) => each.id === 'a'); if (found) save(found); }`,
    'ITEMS',
  ],
  ['an element by `at`', `${SAVE}${ITEMS}export function f() { save(ITEMS.at(-1)!); }`, 'ITEMS'],
  [
    'a list filtered',
    `${SAVE}${ITEMS}export function f() { const [first] = ITEMS.filter((each) => each.n > 0); save(first!); }`,
    'ITEMS',
  ],
  [
    'a slice',
    `${SAVE}${ITEMS}export function f() { const last = ITEMS.slice(-1)[0]; if (last) { save(last); } }`,
    'ITEMS',
  ],
  [
    'a list sorted anew',
    `${SAVE}${ITEMS}export function f() { save(ITEMS.toSorted()[0]!); }`,
    'ITEMS',
  ],
  [
    'a list with another element',
    `${SAVE}${ITEMS}export function f(other: any) { save(ITEMS.with(0, other)[1]!); }`,
    'ITEMS',
  ],
  [
    'a list joined to another',
    `${SAVE}${ITEMS}export function f(more: any[]) { save(ITEMS.concat(more)[0]!); }`,
    'ITEMS',
  ],
  [
    'another list joined by it',
    `${SAVE}${ITEMS}export function f(more: any[]) { save(more.concat(ITEMS)[0]); }`,
    'ITEMS',
  ],
  [
    'a list mapped to itself',
    `${SAVE}${ITEMS}export function f() { save(ITEMS.map((each) => each)[0]!); }`,
    'ITEMS',
  ],
  [
    'a list mapped to a member',
    `${ITEMS}export function f() { ITEMS.map((each) => each.tags)[0]!.push('z'); }`,
    'ITEMS',
  ],
  [
    'a list mapped flat',
    `${SAVE}${ITEMS}export function f() { save(ITEMS.flatMap((each) => [each])[0]!); }`,
    'ITEMS',
  ],
  [
    'a list of lists of objects mapped flat',
    `${SAVE}const GROUPS = [{ items: [{ id: 'a' }] }];\nexport function f() { save(GROUPS.flatMap((group) => group.items)[0]); }`,
    'GROUPS',
  ],
  [
    'a list of what is no list, mapped flat',
    `${SAVE}${TABLE}export function f(keys: 'a'[]) { save(keys.flatMap((key) => TABLE[key])[0]); }`,
    'TABLE',
  ],
  [
    'a list flattened',
    `${SAVE}${TABLE}export function f() { save(Object.entries(TABLE).flat()[1]); }`,
    'TABLE',
  ],
  [
    'the pairs of a list',
    `${SAVE}${ITEMS}export function f() { for (const [, each] of ITEMS.entries()) { save(each); } }`,
    'ITEMS',
  ],
  [
    'the pairs of a copy of a list',
    `${SAVE}${ITEMS}export function f() { for (const pair of [...ITEMS].entries()) { save(pair[1]); } }`,
    'ITEMS',
  ],
  [
    'a reduction of its elements',
    `${SAVE}${ITEMS}export function f() { ITEMS.reduce((sum, each) => { save(sum); return sum; }); }`,
    'ITEMS',
  ],
  [
    'a reduction that starts of it',
    `${SAVE}${TABLE}export function f(list: any[]) { list.reduce((all, each) => { save(all); return each; }, TABLE.a); }`,
    'TABLE',
  ],
  [
    'what a reduction gathers',
    `${SAVE}${ITEMS}export function f() { save(ITEMS.reduce((all: any[], each) => [...all, each], [])[0]); }`,
    'ITEMS',
  ],
  [
    'a value of a `Map`',
    `${SAVE}${BY}export function f() { for (const each of BY.values()) { save(each); } }`,
    'BY',
  ],
  [
    'the first pair of a `Map`',
    `${SAVE}${BY}export function f() { const [first] = BY; save(first![1]); }`,
    'BY',
  ],
  [
    'an iterator’s own method',
    `${SAVE}${BY}export function f() { save(BY.values().next().value!); }`,
    'BY',
  ],
  ['`valueOf`', `${SAVE}${TABLE}export function f() { save(TABLE.valueOf().a); }`, 'TABLE'],
  [
    '`valueOf` of an object another is spread into',
    `${SAVE}${DEFAULTS}const PAGE = { ...DEFAULTS, page: 1 };\nexport function f() { save(PAGE.valueOf().filters); }`,
    'DEFAULTS',
  ],
  [
    '`valueOf` of an object of a key the code computes',
    `${SAVE}${NAMES}const key = 'a';\nconst PAGE = { [key]: NAMES };\nexport function f() { save(PAGE.valueOf()); }`,
    'NAMES',
  ],
  // By a function.
  [
    'a callback’s element',
    `${ITEMS}export function f() { ITEMS.forEach(({ tags }) => tags.push('z')); }`,
    'ITEMS',
  ],
  [
    'a callback’s list',
    `${NAMES}export function f() { NAMES.map((_each, _at, all) => all.push('x')); }`,
    'NAMES',
  ],
  [
    'a callback’s rest',
    `${NAMES}export function f() { NAMES.forEach((...given) => { given[2].push('x'); }); }`,
    'NAMES',
  ],
  [
    'a callback’s `arguments`',
    `${NAMES}export function f() { NAMES.forEach(function () { arguments[2].push('x'); }); }`,
    'NAMES',
  ],
  [
    'a comparison’s elements',
    `${SAVE}${ITEMS}export function f() { [...ITEMS].sort((one, next) => { save(one); return next.n; }); }`,
    'ITEMS',
  ],
  [
    'a comparison’s second element',
    `${SAVE}${ITEMS}export function f() { ITEMS.toSorted((one, next) => { save(next); return one.n; }); }`,
    'ITEMS',
  ],
  [
    'the value a `Map`’s `forEach` hands',
    `${SAVE}${BY}export function f() { BY.forEach((each) => { save(each); }); }`,
    'BY',
  ],
  [
    'the key a `Map`’s `forEach` hands second',
    `${SAVE}const SEEN = new Map([[{ id: 'a' }, 1]]);\nexport function f() { SEEN.forEach((_count, each) => { save(each); }); }`,
    'SEEN',
  ],
  [
    'the list a reduction hands fourth',
    `${SAVE}${ITEMS}export function f() { ITEMS.reduce((sum, _each, _at, list) => { save(list); return sum; }, 0); }`,
    'ITEMS',
  ],
  [
    'the element of a callback that writes its `this` first',
    `${SAVE}${ITEMS}export function f() { ITEMS.map(function (this: void, each) { save(each); return 1; }); }`,
    'ITEMS',
  ],
  [
    'a callback by its name',
    `${SAVE}${ITEMS}function mark(each: any) { save(each); }\nexport function f() { ITEMS.forEach(mark); }`,
    'ITEMS',
  ],
  [
    'a constant callback that takes the list',
    `${NAMES}const mark = (_each: string, _at: number, list: string[]) => { list.push('x'); };\nexport function f() { NAMES.forEach(mark); }`,
    'NAMES',
  ],
  [
    'a callback another module holds',
    `import { mark } from './mark';\n${ITEMS}export function f() { ITEMS.forEach(mark); }`,
    'ITEMS',
  ],
  [
    'a callback of a method borrowed',
    `${SAVE}${ITEMS}export function f() { Array.prototype.forEach.call(ITEMS, (each) => { save(each); }); }`,
    'ITEMS',
  ],
  [
    'a callback of the language’s that answers it',
    `${SAVE}${ITEMS}export function f() { save(ITEMS.map(Object.freeze as (each: any) => any)[0]); }`,
    'ITEMS',
  ],
  [
    'a function called in place',
    `${SAVE}${TABLE}export function f() { save((() => TABLE.a)()); }`,
    'TABLE',
  ],
  [
    'a function of its own',
    `${SAVE}${TABLE}export function f() { const own = () => TABLE.a; save(own()); }`,
    'TABLE',
  ],
  [
    'a generator of its own',
    `${SAVE}${TABLE}function* each() { yield TABLE.a; }\nexport function f() { for (const one of each()) { save(one); } }`,
    'TABLE',
  ],
  [
    'a function handed to a grouping',
    `${SAVE}${ITEMS}export function f() { Object.groupBy(ITEMS, (each) => { save(each); return each.id; }); }`,
    'ITEMS',
  ],
  // By a promise.
  [
    'a value awaited',
    `${SAVE}${TABLE}export async function f() { const table = await Promise.resolve(TABLE); save(table.a); }`,
    'TABLE',
  ],
  [
    'one of several awaited',
    `${SAVE}${TABLE}export async function f(load: any) { const [, table] = await Promise.all([load(), TABLE]); save(table.a); }`,
    'TABLE',
  ],
  [
    'what `then` answers',
    `${SAVE}${TABLE}export async function f(load: any) { save((await load().then(() => TABLE)).a); }`,
    'TABLE',
  ],
  [
    'what `then` is handed',
    `${SAVE}${TABLE}export function f() { void Promise.resolve(TABLE).then(({ a }) => { save(a); }); }`,
    'TABLE',
  ],
  [
    'what a `then` of nothing leaves',
    `${SAVE}${TABLE}export async function f() { save((await Promise.resolve(TABLE).then()).a); }`,
    'TABLE',
  ],
  [
    'what `then` answers of a refusal',
    `${SAVE}${TABLE}export async function f(load: any, show: any) { save(await load().then(show, () => TABLE)); }`,
    'TABLE',
  ],
  [
    'what `catch` answers',
    `${SAVE}${TABLE}export async function f(load: any) { const table = await load().catch(() => TABLE); save(table.a); }`,
    'TABLE',
  ],
  [
    'elements in as many promises',
    `${SAVE}${ITEMS}export async function f() { await Promise.all(ITEMS.map(async (each) => { save(each); })); }`,
    'ITEMS',
  ],
  [
    'a loop that waits',
    `${SAVE}${ITEMS}export async function f() { for await (const each of ITEMS) { save(each); } }`,
    'ITEMS',
  ],
  // By a hook of React's.
  [
    'a state',
    `import { useState } from 'react';\n${SAVE}${TABLE}export function F() { const [state] = useState(TABLE); save(state.a); return null; }`,
    'TABLE',
  ],
  [
    'a state by its place',
    `import { useState } from 'react';\n${SAVE}${TABLE}export function F() { const pair = useState(TABLE); save(pair[0].a); return null; }`,
    'TABLE',
  ],
  [
    'a state a function starts',
    `import * as React from 'react';\n${SAVE}${TABLE}export function F() { const [state] = React.useState(() => TABLE); save(state.a); return null; }`,
    'TABLE',
  ],
  [
    'a reducer’s state',
    `import { useReducer } from 'react';\n${SAVE}${TABLE}export function F({ reduce }: any) { const [state] = useReducer(reduce, TABLE); save(state.a); return null; }`,
    'TABLE',
  ],
  [
    'what a reducer’s state is made by',
    `import { useReducer } from 'react';\n${SAVE}${TABLE}export function F({ reduce }: any) { useReducer(reduce, TABLE, (table) => { save(table.a); return 0; }); return null; }`,
    'TABLE',
  ],
  [
    'a ref',
    `import { useRef } from 'react';\n${SAVE}${TABLE}export function F() { const { current } = useRef(TABLE); save(current.a); return null; }`,
    'TABLE',
  ],
  [
    'a memo',
    `import { useMemo } from 'react';\n${SAVE}${TABLE}export function F() { const { a } = useMemo(() => TABLE, []); save(a); return null; }`,
    'TABLE',
  ],
  [
    'a snapshot',
    `import { useSyncExternalStore } from 'react';\n${SAVE}${TABLE}export function F({ subscribe }: any) { const table = useSyncExternalStore(subscribe, () => TABLE, () => TABLE); save(table.a); return null; }`,
    'TABLE',
  ],
  [
    'what `use` settles',
    `import { use } from 'react';\n${SAVE}${TABLE}export function F() { const table = use(Promise.resolve(TABLE)); save(table.a); return null; }`,
    'TABLE',
  ],
  [
    'what an action’s state starts of',
    `import { useActionState } from 'react';\n${SAVE}${TABLE}export function F({ add }: any) { const [state] = useActionState(add, TABLE); save(state); return null; }`,
    'TABLE',
  ],
  [
    'what an optimistic state is of',
    `import { useOptimistic } from 'react';\n${SAVE}${TABLE}export function F() { const [state] = useOptimistic(TABLE); save(state); return null; }`,
    'TABLE',
  ],
  [
    'a value deferred',
    `import { useDeferredValue } from 'react';\n${SAVE}${TABLE}export function F() { save(useDeferredValue(TABLE).a); return null; }`,
    'TABLE',
  ],
  // Into a constant the module fills as it loads, which holds what its literal does not show.
  [
    'a list filled as it loads',
    `${SAVE}const ALL: any[] = [];\nALL.push({ n: 0 });\nexport function f() { for (const each of ALL) { save(each); } }`,
    'ALL',
  ],
  [
    'an object filled as it loads',
    `${SAVE}const ALL: Record<string, any> = {};\nObject.assign(ALL, { a: { n: 0 } });\nexport function f() { const { a } = ALL; save(a); }`,
    'ALL',
  ],
  [
    'an object within one filled',
    'const ALL = { each: {} as Record<string, any> };\nALL.each.a = { n: 0 };\nexport function f() { return ALL.each.a; }',
    'ALL',
  ],
  [
    'a `Map` filled by a loop',
    "const ALL = new Map<string, any>();\nfor (const id of ['a']) { ALL.set(id, { n: 0 }); }\nexport function f() { return ALL.get('a'); }",
    'ALL',
  ],
  [
    'an object given a method as it loads, of a name of the language’s',
    'const catalog: any = { last: "" };\ncatalog.search = function (text: string) { this.last = text; };\nexport function f(text: string) { catalog.search(text); }',
    'catalog',
  ],
  [
    'an object given one, called by a key the code computes',
    'const api: any = { load: (id: string) => id };\napi.save = function (id: string) { this.last = id; };\nexport function f(name: string, id: string) { api[name](id); }',
    'api',
  ],
  [
    'an object given one again, of the name of its own',
    'const api: any = { load: (id: string) => id };\napi.load = function (id: string) { this.last = id; };\nexport function f(id: string) { api.load(id); }',
    'api',
  ],
  [
    'a list filled by a function called in place',
    'const ALL: any[] = [];\n(() => { ALL.push({ n: 0 }); })();\nexport function f() { return ALL[0]; }',
    'ALL',
  ],
  [
    'what `Object.defineProperty` answers, handed on as the module loads',
    `${SAVE}${TABLE}save(Object.defineProperty(TABLE.a, 'x', { value: 1 }));`,
    'TABLE',
  ],
  [
    'a method of a name of the language’s that reads, of an object of its own',
    "const LIST: string[] = [];\nconst api = { includes(items: string[]) { items.push('x'); return true; } };\nexport function run() { return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of another name of the object, in the function',
    "const LIST: string[] = [];\nconst api = { includes(items: string[]) { items.push('x'); return true; } };\nexport function run() { const a = api; return a.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of an object of its own written in the function, by another name of it',
    "const LIST: string[] = [];\nexport function run() { const api = { includes(items: string[]) { items.push('x'); return true; } }; const alias = api; return alias.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, by a name of a name of a spread of it',
    "const LIST: string[] = [];\nexport function run() { const api = { includes(items: string[]) { items.push('x'); return true; } }; const alias = { ...api }; const again = alias; return again.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of what a pattern takes in a function of a constant’s object of literals',
    'const LIST: string[] = [];\nconst HOLDER = { api: { includes(items: string[], item: string) { items.push(item); return true; } } };\nexport async function act(name: string) { const { api } = HOLDER; api.includes(LIST, name); }',
    'LIST',
  ],
  [
    'the same, a member down and by another name',
    "const LIST: string[] = [];\nconst ROOT = { tools: { api: { includes(items: string[]) { items.push('x'); return true; } } } };\nexport function run() { const { tools: { api: helper } } = ROOT; return helper.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a pattern of a member of the constant',
    "const LIST: string[] = [];\nconst ROOT = { tools: { api: { includes(items: string[]) { items.push('x'); return true; } } } };\nexport function run() { const { api } = ROOT.tools; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a pattern of a key the code does not write, any',
    "const LIST: string[] = [];\nconst KEY = 'api';\nconst HOLDER = { api: { includes(items: string[]) { items.push('x'); return true; } } };\nexport function run() { const { [KEY]: api } = HOLDER; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of the rest a pattern takes of the object',
    "const LIST: string[] = [];\nconst HOLDER = { size: 1, includes(items: string[]) { items.push('x'); return true; } };\nexport function run() { const { size, ...rest } = HOLDER; return size + Number(rest.includes(LIST)); }",
    'LIST',
  ],
  [
    'the same, of what a pattern takes of what a call of the application’s answers',
    "const LIST: string[] = [];\nfunction makeHolder() { return { api: { includes(items: string[]) { items.push('x'); return true; } } }; }\nexport function run() { const { api } = makeHolder(); return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a name given it',
    "const LIST: string[] = [];\nfunction makeHolder() { return { api: { includes(items: string[]) { items.push('x'); return true; } } }; }\nexport function run() { const h = makeHolder(); const { api } = h; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a constant’s object of a spread',
    "const LIST: string[] = [];\nconst BASE = { api: { includes(items: string[]) { items.push('x'); return true; } } };\nconst HOLDER = { ...BASE, size: 1 };\nexport function run() { const { api } = HOLDER; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a constant’s object of a member of a key it computes',
    "const LIST: string[] = [];\nconst KEY = 'api';\nconst HOLDER = { [KEY]: { includes(items: string[]) { items.push('x'); return true; } } };\nexport function run() { const { api } = HOLDER as any; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a constant’s list of a spread',
    "const LIST: string[] = [];\nconst OTHERS = [{ includes(items: string[]) { items.push('x'); return true; } }];\nconst APIS = [...OTHERS];\nexport function run() { const [api] = APIS; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a constant given either of two',
    "const LIST: string[] = [];\nconst A = { api: { includes(items: string[]) { items.push('x'); return true; } } };\nconst HOLDER = Math.random() > 0.5 ? A : { api: [] as string[] };\nexport function run() { const { api } = HOLDER; return api.includes(LIST as never); }",
    'LIST',
  ],
  [
    'the same, of another name of the constant, followed no further',
    "const LIST: string[] = [];\nconst HOLDER = { api: { includes(items: string[]) { items.push('x'); return true; } } };\nexport function run() { const holder = HOLDER; const { api } = holder; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of an element of a constant’s list',
    "const LIST: string[] = [];\nconst HOLDERS = [{ api: { includes(items: string[]) { items.push('x'); return true; } } }];\nexport function run() { const { api } = HOLDERS[0]; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a member the code gives the constant after its literal',
    "const LIST: string[] = [];\nconst HOLDER: any = {};\nexport function run() { const { api } = HOLDER; return api.includes(LIST); }\nHOLDER.api = { includes(items: string[]) { items.push('x'); return true; } };",
    'LIST',
  ],
  [
    'the same, given by `Object.assign`',
    "const LIST: string[] = [];\nconst HOLDER: any = {};\nexport function run() { const { api } = HOLDER; return api.includes(LIST); }\nObject.assign(HOLDER, { api: { includes(items: string[]) { items.push('x'); return true; } } });",
    'LIST',
  ],
  [
    'the same, of a member another module’s getter gives',
    "import { GETTING } from './holders';\nconst LIST: string[] = [];\nexport function run() { const { api } = GETTING; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of the default the pattern gives the member',
    "const LIST: string[] = [];\nconst DEFAULT = { includes(items: string[]) { items.push('x'); return true; } };\nconst HOLDER: { api?: any } = {};\nexport function run() { const { api = DEFAULT } = HOLDER; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of the default, the literal showing the member',
    "const LIST: string[] = [];\nconst DEFAULT = { includes(items: string[]) { items.push('x'); return true; } };\nconst HOLDER: { api?: any } = { api: undefined };\nexport function run() { const { api = DEFAULT } = HOLDER; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of what a loop’s pattern takes of each of a constant’s list',
    "const LIST: string[] = [];\nconst HOLDERS = [{ api: { includes(items: string[]) { items.push('x'); return true; } } }];\nexport function run() { for (const { api } of HOLDERS) api.includes(LIST); }",
    'LIST',
  ],
  [
    'a member of what a call of the application’s answers, a constant of another module',
    "import { MADE } from './holders';\nconst LIST: string[] = [];\nexport function run() { return MADE.api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, taken by a pattern',
    "import { MADE } from './holders';\nconst LIST: string[] = [];\nexport function run() { const { api } = MADE; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a name given it in the function',
    "const LIST: string[] = [];\nfunction makeHolder() { return { api: { includes(items: string[]) { items.push('x'); return true; } } }; }\nexport function run() { const h = makeHolder(); return h.api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a name a pattern takes, read past a member of it on the left of either of two',
    'const ITEM = { seen: false };\nexport function run(options: any) { const { matcher } = options; return (matcher.delegate ?? matcher).includes(ITEM); }',
    'ITEM',
  ],
  [
    'the same, of a name given either of two, one a call’s answer',
    "import { EITHER } from './holders';\nconst LIST: string[] = [];\nexport function run() { return EITHER.api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a construction on the right',
    "import { CONSTRUCTED } from './holders';\nconst LIST: string[] = [];\nexport function run() { return CONSTRUCTED.api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a call on the left',
    "import { LEFT } from './holders';\nconst LIST: string[] = [];\nexport function run() { return LEFT.api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a condition',
    "import { CONDITION } from './holders';\nconst LIST: string[] = [];\nexport function run() { return CONDITION.api.includes(LIST); }",
    'LIST',
  ],
  [
    'an element of a list the module fills as it loads, by its index',
    "const LIST: string[] = [];\nconst HOLDER: any[] = [];\nexport function run() { const api = HOLDER[0]; return api.includes(LIST); }\nHOLDER.push({ includes(items: string[]) { items.push('x'); return true; } });",
    'LIST',
  ],
  [
    'the same, filled by an index',
    "const LIST: string[] = [];\nconst HOLDER: any[] = [];\nexport function run() { const api = HOLDER[0]; return api.includes(LIST); }\nHOLDER[0] = { includes(items: string[]) { items.push('x'); return true; } };",
    'LIST',
  ],
  [
    'the same, called where it is read',
    "const LIST: string[] = [];\nconst HOLDER: any[] = [];\nexport function run() { return HOLDER[0].includes(LIST); }\nHOLDER.push({ includes(items: string[]) { items.push('x'); return true; } });",
    'LIST',
  ],
  [
    'the same, of what a pattern takes in turn',
    "const LIST: string[] = [];\nconst ROOT = { holder: { api: { includes(items: string[]) { items.push('x'); return true; } } } };\nexport function run() { const { holder } = ROOT; const { api } = holder; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of an element of a constant’s list of objects of literals, by its index',
    "const LIST: string[] = [];\nconst APIS = [{ includes(items: string[]) { items.push('x'); return true; } }];\nexport function run() { const api = APIS[0]; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, by a list’s pattern',
    "const LIST: string[] = [];\nconst APIS = [{ includes(items: string[]) { items.push('x'); return true; } }];\nexport function run() { const [api] = APIS; return api.includes(LIST); }",
    'LIST',
  ],
  [
    'a member a function written in place gives each function a list holds, the list’s method calling it as the module loads',
    'export function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nFNS.forEach((fn: any) => { fn.cache = new Map(); });',
    'FNS',
  ],
  [
    'the same, of a list written there',
    'export function viewerName(id: string) { return id; }\n[viewerName].forEach((fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'a member a loop at the top level gives each function a list holds',
    'export function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nfor (const fn of FNS) (fn as any).cache = new Map();',
    'FNS',
  ],
  [
    'the same, of another name of each, given in the loop’s body',
    'export function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nfor (const fn of FNS) { const each: any = fn; each.cache = new Map(); }',
    'FNS',
  ],
  [
    'the same, of another name of each, given it after it is declared',
    'export function viewerName(id: string) { return id; }\nconst FNS = [viewerName];\nfor (const fn of FNS) { let each: any = null; each = fn; each.cache = new Map(); }',
    'FNS',
  ],
  [
    'the same, of a list written there, and of the values of an object written there',
    'export function viewerName(id: string) { return id; }\nfor (const fn of [viewerName]) (fn as any).cache = new Map();\nfor (const fn of Object.values({ viewerName })) (fn as any).cache = new Map();',
    'viewerName',
  ],
  [
    'a member a function written in place gives what a promise settles to, its `then` calling it',
    'export function viewerName(id: string) { return id; }\nPromise.resolve(viewerName).then((fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'the same, of each `Promise.all` settles to',
    'export function viewerName(id: string) { return id; }\nPromise.all([viewerName]).then(([fn]: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'the same, of what a promise’s `then` answers, again',
    'export function viewerName(id: string) { return id; }\nPromise.resolve(viewerName).then((f) => f).then((fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'the same, of `catch`',
    'export function viewerName(id: string) { return id; }\nPromise.reject(viewerName).catch((fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'the same, of `then`’s second function',
    'export function viewerName(id: string) { return id; }\nPromise.reject(viewerName).then(undefined, (fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'a member a promise’s executor gives a function',
    'export function viewerName(id: string) { return id; }\nnew Promise<void>((resolve) => { (viewerName as any).cache = new Map(); resolve(); });',
    'viewerName',
  ],
  [
    'a member a function written in place gives what a timer hands on',
    'export function viewerName(id: string) { return id; }\nsetTimeout((fns: any) => { fns[0].cache = new Map(); }, 0, [viewerName]);',
    'viewerName',
  ],
  [
    'a member a function written in place gives what a timer hands on, each time a function is called',
    'export function viewerName(id: string) { return id; }\nexport async function act(id: string) { setTimeout((fn: any) => { Object.assign(fn, { last: id }); }, 0, viewerName); }',
    'viewerName',
  ],
  [
    'the same, of what a promise’s `then` is called of',
    'export function viewerName(id: string) { return id; }\nexport async function act(id: string) { void Promise.resolve(viewerName).then((fn: any) => { Object.assign(fn, { last: id }); }); }',
    'viewerName',
  ],
  [
    'a member given what `Promise.resolve` of a function settles to, awaited, each time a function is called',
    'export function viewerName(id: string) { return id; }\nexport async function act(id: string) { const fn: any = await Promise.resolve(viewerName); Object.assign(fn, { last: id }); }',
    'viewerName',
  ],
  [
    'a function a `Set` made of a list holds, given a member by a loop over it as the module loads',
    'export function viewerName(id: string) { return id; }\nfor (const fn of new Set([viewerName])) (fn as any).cache = new Map();',
    'viewerName',
  ],
  [
    'the same, each time a function is called',
    'export function viewerName(id: string) { return id; }\nexport function act(id: string) { for (const fn of new Set([viewerName])) (fn as any).last = id; }',
    'viewerName',
  ],
  [
    'the same, of a `Map`’s entry’s value',
    "export function viewerName(id: string) { return id; }\nexport function act(id: string) { for (const [, fn] of new Map([['a', viewerName]])) (fn as any).last = id; }",
    'viewerName',
  ],
  [
    'the same, of what a `Map`’s `get` answers, each time a function is called',
    "export function viewerName(id: string) { return id; }\nexport function act() { const fn: any = new Map([['a', viewerName]]).get('a'); fn.cache = new Map(); }",
    'viewerName',
  ],
  [
    'the same, of what a `Map`’s `forEach` hands its function, each time a function is called',
    "export function viewerName(id: string) { return id; }\nexport function act() { new Map([['a', viewerName]]).forEach((fn: any) => { fn.cache = new Map(); }); }",
    'viewerName',
  ],
  [
    'the same, of what `Promise.reject` of a function is handed to `catch`, each time a function is called',
    'export function viewerName(id: string) { return id; }\nexport async function act() { await Promise.reject(viewerName).catch((fn: any) => { fn.cache = new Map(); }); }',
    'viewerName',
  ],
  [
    'the same, of what `Promise.all` settles to, taken by a list’s pattern',
    'export function viewerName(id: string) { return id; }\nexport async function act(id: string) { const [fn]: any[] = await Promise.all([viewerName]); Object.assign(fn, { last: id }); }',
    'viewerName',
  ],
  [
    'the same, of what `Promise.race` settles to, each time a function is called',
    'export function viewerName(id: string) { return id; }\nexport async function act(id: string) { const fn: any = await Promise.race([viewerName]); fn.last = id; }',
    'viewerName',
  ],
  [
    'the same, of what `Promise.all` settles to, in its `then`',
    'export function viewerName(id: string) { return id; }\nexport async function act(id: string) { await Promise.all([viewerName]).then(([fn]: any[]) => { fn.last = id; }); }',
    'viewerName',
  ],
  [
    'the same, of what `Promise.any` settles to',
    'export function viewerName(id: string) { return id; }\nexport async function act(id: string) { const fn: any = await Promise.any([viewerName]); fn.last = id; }',
    'viewerName',
  ],
  [
    'the same, of the value of what `Promise.allSettled` settles to',
    'export function viewerName(id: string) { return id; }\nexport async function act(id: string) { const [result]: any[] = await Promise.allSettled([viewerName]); result.value.last = id; }',
    'viewerName',
  ],
  [
    'the same, of what a function written in place `then` is handed answers',
    'export function viewerName(id: string) { return id; }\nexport async function act() { const fn: any = await Promise.resolve().then(() => viewerName); fn.cache = new Map(); }',
    'viewerName',
  ],
  [
    'the same, of `catch`',
    "export function viewerName(id: string) { return id; }\nexport async function act() { const fn: any = await Promise.reject(new Error('x')).catch(function () { return viewerName; }); fn.cache = new Map(); }",
    'viewerName',
  ],
  [
    'the same, of what `Promise.race` settles to',
    'export function viewerName(id: string) { return id; }\nPromise.race([viewerName]).then((fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'the same, of what a function `then` calls answers',
    'export function viewerName(id: string) { return id; }\nPromise.resolve(1).then(() => viewerName).then((fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'a member a function written in place gives each a `Set` holds, its `forEach` calling it',
    'export function viewerName(id: string) { return id; }\nnew Set([viewerName]).forEach((fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'the same, of a `Map`’s values',
    "export function viewerName(id: string) { return id; }\nnew Map([['v', viewerName]]).forEach((fn: any) => { fn.cache = new Map(); });",
    'viewerName',
  ],
  [
    'the same, of a `Map`’s keys',
    'export function viewerName(id: string) { return id; }\nnew Map([[viewerName, 1]]).forEach((_value, fn: any) => { fn.cache = new Map(); });',
    'viewerName',
  ],
  [
    'the same, of a variable’s other name',
    "const LIST: string[] = [];\nconst api = { includes(items: string[]) { items.push('x'); return true; } };\nexport function run() { let a: any = api; return a.includes(LIST); }",
    'LIST',
  ],
  [
    'what an own `valueOf` answers of an object a spread after it may give another',
    `${SAVE}const OTHER: any = { list: [] as string[] };\nconst SCORE = { valueOf() { return 10; }, ...OTHER };\nexport function f() { save(SCORE.valueOf()); }`,
    'OTHER',
  ],
  [
    'the same, of a function given it as the module loads',
    "const LIST: string[] = [];\nfunction api() {}\napi.includes = (items: string[]) => { items.push('x'); return true; };\nexport function run() { return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a class’s static method',
    "const LIST: string[] = [];\nclass Api { static includes(items: string[]) { items.push('x'); return true; } }\nexport function run() { return Api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of an object `Object.assign` copies one of the method into',
    "const LIST: string[] = [];\nconst api = Object.assign({}, { includes(items: string[]) { items.push('x'); return true; } });\nexport function run() { return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a constant `Object.assign` copies into one',
    "const LIST: string[] = [];\nconst BASE = { includes(items: string[]) { items.push('x'); return true; } };\nconst api = Object.assign({}, BASE);\nexport function run() { return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of the function a member of an object of literals reads',
    "const LIST: string[] = [];\nfunction api() {}\napi.includes = (items: string[]) => { items.push('x'); return true; };\nconst T = { api };\nexport function run() { return T.api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a variable a factory of the module makes, in the function',
    "const LIST: string[] = [];\nfunction makeApi() { return { includes(items: string[]) { items.push('x'); return true; } }; }\nexport function run() { const api = makeApi(); return api.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of what a method of what a function of the module answers answers',
    "const LIST: string[] = [];\nfunction makeStore() { return { make() { return { includes(items: string[]) { items.push('x'); return true; } }; } }; }\nexport function run() { return makeStore().make().includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of an element a list’s method answers of a list a function of the module answers',
    "const LIST: string[] = [];\nfunction apis() { return [{ includes(items: string[]) { items.push('x'); return true; } }]; }\nexport function run() { return apis().find(Boolean)!.includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a class of the module constructed there',
    "const LIST: string[] = [];\nclass Api { includes(items: string[]) { items.push('x'); return true; } }\nexport function run() { return new Api().includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of `this` of a class that declares it',
    "const LIST: string[] = [];\nclass Store { includes(items: string[]) { items.push('x'); return true; } run() { return this.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this`',
    "const LIST: string[] = [];\nclass Store { api = { includes(items: string[]) { items.push('x'); return true; } }; run() { return this.api.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a constructor gives',
    "const LIST: string[] = [];\nclass Store { api: any; constructor() { this.api = { includes(items: string[]) { items.push('x'); return true; } }; } run() { return this.api.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a field gives of what a call of the module answers',
    "const LIST: string[] = [];\nfunction makeApi() { return { includes(items: string[]) { items.push('x'); return true; } }; }\nclass Store { api = makeApi(); run() { return this.api.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of `this` of a class whose base declares it',
    "const LIST: string[] = [];\nclass Base { includes(items: string[]) { items.push('x'); return true; } }\nclass Store extends Base { run() { return this.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of `this` of a class that declares it abstract',
    "const LIST: string[] = [];\nabstract class Base { abstract includes(items: string[]): boolean; run() { return this.includes(LIST); } }\nclass Store extends Base { includes(items: string[]) { items.push('x'); return true; } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of `this` of a base class whose subclass in the file declares it',
    "const LIST: string[] = [];\nclass Base { add() { return (this as any).includes(LIST); } }\nclass Api extends Base { includes(items: string[]) { items.push('x'); return true; } }\nexport function f() { return new Api().add(); }",
    'LIST',
  ],
  [
    'the same, of a subclass of a subclass in the file',
    "const LIST: string[] = [];\nclass Base { add() { return (this as any).includes(LIST); } }\nclass Middle extends Base {}\nclass Api extends Middle { includes(items: string[]) { items.push('x'); return true; } }\nexport function f() { return new Api().add(); }",
    'LIST',
  ],
  [
    'the same, of `this` of a class whose constructor gives it the method',
    "const LIST: string[] = [];\nclass Api { constructor() { (this as any).includes = (items: string[]) => { items.push('x'); return true; }; } add() { return (this as any).includes(LIST); } }\nexport function f() { return new Api().add(); }",
    'LIST',
  ],
  [
    'the same, by a key it computes',
    "const LIST: string[] = [];\nclass Api { constructor(key: string) { (this as any)[key] = (items: string[]) => { items.push('x'); return true; }; } add() { return (this as any).includes(LIST); } }\nexport function f() { return new Api('includes').add(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a constructor gives by a key a constant holds',
    "const LIST: string[] = [];\nclass Store { constructor() { const key = 'api'; (this as any)[key] = { includes(items: string[]) { items.push('x'); return true; } }; } add() { return (this as any).api.includes(LIST); } }\nexport function f() { return new Store().add(); }",
    'LIST',
  ],
  [
    'the same, by a key it is handed',
    "const LIST: string[] = [];\nclass Store { constructor(key: string) { (this as any)[key] = { includes(items: string[]) { items.push('x'); return true; } }; } add() { return (this as any).api.includes(LIST); } }\nexport function f() { return new Store('api').add(); }",
    'LIST',
  ],
  [
    'the same, by `Object.defineProperty`',
    "const LIST: string[] = [];\nclass Store { constructor() { Object.defineProperty(this, 'api', { value: { includes(items: string[]) { items.push('x'); return true; } } }); } add() { return (this as any).api.includes(LIST); } }\nexport function f() { return new Store().add(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a method gives',
    "const LIST: string[] = [];\nclass Store { api: any; init() { this.api = { includes(items: string[]) { items.push('x'); return true; } }; } run() { return this.api.includes(LIST); } }\nexport function f() { const store = new Store(); store.init(); return store.run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` `Object.assign` gives',
    "const LIST: string[] = [];\nclass Store { api: any; constructor() { Object.assign(this, { api: { includes(items: string[]) { items.push('x'); return true; } } }); } run() { return this.api.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a base’s field gives',
    "const LIST: string[] = [];\nclass Base { api = { includes(items: string[]) { items.push('x'); return true; } }; }\nclass Store extends Base { run() { return this.api.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a subclass in the file gives',
    "const LIST: string[] = [];\nclass Base { api: any; run() { return this.api.includes(LIST); } }\nclass Store extends Base { constructor() { super(); this.api = { includes(items: string[]) { items.push('x'); return true; } }; } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a subclass of a subclass gives',
    "const LIST: string[] = [];\nclass Base { api: any; run() { return this.api.includes(LIST); } }\nclass Middle extends Base {}\nclass Store extends Middle { constructor() { super(); this.api = { includes(items: string[]) { items.push('x'); return true; } }; } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of a member of a member of `this` a field gives',
    "const LIST: string[] = [];\nclass Store { options = { api: { includes(items: string[]) { items.push('x'); return true; } } }; run() { return this.options.api.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a getter answers',
    "const LIST: string[] = [];\nclass Store { get api() { return { includes(items: string[]) { items.push('x'); return true; } }; } run() { return this.api.includes(LIST); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of `this` in an arrow of a method',
    "const LIST: string[] = [];\nclass Store { includes(items: string[]) { items.push('x'); return true; } run() { return [1].map(() => this.includes(LIST)); } }\nexport function f() { return new Store().run(); }",
    'LIST',
  ],
  [
    'the same, of `super`',
    "const LIST: string[] = [];\nclass Base { includes(items: string[]) { items.push('x'); return true; } }\nclass Api extends Base { run() { return super.includes(LIST); } }\nexport function f() { return new Api().run(); }",
    'LIST',
  ],
  [
    'what a function answers, to a method of a mapper’s name of an object of its own',
    "const DATA: string[] = [];\nconst api = { map(read: () => string[]) { read().push('x'); } };\nexport function run() { api.map(() => DATA); }",
    'DATA',
  ],
  [
    'the same, of what a function of the module answers',
    "const DATA: string[] = [];\nfunction getApi() { return { map(read: () => string[]) { read().push('x'); } }; }\nexport function run() { getApi().map(() => DATA); }",
    'DATA',
  ],
  [
    'the same, of an object a function of the module answers, handed a function answering an object of a constant',
    "const ICON = { name: 'dot' };\nfunction rows() { return { map(make: (key: string) => any) { make('a').icon.name = 'x'; return []; } }; }\nexport function f() { return rows().map((key: string) => ({ key, icon: ICON })).length; }",
    'ICON',
  ],
  [
    'what `then` answers of a refusal of what a parameter’s call answers',
    `${TABLE}export async function f(load: any, show: any) { return (await load().then(show, () => TABLE)).a.label; }`,
    'TABLE',
  ],
  [
    'what a fallback answers to `catch` of what a function of the module answers, of an object of a `catch` of its own',
    "const GUEST = { name: 'guest', roles: [] as string[] };\nfunction fetchUser() { return { catch(fallback: () => any) { fallback().roles.push('x'); return this; } }; }\nexport function f() { fetchUser().catch(() => GUEST); }",
    'GUEST',
  ],
  [
    'the same, of an `async` function given another value',
    "const GUEST = { name: 'guest', roles: [] as string[] };\nasync function load(): Promise<any> { return null; }\n(load as any) = () => ({ catch(fallback: () => any) { fallback().roles.push('x'); return this; } });\nexport function f() { load().catch(() => GUEST); }",
    'GUEST',
  ],
  [
    'what a function answers of `??=` of a name of its own, given an object of a `map` of its own',
    "const DATA: string[] = [];\nfunction getApi() { let cache: any; return (cache ??= { map(read: () => string[]) { read().push('x'); return []; } }); }\nexport function run() { getApi().map(() => DATA); }",
    'DATA',
  ],
  [
    'the same, of `||=`',
    "const DATA: string[] = [];\nfunction getApi() { let cache: any; return (cache ||= { map(read: () => string[]) { read().push('x'); return []; } }); }\nexport function run() { getApi().map(() => DATA); }",
    'DATA',
  ],
  [
    'the same, of `&&=`',
    "const DATA: string[] = [];\nfunction getApi() { let cache: any = true; return (cache &&= { map(read: () => string[]) { read().push('x'); return []; } }); }\nexport function run() { getApi().map(() => DATA); }",
    'DATA',
  ],
  [
    'the same, of a member',
    "const DATA: string[] = [];\nfunction getApi() { const hold: any = {}; return (hold.api ??= { map(read: () => string[]) { read().push('x'); return []; } }); }\nexport function run() { getApi().map(() => DATA); }",
    'DATA',
  ],
  [
    'a method of `??=` where it stands, of what a call of the module answers',
    "const LIST: string[] = [];\nfunction makeApi() { return { includes(items: string[]) { items.push('x'); return true; } }; }\nexport function f() { let cache: any; return (cache ??= makeApi()).includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of `??`',
    "const LIST: string[] = [];\nfunction makeApi() { return { includes(items: string[]) { items.push('x'); return true; } }; }\nexport function f(cache?: string[]) { return (cache ?? makeApi()).includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of a condition',
    "const LIST: string[] = [];\nfunction makeApi() { return { includes(items: string[]) { items.push('x'); return true; } }; }\nexport function f(cache?: string[]) { return (cache ? cache : makeApi()).includes(LIST); }",
    'LIST',
  ],
  [
    'the same, of an object of a member of the module’s whole',
    "import * as table from './table';\nconst LIST: string[] = [];\nexport function run() { return table.api.push(LIST as any); }",
    'LIST',
  ],
  [
    'a member `Object.assign` copies into an object of its own',
    `${SAVE}${DEFAULTS}const OPTIONS = Object.assign({}, DEFAULTS, { size: 20 });\nexport function f() { save(OPTIONS.filters); }`,
    'DEFAULTS',
  ],
  [
    'the same, of an object of its own cast as it is written',
    `${SAVE}${DEFAULTS}const OPTIONS = Object.assign({} as Record<string, unknown>, DEFAULTS);\nexport function f() { save(OPTIONS.filters); }`,
    'DEFAULTS',
  ],
  [
    'the object `Object.assign` is given first',
    `${SAVE}${DEFAULTS}const OPTIONS = Object.assign(DEFAULTS, { size: 20 });\nexport function f() { save(OPTIONS.filters); }`,
    'DEFAULTS',
  ],
  [
    'a method of a reader’s name of a member of `this` a constructor gives of a parameter',
    "const LIST: string[] = [];\nclass Store { constructor(readonly api: any) {} run() { return this.api.includes(LIST); } }\nexport function f() { return new Store({ includes(items: string[]) { items.push('x'); return true; } }).run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` `Object.assign` gives of a parameter',
    "const LIST: string[] = [];\nclass Store { api: any; constructor(options: any) { Object.assign(this, options); } run() { return this.api.includes(LIST); } }\nexport function f() { return new Store({ api: { includes(items: string[]) { items.push('x'); return true; } } }).run(); }",
    'LIST',
  ],
  [
    'the same, of a member of `this` a static factory gives',
    "const LIST: string[] = [];\nclass Store { api: any; static create() { const store = new Store(); store.api = { includes(items: string[]) { items.push('x'); return true; } }; return store; } add() { return this.api.includes(LIST); } }\nexport function f() { return Store.create().add(); }",
    'LIST',
  ],
];

/** An object that holds a constant at 130 places, and one that holds it 40 objects down. */
const MANY = Array.from({ length: 130 }, (_, at) => `k${String(at)}: ITEMS`).join(', ');
const DEEP = Array.from(
  { length: 40 },
  (_, at) => `const a${String(at + 1)}: any = { v: a${String(at)} };`,
).join(' ');

/** What a name holds at more places, or further down, than the rule follows one. */
const UNFOLLOWED: readonly Row[] = [
  [
    'at 130 places',
    `${SAVE}${ITEMS}export function f() { const box: any = { ${MANY} }; save(box.k129); }`,
    'ITEMS',
  ],
  [
    'as many as 40 objects down',
    `${SAVE}${ITEMS}export function f() { const a0: any = { v: ITEMS }; ${DEEP} save(a40.v.v); }`,
    'ITEMS',
  ],
];

/** What only reads a constant, or what its literal shows no code may change of it. */
const FREE: readonly (readonly [string, string])[] = [
  [
    'a `Set` made of a constant list, given a member and added to',
    "const LABELS = ['a', 'b'];\nexport function f(title: string) { const set = Object.assign(new Set(LABELS), { title }); set.add(title); return set; }",
  ],
  // What is read is nothing code may change.
  ['a label by its key', `${TABLE}export function f(key: 'a') { return TABLE[key].label; }`],
  [
    'a label taken by a pattern',
    `${TABLE}export function f(key: 'a') { const { label } = TABLE[key]; return label; }`,
  ],
  [
    'what `then` answers of a function that reads what it is handed',
    "const URL_BASE = '/api';\nexport async function f() { const rows: unknown = await fetch(URL_BASE).then((response) => response.json()); return rows; }",
  ],
  [
    'a text of a constant’s table by a key the code computes, and of a name of a constant’s row, asked to replace a pattern',
    "const SPACES = /\\s+/g;\nconst LABELS: Record<string, string> = { open: 'Open  now' };\nconst ROWS = [{ title: 'a  b' }];\nexport function f(key: string) { const row = ROWS[0]; return LABELS[key].replace(SPACES, ' ') + row.title.replace(SPACES, ' '); }",
  ],
  [
    'a list the module fills as it loads, asked whether it holds an object',
    "const ITEM = { id: 'a' };\nconst SEEN: unknown[] = [];\nexport function f() { return SEEN.includes(ITEM); }\nSEEN.push({ id: 'b' });",
  ],
  [
    'a list a parameter’s pattern takes, asked whether it holds an object',
    "const ITEM = { id: 'a' };\nexport function f({ items }: { items: unknown[] }, [first]: unknown[][]) { return items.includes(ITEM) || first.includes(ITEM); }",
  ],
  [
    'a class’s code that reads its constructor’s name',
    'export class Counter { label() { return this.constructor.name; } }',
  ],
  [
    'what `Promise.all` settles to of texts a list makes, read',
    "const NAMES = ['a', 'b'];\nexport async function f() { const [first] = await Promise.all(NAMES.map(async (name) => name)); return first; }",
  ],
  [
    'a text of a table of texts',
    "const LABELS: Record<string, string> = { open: 'Open' };\nexport function f(status: string) { return Object.hasOwn(LABELS, status) ? LABELS[status] : status; }",
  ],
  [
    'an element of a list of texts',
    `${NAMES}export function f(index: number) { return NAMES[index % NAMES.length] ?? NAMES.at(-1); }`,
  ],
  [
    'a number of an entry',
    'const LIMITS = { free: { seats: 1 }, team: { seats: 10 } };\nexport function f(plan: keyof typeof LIMITS) { return LIMITS[plan].seats; }',
  ],
  [
    'a function of a table',
    'function HomeIcon() { return null; }\nconst ICONS = { home: HomeIcon };\nexport function f(name: keyof typeof ICONS) { return ICONS[name]; }',
  ],
  [
    'an element of React’s of a table',
    'const ICONS = { open: <i>o</i>, done: <i>d</i> };\nexport function f(key: keyof typeof ICONS) { return ICONS[key]; }',
  ],
  [
    'a text handed to a function',
    "import { cn } from './cn';\nconst SIZES = { sm: 'h-8', lg: 'h-12' };\nexport function Button({ size = 'sm', className }: any) { return <b className={cn('x', SIZES[size as 'sm'], className)} />; }",
  ],
  [
    'a text thrown in an error',
    "const ERRORS = { missing: 'Not found' };\nexport function f(): never { throw new Error(ERRORS.missing); }",
  ],
  ['a copy of a list of texts', `${NAMES}export function f() { return [...NAMES, 'c'].sort(); }`],
  [
    'a list of texts by its methods',
    `${NAMES}export function f() { return [NAMES.toSorted(), NAMES.slice(1), NAMES.filter((name) => name !== 'a'), NAMES.concat('c')]; }`,
  ],
  [
    'a copy of an object of texts',
    "const ERRORS = { missing: { code: 404, message: 'Not found' } };\nexport function f() { return { ok: false, ...ERRORS.missing }; }",
  ],
  [
    'a `Set` and a `Map` of texts',
    `${NAMES}const PAIRS = [['a', 1], ['b', 2]] as [string, number][];\nexport function f() { return [new Set(NAMES), new Map(PAIRS)]; }`,
  ],
  [
    'the pairs of a table of texts',
    'const PAIRS = { a: 1, b: 2 };\nexport function f() { return Object.entries(PAIRS).toSorted(([, a], [, b]) => a - b); }',
  ],
  [
    'the key of a pair',
    `import { labelOf } from './labels';\n${TABLE}export function f() { return Object.entries(TABLE).map(([id, each]) => ({ id, label: labelOf(id) + each.label })); }`,
  ],
  [
    'the key of a `Map`’s pair',
    `import { labelOf } from './labels';\n${BY}export function f() { return Array.from(BY, ([id, each]) => ({ id, label: labelOf(id) + each.label })); }`,
  ],
  [
    'the index of a list’s pair',
    `import { place } from './place';\n${ITEMS}export function f() { const out: string[] = []; for (const [index, each] of ITEMS.entries()) { out.push(place(index) + each.id); } return out; }`,
  ],
  [
    'a member beside it',
    `import { handle } from './handle';\n${TABLE}export function f(id: string) { const box = { plans: TABLE, id }; handle(box.id); return box.plans.a.label; }`,
  ],
  [
    'a copy of an object, its list given anew',
    `${DEFAULTS}export function f(tag: string) { return { ...DEFAULTS, filters: [...DEFAULTS.filters, tag] }; }`,
  ],
  [
    'the same by a name, and of a reducer’s state',
    `${DEFAULTS}export function f(state = DEFAULTS, tag = '') { const filters = [...state.filters, tag]; return tag === '' ? { ...state, filters: [] } : { ...state, filters }; }`,
  ],
  [
    'a constant’s copy of another, its list given anew',
    `import { save } from './save';\n${DEFAULTS}const MORE = { ...DEFAULTS, filters: 'none' };\nexport function f() { save(MORE.filters); }`,
  ],
  [
    'the rest of an object, its list taken',
    `${DEFAULTS}export function f(tag: string) { const { filters, ...rest } = DEFAULTS; return { ...rest, count: filters.length, tag }; }`,
  ],
  [
    'the texts of a list’s objects, mapped flat',
    `${ITEMS}export function f() { return [...new Set(ITEMS.flatMap((each) => each.tags))]; }`,
  ],
  [
    'the texts of a table’s lists, flattened',
    "const GROUPS = { a: ['x'], b: ['y'] };\nexport function f() { return Object.values(GROUPS).flat(); }",
  ],
  [
    'a list of texts joined to another, and gathered',
    `${NAMES}${ITEMS}export function f(name: string) { return [[name].concat(NAMES), ITEMS.reduce((all: string[], each) => all.concat(each.tags), [])]; }`,
  ],
  [
    'what `then` answers of a refusal of a promise the language makes, read',
    `${TABLE}export async function f(load: any, show: any) { return (await Promise.resolve(load()).then(show, () => TABLE)).a.label; }`,
  ],
  [
    'a copy by `structuredClone`',
    `${TABLE}export function f() { const copy = structuredClone(TABLE); copy.a.n = 1; return copy; }`,
  ],
  [
    'a copy through JSON',
    `${TABLE}export function f() { const copy = JSON.parse(JSON.stringify(TABLE)); copy.a.n = 1; return copy; }`,
  ],
  // What only reads it, whatever it holds.
  [
    'a comparison, and a key asked for',
    `${TABLE}export function f(key: string, other: unknown) { return key in TABLE || other === TABLE || TABLE.a instanceof Object; }`,
  ],
  [
    'a condition, and a count',
    `${ITEMS}export function f() { if (!ITEMS) { return 0; } return ITEMS.length > 0 && !ITEMS[0] ? typeof ITEMS : ITEMS.length; }`,
  ],
  [
    'a `switch` on a member',
    `${TABLE}export function f(key: 'a') { switch (TABLE[key].label) { case 'A': return 1; default: return 2; } }`,
  ],
  [
    'text of it',
    `${NAMES}export function f() { return \`\${NAMES.join(', ')} of \${NAMES}\` + String(NAMES); }`,
  ],
  [
    'a search of a list',
    `${NAMES}export function f(name: string) { return NAMES.includes(name) || NAMES.indexOf(name) > 0 || NAMES.some((each) => name.includes(each)); }`,
  ],
  [
    'a search by an object of it',
    `${ITEMS}export function f(seen: Set<unknown>, list: unknown[]) { return seen.has(ITEMS[0]) || list.includes(ITEMS); }`,
  ],
  [
    'a `Set` and a `Map` asked',
    `${BY}const ROLES = new Set(['owner']);\nexport function f(role: string) { return ROLES.has(role) || BY.has(role) || BY.get(role)?.label || BY.size; }`,
  ],
  [
    'a list’s sum',
    `${ITEMS}export function f() { return ITEMS.reduce((sum, each) => sum + each.n, 0) + Math.max(...ITEMS.map((each) => each.n)); }`,
  ],
  [
    'a loop that reads',
    `${ITEMS}export function f() { let sum = 0; for (const each of ITEMS) { sum += each.n; } return sum; }`,
  ],
  [
    'an element found, its member read',
    `${ITEMS}export function f(id: string) { const found = ITEMS.find((each) => each.id === id) ?? ITEMS[0]; return found === undefined ? 'none' : found.id; }`,
  ],
  [
    'a copy sorted, its members read',
    `${ITEMS}export function f() { const sorted = [...ITEMS].sort((one, next) => one.n - next.n); return sorted.map((each) => each.id); }`,
  ],
  [
    'a list indexed, then read',
    `${ITEMS}export function f(id: string) { const byId = new Map(ITEMS.map((each) => [each.id, each])); return byId.get(id)?.n ?? 0; }`,
  ],
  [
    'a list grouped, its keys read',
    `${ITEMS}export function f() { return Object.keys(Object.groupBy(ITEMS, (each) => each.id)).length; }`,
  ],
  [
    'a list mapped by a function’s name',
    `${ITEMS}function toOption(each: { id: string; n: number }) { return { label: each.id, value: each.n }; }\nexport function f() { return ITEMS.map(toOption); }`,
  ],
  [
    'a list mapped by a constant’s name',
    `${NAMES}const toOption = (name: string) => ({ label: name, value: name });\nexport function f() { return NAMES.map(toOption); }`,
  ],
  [
    'a list mapped by the language’s function',
    `${NAMES}export function f() { return NAMES.filter(Boolean).map(String); }`,
  ],
  [
    'a pattern of the flag `g` text starts anew',
    "const WORD = /[a-z]+/gu;\nexport function f(text: string) { return text.replace(WORD, '').split(WORD).length + [...text.matchAll(WORD)].length; }",
  ],
  [
    'a pattern of no flag tested',
    'const SLUG = /^[a-z]+$/u;\nexport function f(text: string) { return SLUG.test(text); }',
  ],
  [
    'a default read',
    'const EMPTY: string[] = [];\nexport function List({ items = EMPTY }: { items?: string[] }) { return <i>{items.map((each) => each).join()}</i>; }',
  ],
  [
    'a name given another value',
    `${TABLE}export function f(other: any) { let current: any = TABLE.a; current = other; [current] = [other]; ({ current } = { current: other }); return 1; }`,
  ],
  [
    'a promise’s value read',
    "import { load } from './load';\nconst EMPTY: string[] = [];\nexport async function f() { const list = await load().catch(() => EMPTY); return list.length; }",
  ],
  [
    '`hasOwnProperty` borrowed',
    `${TABLE}export function f(key: string) { return Object.prototype.hasOwnProperty.call(TABLE, key) && TABLE.hasOwnProperty(key); }`,
  ],
  // What the language, the platform and React hand it to, which only read it.
  [
    'a log, and JSON of it',
    `${TABLE}export function f() { console.log(TABLE); return JSON.stringify(TABLE, null, 2) + JSON.stringify(TABLE, ['a']); }`,
  ],
  [
    'options of a request',
    "const HEADERS = { accept: 'application/json' };\nexport function f(url: string) { return [fetch(url, { headers: HEADERS }), new Response('x', { headers: { ...HEADERS, 'x-id': url } })]; }",
  ],
  [
    'options of a format',
    "const OPTIONS = { timeZone: 'UTC' };\nexport function f(at: Date) { return new Intl.DateTimeFormat('en', OPTIONS).format(at) + at.toLocaleDateString('en', OPTIONS); }",
  ],
  ['an answer of JSON', `${TABLE}export function f() { return Response.json(TABLE); }`],
  [
    'Next.js’s answer of JSON',
    `import { NextResponse } from 'next/server';\n${ITEMS}export function GET() { return NextResponse.json({ items: ITEMS }, { status: 200 }); }`,
  ],
  [
    'props, a spread of them, and children',
    `import { List } from './list';\n${ITEMS}export function F() { return <List items={ ITEMS } {...ITEMS[0]}>{ ITEMS.length }</List>; }`,
  ],
  [
    'a style',
    "const STYLES = { a: { color: 'red' } };\nexport function Box({ bold }: any) { return <i style={STYLES.a}><b style={{ ...STYLES.a, fontWeight: bold ? 700 : 400 }} /></i>; }",
  ],
  [
    'a component of a list',
    "import { Home } from './icons';\nconst NAV = [{ href: '/', icon: Home, label: 'Home' }];\nexport function Nav() { return <nav>{NAV.map(({ href, icon: Icon, label }) => <a href={href} key={href}><Icon />{label}</a>)}</nav>; }",
  ],
  [
    'a function of a list’s entry called',
    "const COLUMNS = [{ key: 'name', render: (row: any) => row.name }];\nexport function Row({ row }: any) { return COLUMNS.map((column) => <td key={column.key}>{column.render(row)}</td>); }",
  ],
  [
    'what a hook’s callback depends on',
    `import { useEffect } from 'react';\n${TABLE}export function F() { useEffect(() => {}, [TABLE]); return null; }`,
  ],
  [
    'a state read',
    `import { useState } from 'react';\nimport { useThing } from './thing';\n${DEFAULTS}export function F() { const [value, setValue] = useState(DEFAULTS); useThing(setValue); return <i>{ value.size }</i>; }`,
  ],
  [
    'an action’s state read',
    "import { useActionState } from 'react';\nimport { save } from './actions';\nconst INITIAL = { title: '' };\nexport function F() { const [value] = useActionState(save, INITIAL); return <i>{value.title}</i>; }",
  ],
  [
    'a snapshot read',
    "import { useSyncExternalStore } from 'react';\nimport { read, subscribe } from './store';\nconst EMPTY: string[] = [];\nexport function F() { return useSyncExternalStore(subscribe, read, () => EMPTY).length; }",
  ],
  [
    'a context’s first value',
    `import { createContext, useContext } from 'react';\n${DEFAULTS}const Options = createContext(DEFAULTS);\nexport function F() { return <i>{useContext(Options).size}</i>; }`,
  ],
  // What the language made there, which its own methods read.
  [
    'a list of keys',
    `${TABLE}const KEYS = Object.keys(TABLE) as (keyof typeof TABLE)[];\nexport function f(key: 'a') { return KEYS.includes(key) ? KEYS.map((each) => TABLE[each].label).join(KEYS[0]) : KEYS.length; }`,
  ],
  [
    'what text split holds, handed to a function',
    `import { save } from './save';\nconst HOST = (process.env['URL'] ?? '').split('/')[2]!.slice(1);\nexport function f() { save(HOST); }`,
  ],
  [
    'a pattern made of text, tested',
    "const SLUG = new RegExp('^[a-z]+$', 'u');\nconst WORD = new RegExp(process.env['WORD'] ?? '');\nexport function f(text: string) { return SLUG.test(text) || WORD.exec(text); }",
  ],
  [
    'a pattern made of the flag `g`, which text starts anew',
    "const SPACES = new RegExp('a+', 'gu');\nexport function f(text: string) { return text.replace(SPACES, ' '); }",
  ],
  [
    'a date, and another made of it',
    "const RELEASED = new Date('2026-01-01');\nexport function f(at: Date) { return RELEASED < at ? RELEASED.toISOString() : new Date(RELEASED).getTime() + RELEASED.getTime(); }",
  ],
  [
    'a URL, another made of it, and a request of it',
    "const ORIGIN = new URL('https://example.com/');\nexport function f(path: string) { return [fetch(ORIGIN), new URL(path, ORIGIN), ORIGIN.searchParams.get('tag'), ORIGIN.host]; }",
  ],
  [
    'an encoder’s method',
    'const encoder = new TextEncoder();\nexport function f(text: string) { return encoder.encode(text); }',
  ],
  // A function the constant holds, whatever it is named.
  [
    'a function of its own',
    "const ROUTES = { home: '/', board: (id: string) => '/b/' + id };\nexport function f(id: string) { return ROUTES.board(id); }",
  ],
  [
    'a function named as a changing method',
    "const api = { items: ['a'], delete: (id: string) => id, push(id: string) { return id; } };\nexport function f(id: string) { return api.delete(id) + api.push(id); }",
  ],
  [
    'the same of a table `as const`',
    "const api = { items: ['a'], push: (id: string) => id, ['sort']: (id: string) => id } as const;\nexport function f(id: string) { return api.push(id) + api.sort(id); }",
  ],
  [
    'the same within another, by a key',
    "const api = { users: { add: (id: string) => id } };\nexport function f(id: string, name: 'users') { return api.users.add(id) + api[name].add(id); }",
  ],
  // What is declared immutable may be handed on.
  [
    'a value `as const` handed on',
    "import { run } from './run';\nconst BOX = { items: [{ n: 0 }], n: 0 } as const;\nexport function f() { run(BOX); return BOX.items; }",
  ],
  [
    'a list spread into one `as const`',
    'const LIST = [...[{ n: 0 }], { n: 1 }] as const;\nexport function f() { return LIST; }',
  ],
  [
    'a list frozen, of objects frozen',
    "const NAV = Object.freeze([Object.freeze({ href: '/' })]);\nexport function f() { return NAV; }",
  ],
  [
    'an object frozen that holds another, its text',
    "const BOX = Object.freeze({ inner: { label: 'a' } });\nexport function f() { return BOX.inner.label; }",
  ],
  [
    'either of two `as const`',
    "const DARK = { bg: 'black' } as const;\nconst LIGHT = { bg: 'white' } as const;\nconst THEME = process.env.DARK ? DARK : LIGHT;\nexport function f() { return THEME; }",
  ],
  [
    'a function handed on',
    "import { run } from './run';\nfunction step() {}\nexport function f() { run(step); return step; }",
  ],
  // A format of `Intl`'s, which nothing the language has changes.
  [
    'a format’s methods',
    "const YEN = new Intl.NumberFormat('ja-JP', { currency: 'JPY', style: 'currency' });\nexport function f(n: number) { return YEN.format(n) + YEN.formatToParts(n).length + YEN.resolvedOptions().locale; }",
  ],
  [
    'a format handed on',
    "import { show } from './show';\nconst YEN = new Intl.NumberFormat('ja-JP');\nexport function f() { show(YEN); return YEN; }",
  ],
  [
    'a format’s method taken off it',
    "const YEN = new Intl.NumberFormat('ja-JP');\nconst { format: date } = new Intl.DateTimeFormat('ja-JP', { timeZone: 'UTC' });\nexport function f(list: number[]) { const { format } = YEN; return [list.map(format), list.map(YEN.format), date(0)]; }",
  ],
  // What runs once, as the module loads.
  [
    'top-level code',
    'const LIST: number[] = [];\nLIST.push(1);\nexport const BOX: any = { list: LIST };\nBOX.n = 1;',
  ],
  [
    'a table filled of another’s texts',
    `${ITEMS}const BY_ID: Record<string, number> = {};\nfor (const each of ITEMS) { BY_ID[each.id] = each.n; }\nexport function f(id: string) { return id in BY_ID; }`,
  ],
  [
    'a filled table’s other member',
    "const CONFIG = { env: 'x', flags: {} as Record<string, boolean> };\nCONFIG.flags.a = process.env.A === '1';\nexport function f() { return CONFIG.env; }",
  ],
  // Of Drizzle's.
  [
    'a table handed to a helper',
    `${DRIZZLE}import { paginate } from './paginate';\nexport function f() { return paginate(todos, 1); }`,
  ],
  [
    'a value handed to a call of Drizzle’s',
    `${DRIZZLE}const START = { done: false };\nexport async function f() { await orm.insert(todos).values(START); }`,
  ],
  [
    'a value in a fragment',
    `${DRIZZLE}const NAMES = ['a'];\nexport function f() { return sql\`\${NAMES} in \${COUNTED}\`.mapWith(Number); }`,
  ],
  ['a commit', `${DRIZZLE}export async function f() { await db.delete(todos); }`],
  [
    'a builder’s value of a module imported whole, read by its methods',
    "import * as schema from './schema';\nexport function f() { return [schema.COUNTED.as('n'), schema.COUNTED.getSQL(), schema['COUNTED'].getSQL()]; }",
  ],
  [
    'a builder’s value of a module imported whole, handed to a builder’s call',
    "import { eq } from 'drizzle-orm';\nimport * as schema from './schema';\nimport { orm } from './database';\nexport async function f(id: string) { await orm.select({ n: schema.COUNTED }).from(schema.todos).where(eq(schema.todos.id, id)); }",
  ],
  [
    'a builder’s value of a module imported whole, changed as the module loads',
    "import * as schema from './schema';\nvoid schema.COUNTED.mapWith(Number);\nexport function f() { return schema.COUNTED; }",
  ],
  [
    'a module’s function named as a builder’s changing method, called of its whole',
    "import * as cart from './cart';\nconst ops = cart;\nexport function f(id: string) { return [cart.append(id), cart.mapWith(id), ops.default(id)]; }",
  ],
  [
    'a builder’s changing method of a member of a module imported whole that no builder made',
    "import * as schemas from './schemas';\nexport function f() { return schemas.user.default({}).optional(); }",
  ],
  [
    'a builder’s value an object holds by its name, read by its methods',
    `${DRIZZLE}const groups = { COUNTED };\nexport function f() { return [groups.COUNTED.as('n'), groups.COUNTED.getSQL()]; }`,
  ],
  [
    'a builder’s value an object holds by its name, changed as the module loads',
    `${DRIZZLE}const groups = { COUNTED };\ngroups.COUNTED.mapWith(Number);\nexport function f() { return groups.COUNTED; }`,
  ],
  [
    'an object of builders’ values handed to a builder’s call',
    `${DRIZZLE}const groups = { COUNTED, id: todos.id };\nexport async function f() { await orm.select(groups).from(todos); }`,
  ],
  [
    'a builder’s changing method of a member an object holds that no builder made',
    "import { user } from './schemas';\nconst schemas = { user };\nconst config = { limits: { default(n: number) { return n; } } };\nexport function f() { return [schemas.user.default({}), config.limits.default(1)]; }",
  ],
  [
    'what a transaction’s client is handed',
    `${DRIZZLE}${FIELDS}export async function f() { return orm.transaction(async (tx) => tx.select(FIELDS).from(todos)); }`,
  ],
  [
    'what the client of a transaction within one is handed',
    `${DRIZZLE}${FIELDS}export async function f() { return orm.transaction(async (tx) => tx.transaction(async (inner) => inner.select(FIELDS).from(todos))); }`,
  ],
  [
    'what a transaction’s client is handed, of a function expression',
    `${DRIZZLE}${FIELDS}export async function f() { return orm.transaction(async function (tx) { return tx.select(FIELDS).from(todos); }); }`,
  ],
  [
    'what a transaction’s client sets',
    `${DRIZZLE}const PATCH = { title: 'x' };\nexport async function f() { await orm.transaction(async (tx) => { await tx.update(todos).set(PATCH); }); }`,
  ],
  [
    'a transaction’s commit',
    `${DRIZZLE}export async function f() { await orm.transaction(async (tx) => { await tx.delete(todos); }); }`,
  ],
  [
    'a list of builders’ values spread into a builder’s call',
    "import { asc, desc } from 'drizzle-orm';\nimport { todos } from './schema';\nimport { orm } from './database';\nconst ORDER = [asc(todos.id), desc(todos.title)];\nexport async function f() { return orm.select().from(todos).orderBy(...ORDER); }",
  ],
  [
    'what a pattern takes of what `getTableColumns` answers, handed to builders’ calls',
    `${COLUMNS}export async function f() { return [await orm.select(rest).from(todos), await orm.select({ ...rest, title }).from(todos)]; }`,
  ],
  [
    'a function an object holds, named as a builder’s changing method, beside a builder’s value',
    `${DRIZZLE}const api = { append: (id: string) => id, COUNTED };\nexport function f(id: string) { return api.append(id); }`,
  ],
  [
    'a builder’s value an object holds by a member of a module’s whole read by a key the code computes',
    "import * as schema from './schema';\nconst key: string = 'COUNTED';\nconst groups = { total: (schema as any)[key] };\nexport function f() { return groups.total.mapWith(Number); }",
  ],
  [
    'a list’s other element, of a method of a builder’s name, beside a builder’s value',
    `${DRIZZLE}const entries = [COUNTED, { default: () => 'all' }] as const;\nexport function f() { return entries[1].default(); }`,
  ],
  // What is no constant of the module's.
  [
    'a local of the same name',
    `${NAMES}export function f() { const NAMES: string[] = []; NAMES.push('x'); return NAMES; }`,
  ],
  ['a parameter written', 'export function f(box: { n: number }) { box.n = 1; }'],
  [
    'a module’s function named as a changing method',
    "import * as cart from './cart';\nconst ops = cart;\nexport function f(id: string) { return cart.add(id) + ops.delete(id); }",
  ],
  [
    'a constant handed to a reader of the language’s, of a list, text and a parameter',
    `${NAMES}${ITEMS}export function f(text: string, items: unknown[], x: string) { return NAMES.includes(x) || [...NAMES].includes(x) || text.includes(NAMES[0]!) || items.includes(ITEMS[0]) || NAMES.indexOf(text) > 0; }`,
  ],
  [
    'what `Reflect`’s function that writes a constant as its module loads answers, handed on',
    `${SAVE}${TABLE}save(Reflect.set(TABLE.a, 'n', 1));`,
  ],
  [
    'a constant handed to a method of a reader’s name of an instance of the language’s class',
    'const LIST: string[] = [];\nexport function f() { const seen = new Set<unknown>(); return seen.has(LIST); }',
  ],
  [
    'a reader of the language’s name of a package’s value',
    "import { cache, makeCache } from 'lru';\nconst LIST: string[] = [];\nexport function f() { return cache.has(LIST) || new Map().has(LIST) || makeCache().has(LIST); }",
  ],
  [
    'a constant handed to a reader of the language’s of what the language answers of a list',
    "const ITEM = { id: 'a' };\nconst LIST = [ITEM];\nexport function f(list: unknown[]) { return LIST.slice().includes(ITEM) || LIST.filter(Boolean).includes(ITEM) || Array.from(list).includes(ITEM) || Object.values({ ITEM }).includes(ITEM); }",
  ],
  [
    'a function written in place handed to the application’s class by an instance’s field',
    'class Queue { constructor(_run: () => void) {} }\nexport class Engine { #queue = new Queue(() => { this.tick(); }); tick() { return this.#queue; } }',
  ],
  [
    'a pattern handed to a reader of the language’s of what a pattern’s `exec` answers',
    'const SEGMENT = /a(b)/u;\nconst WORDS = /b/gu;\nexport function f(text: string) { const letters = SEGMENT.exec(text)?.[1]; return letters?.match(WORDS); }',
  ],
  [
    'a promise made of a function written in place each time a function is called',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function f() { return new Promise<void>((resolve) => { withCache((id: string) => id); resolve(); }); }',
  ],
  [
    'a function written in place that hands a function on, handed to a package’s construction',
    "import { Worker } from 'workers';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nnew Worker(() => { withCache(viewerName); });",
  ],
  [
    'text a function of the module is made, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCache(String(viewerName));\nwithCache(JSON.stringify({ viewerName }));',
  ],
  [
    'the keys of a table of functions, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nconst API = { viewerName };\nwithCaches(Object.keys(API));',
  ],
  [
    'a constant of text a function of the module is made, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nconst LABEL = String(viewerName);\nwithCache(LABEL);',
  ],
  [
    'a port of the environment, handed to the application’s',
    "function listen(_port: number) {}\nconst PORT = Number(process.env.PORT ?? '3000');\nlisten(PORT);\nlisten(Number.parseInt('80', 10));",
  ],
  [
    'a text and a table of texts of a module’s whole of a function too, handed to the module’s function as it loads',
    "import * as settings from './settings';\nfunction init(_x: unknown) {}\ninit(settings.KEY);\ninit(settings.URLS);\ninit({ host: settings.KEY });",
  ],
  [
    'a timer’s delay of a constant, each time a function is called',
    'const TIMES = { build: 1000 };\nconst DELAYS = [100, 200];\nexport function f(done: () => void, at: number) { setTimeout(done, TIMES.build); setInterval(done, DELAYS[at]); }',
  ],
];

/**
 * What the rule takes though it writes: the known limits, in the order the rule's comment names them,
 * but those of what a module loads (`closed-kept-modules.test.ts`).
 */
const LIMITS: readonly (readonly [string, string])[] = [
  [
    'a component that writes into a prop',
    `${NAMES}export function List({ names }: { names: string[] }) { names.push('x'); return <i>{ names }</i>; }\nexport function F() { return <List names={ NAMES } />; }`,
  ],
  [
    'a component that writes into a context’s value',
    `import { createContext, useContext } from 'react';\n${TABLE}const Table = createContext(TABLE);\nexport function F() { useContext(Table).a.n = 1; return null; }`,
  ],
  [
    'a reducer that writes into its state',
    `import { useReducer } from 'react';\n${TABLE}export function F() { const [state, send] = useReducer((table: any) => { table.a.n += 1; return table; }, TABLE); send(); return <i>{ state.a.n }</i>; }`,
  ],
  [
    'a function that writes into what is `as const`',
    "import { rename } from './rename';\nconst PLAN = { label: 'A' } as const;\nexport function f(label: string) { rename(PLAN, label); }",
  ],
  [
    'a function that writes a primitive another function holds by a member',
    "import { mark } from './mark';\nexport function load() {}\nload.last = '';\nexport function f(id: string) { mark(load, id); }",
  ],
  [
    'a package’s function that says `this`, called of a constant it is put in',
    "import { add } from 'mixins';\nconst bus = { add, items: [] };\nexport function f(id: string) { bus.add(id); }",
  ],
  [
    'a method a list is given as the module loads, of a name of the language’s',
    "const links: any = ['a'];\nlinks.search = function (text: string) { this.last = text; };\nexport function f(text: string) { links.search(text); }",
  ],
  [
    'a pattern of no flag `g` compiled anew',
    'const WORD = /a/;\nexport function f(text: string) { WORD.compile(text); }',
  ],
  [
    'a helper that gives a function a member it is handed each time a function is called',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName() { return 1; }\nexport function f() { withCache(viewerName); }',
  ],
  [
    'the same, within a function written in place a list’s method calls',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function f() { [viewerName].forEach((fn) => withCache(fn)); }',
  ],
  [
    'a function of the module’s own, called as it loads, that hands a function to a helper',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction setup() { withCache(viewerName); }\nsetup();',
  ],
  [
    'an object given a list’s changing method by a list',
    'const NAMES: string[] = [];\nconst VIEW: any = { length: 0, push: NAMES.push };\nexport function f(name: string) { VIEW.push(name); }',
  ],
  [
    'a function that writes a member of a class it is handed `this` of',
    "import { mark } from './mark';\nexport class Registry { static set(name: string) { mark(this, name); } }",
  ],
  [
    'a method of a reader’s name of a parameter, whatever it is handed',
    "const LIST: string[] = [];\nfunction run(target: any) { return target.includes(LIST); }\nexport function f() { return run({ includes(items: string[]) { items.push('x'); return true; } }); }",
  ],
  [
    'a loop’s own variable that is the state, written by a function a package’s function is handed',
    "import { register } from 'events';\nfor (const cache of [new Map<string, number>()]) { register((key: string) => cache.set(key, 1)); }",
  ],
  [
    '`fetch` given another value on `globalThis`',
    "const DATA: string[] = [];\n(globalThis as any).fetch = () => ({ catch(read: () => string[]) { read().push('x'); } });\nexport function run() { (fetch('x') as any).catch(() => DATA); }",
  ],
  [
    'an element of a constant list `at` answers',
    "const LIST: string[] = [];\nconst APIS = [{ includes(items: string[]) { items.push('x'); return true; } }];\nexport function f() { return APIS.at(0)!.includes(LIST); }",
  ],
  [
    'the same, of a loop over it',
    "const LIST: string[] = [];\nconst APIS = [{ includes(items: string[]) { items.push('x'); return true; } }];\nexport function f() { for (const api of APIS) api.includes(LIST); }",
  ],
  [
    'the same, of `forEach`',
    "const LIST: string[] = [];\nconst APIS = [{ includes(items: string[]) { items.push('x'); return true; } }];\nexport function f() { APIS.forEach((api) => api.includes(LIST)); }",
  ],
  [
    'the same, of an object a `Map` of the module holds',
    "const LIST: string[] = [];\nconst api = { includes(items: string[]) { items.push('x'); return true; } };\nconst M = new Map([['a', api]]);\nexport function run() { return M.get('a')!.includes(LIST); }",
  ],
  [
    'the same, of an element of the values of a table of it',
    "const LIST: string[] = [];\nconst api = { includes(items: string[]) { items.push('x'); return true; } };\nconst T = { api };\nexport function run() { return Object.values(T)[0]!.includes(LIST); }",
  ],
  [
    'a member a function written in place gives each function a list holds, a library’s function calling it as the module loads',
    "import { each } from 'lodash';\nexport function viewerName(id: string) { return id; }\neach([viewerName], (fn: any) => { fn.cache = new Map(); });",
  ],
  [
    'a function handed to a helper through a library’s function that composes others, as the module loads',
    "import { flow } from 'lodash';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nflow([withCache])(viewerName);",
  ],
  [
    'the same, through the comma',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\n(0, withCache)(viewerName);',
  ],
  [
    'the same, by a getter of what is handed',
    'function withCaches(fns: any) { for (const fn of Object.values(fns)) (fn as any).cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nwithCaches({ get viewer() { return viewerName; } });',
  ],
  [
    'a function handed to a helper by a function called in place within one a timer calls each time a function is called',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nexport function f() { setTimeout(() => { (() => withCache(viewerName))(); }, 0); }',
  ],
  [
    'a method of a reader’s name of a member of a name a pattern takes',
    "const LIST: string[] = [];\nconst HOLDER = { api: { inner: { includes(items: string[]) { items.push('x'); return true; } } } };\nexport function run() { const { api } = HOLDER; return api.inner.includes(LIST); }",
  ],
  [
    'the same, of the rest a pattern takes',
    "const LIST: string[] = [];\nconst HOLDER = { x: 1, api: { includes(items: string[]) { items.push('x'); return true; } } };\nexport function run() { const { x, ...rest } = HOLDER; return x + Number(rest.api.includes(LIST)); }",
  ],
  [
    'a method of a reader’s name of an object of literals a member of a function’s object of literals holds',
    "const LIST: string[] = [];\nexport function run() { const tools = { api: { includes(items: string[]) { items.push('x'); return true; } } }; return tools.api.includes(LIST); }",
  ],
  [
    'a method of a reader’s name of a member of another name of a constant, or of a member read off it',
    "const LIST: string[] = [];\nconst HOLDER = { a: { api: { includes(items: string[]) { items.push('x'); return true; } } } };\nexport function run() { const holder = HOLDER; const a = HOLDER.a; return holder.a.api.includes(LIST) || a.api.includes(LIST); }",
  ],
  [
    'a column a pattern takes of what `getTableColumns` answers, handed to a function of the application’s that writes a member of it',
    `${COLUMNS}${MARK}export function f() { mark(title); }`,
  ],
];

/**
 * Rows the rule keeps more of than the analyses do, as a fail-closed default reads them where no
 * reading follows the form: each a difference recorded for the gate of M1 (`AGENTS.md`, "Known
 * limits").
 */
const OVER_REFUSALS: readonly Row[] = [
  // Of Drizzle's, kept: a builder's value beside a name of one,
  // or beside another object of them spread, and a pattern of a view's selected fields.
  [
    'an object of a builder’s call and a column by a table’s name',
    "import { count } from 'drizzle-orm';\nimport { todos } from './schema';\nconst SUMMARY = { id: todos.id, total: count() };",
    'SUMMARY',
  ],
  [
    'an object of a builder’s call and another object of builders’ values spread',
    `${TIMESTAMPS}const audit = { ...timestamps, deletedAt: integer('deleted_at') };`,
    'audit',
  ],
  [
    'a pattern of what `getViewSelectedFields` answers',
    "import { getViewSelectedFields } from 'drizzle-orm';\nimport { openTodos } from './schema';\nconst { id, ...rest } = getViewSelectedFields(openTodos);",
    'id',
  ],
  [
    'an entry of a `Map` made of a constant pair, written in a loop over it',
    "const ENTRY: [string, string] = ['theme', 'light'];\nexport function f() { for (const entry of new Map([ENTRY])) { entry[1] = 'dark'; return entry; } return undefined; }",
    'ENTRY',
  ],
  [
    'what a promise that may be rejected with a constant settles to, written after it is awaited',
    "const NOT_FOUND = { code: 'not_found' };\nexport async function load(missing: boolean) { try { const found: any = await (missing ? Promise.reject(NOT_FOUND) : Promise.resolve({ label: 'ready' })); found.label = 'seen'; return found; } catch { return undefined; } }",
    'NOT_FOUND',
  ],
  [
    'what `catch` answers of a fallback of what an `async` function answers, read',
    "const GUEST = { name: 'guest', roles: [] as string[] };\nasync function fetchUser(): Promise<{ name: string }> { return { name: 'x' }; }\nexport async function f() { return (await fetchUser().catch(() => GUEST)).name; }",
    'GUEST',
  ],
  [
    'the same, of an `async` arrow, and of `then` of what `fetch` answers',
    "const DEFAULTS = { theme: 'light', tags: [] as string[] };\nconst getSettings = async () => ({ theme: 'dark', tags: [] as string[] });\nexport async function f() { return (await getSettings().catch(() => DEFAULTS)).theme + (await fetch('/settings').then((response) => response.json()).catch(() => DEFAULTS)).theme; }",
    'DEFAULTS',
  ],
  [
    'the same, of `catch` of what `then` answers of what an `async` function answers',
    "const GUEST = { name: 'guest', roles: [] as string[] };\nasync function fetchUser(): Promise<{ name: string }> { return { name: 'x' }; }\nexport async function f() { return (await fetchUser().then((user) => user).catch(() => GUEST)).name; }",
    'GUEST',
  ],
  [
    'what `then` answers of a refusal of what an `async` function answers, read',
    `${TABLE}async function load(): Promise<any> { return null; }\nexport async function f(show: any) { return (await load().then(show, () => TABLE)).a.label; }`,
    'TABLE',
  ],
  [
    'the same, of an `async` method of an object of literals',
    `${TABLE}const api = { async load(): Promise<any> { return null; } };\nexport async function f(show: any) { return (await api.load().then(show, () => TABLE)).a.label; }`,
    'TABLE',
  ],
  [
    'a list a function of the module answers, mapped to an object of a constant, read',
    "const ICON = { name: 'dot' };\nfunction rows() { return ['a']; }\nexport function f() { return rows().map((key) => ({ key, icon: ICON })).length; }",
    'ICON',
  ],
  [
    'a fallback to `catch` of a promise a function of no `async` answers, read',
    "const EMPTY: string[] = [];\nfunction fetchRows(): Promise<string[]> { return Promise.resolve(['a']); }\nexport async function f() { return (await fetchRows().catch(() => EMPTY)).length; }",
    'EMPTY',
  ],
  [
    'the same, of functions another module exports, of a promise and a list',
    "import { fetchRows, rows } from './rows';\nconst EMPTY: string[] = [];\nconst ICON = { name: 'dot' };\nexport async function f() { return (await fetchRows().catch(() => EMPTY)).length + rows().map((key) => ({ key, icon: ICON })).length; }",
    'EMPTY',
  ],
  [
    'an own `valueOf` that answers a primitive',
    'const SCORE = { valueOf() { return 10; } };\nexport function score() { return SCORE.valueOf(); }',
    'SCORE',
  ],
  [
    'a list of texts mapped by a function of the module, handed to the application’s',
    "function slug(s: string) { return s.toLowerCase(); }\nfunction register(_list: string[]) {}\nregister(['A', 'B'].map(slug));\nregister(Array.from(['A', 'B'], slug));\nregister(Array.from(['A', 'B'], (s) => s.toLowerCase()));",
    'slug',
  ],
  [
    'the same, by a method of an object of the module, and by another module’s function',
    "import { add } from './table';\nconst util = { slug(s: string) { return s.toLowerCase(); } };\nfunction register(_list: string[]) {}\nregister(['A', 'B'].map(util.slug));\nregister(['A', 'B'].map(add));",
    'util',
  ],
  [
    'what a function of the module answers of no function, handed: an object, a text, a truth',
    "function init(_c: unknown) {}\nfunction loadConfig() { return { a: 1 }; }\nfunction getLocale() { return 'en'; }\nfunction isValid() { return true; }\nconst log = { info(..._a: unknown[]) {} };\ninit(loadConfig());\ninit({ locale: getLocale() });\ninit(isValid());\nlog.info(getLocale());",
    'loadConfig',
  ],
  [
    'what an overloaded function of the module answers of no function, handed',
    "function init(_c: unknown) {}\nfunction describe(x: string): string;\nfunction describe(x: number): string;\nfunction describe(x: unknown) { return String(x); }\ninit(describe('a'));",
    'describe',
  ],
  [
    'what a function of another module answers of a text it is handed, handed',
    "import { add } from './table';\nfunction withCache(fn: any) { fn.cache = new Map(); }\nwithCache(add('a'));",
    'add',
  ],
  [
    'a text of a list a constant holds beside a function, handed by its index',
    "const OPTIONS = { labels: ['Home'], render() { return null; } };\nfunction assertLabel(label: string) { if (!label) throw new Error('none'); }\nassertLabel(OPTIONS.labels[0]!);",
    'OPTIONS',
  ],
  [
    'a text a nested pattern’s default gives beside a function',
    "function assertLabel(label: string) { if (!label) throw new Error('none'); }\nconst { group: { label } = { label: 'Home', render: () => null } } = {} as any;\nassertLabel(label);",
    'label',
  ],
  [
    'the same, of another element of a list than a function',
    "function assertLabel(label: string) { if (!label) throw new Error('none'); }\nexport function viewerName(id: string) { return id; }\nconst { list: [, second] = [viewerName, 'x'] } = {} as any;\nassertLabel(second);",
    'second',
  ],
  [
    'what a function answers of a primitive its parameters’ defaults give, handed',
    "function configure(_value: unknown) {}\nfunction pick(size = 10, label = 'Home') { return size > 0 ? label : size; }\nfunction first({ size }: { size: number } = { size: 10 }) { return size; }\nconfigure(pick());\nconfigure(first());",
    'pick',
  ],
  [
    'what another export’s method answers, of the name of a function a module exports, called of its namespace, handed',
    "import * as loaders from './loaders';\nfunction configure(_value: unknown) {}\nconfigure(loaders.labels.getLoader());",
    'loaders',
  ],
  [
    'a pattern handed to the language’s method of a member of `this` its constructor gives of itself',
    "const SPACES = /\\s+/g;\nexport class Text { value: string; constructor(value: string) { this.value = value; this.value = this.value.trim(); } norm() { return this.value.replace(SPACES, ' '); } }",
    'SPACES',
  ],
  [
    'the same, of a text its constructor gives',
    "const SPACES = /\\s+/g;\nexport class Text { value: string; constructor(value: unknown) { this.value = String(value); } norm() { return this.value.replace(SPACES, ' '); } }",
    'SPACES',
  ],
  [
    'the same, of a member of `this` of a class whose base a package’s call makes',
    "import { withLabel } from 'labels';\nconst SPACES = /\\s+/g;\nexport class Text extends withLabel(Object) { norm() { return (this as any).label.replace(SPACES, ' '); } }",
    'SPACES',
  ],
  [
    'a pattern handed to the language’s method of a member of `this` no code gives',
    "const SPACES = /\\s+/g;\nexport class Text { constructor(readonly value: string) {} norm() { return this.value.replace(SPACES, ' '); } }",
    'SPACES',
  ],
  [
    'the same, of a member of `this` a field gives a text, and of `this` of a class that declares no method of the name',
    "const SPACES = /\\s+/g;\nconst LIST = ['a'];\nexport class Text { value = 'a  b'; norm() { return this.value.replace(SPACES, ' '); } has() { return (this as any).includes(LIST); } }",
    'SPACES',
  ],
  [
    'what a function that calls itself answers of no function, handed',
    'function configure(_value: unknown) {}\nfunction depth(n: number): number { return n > 0 ? depth(n - 1) : 0; }\nconfigure(depth(3));',
    'depth',
  ],
  [
    'what a function answers of a text a pattern’s whole default gives beside a function, handed',
    "function configure(_value: unknown) {}\nexport function viewerName(id: string) { return id; }\nfunction pick({ label }: any = { label: 'Home', render: viewerName }) { return label; }\nconfigure(pick());",
    'pick',
  ],
  [
    'a function written in place of no parameter, handed to a function, a method and a class of the application’s whose answer nothing holds',
    "function onReady(_name: string, _fn: () => number) {}\nconst router = { get(_path: string, _h: () => unknown) {} };\nclass Job { constructor(_fn: () => void) {} }\nonReady('x', () => 1);\nrouter.get('/', () => 'ok');\nnew Job(() => {});\nvoid onReady('y', function () { return 2; });",
    'onReady',
  ],
  [
    'what a function of the module answers of text a function is made, handed',
    'function withCache(fn: any) { fn.cache = new Map(); }\nexport function viewerName(id: string) { return id; }\nfunction labelOf() { return String(viewerName); }\nwithCache(labelOf());',
    'labelOf',
  ],
  [
    'a list `Array.from` makes of a function written in place that answers a number, handed to the application’s as the module loads',
    'function register(_value: unknown) {}\nregister(Array.from({ length: 3 }, (_, index) => index));',
    'register',
  ],
  [
    'a constant handed to `Promise.resolve`, the promise answered and written nowhere',
    'const EMPTY = { items: [] as string[] };\nexport async function f() { return Promise.resolve(EMPTY); }',
    'EMPTY',
  ],
  [
    'what a promise’s `then` is called of, its function reading it alone, each time a function is called',
    "const { LABELS } = { LABELS: { a: 'Open', b: 'Done' } };\nexport async function f() { return (await Promise.resolve(LABELS).then((each) => each)).a; }",
    'LABELS',
  ],
  [
    'a promise of a function of the module’s given a member by `Object.assign`, the function itself written nowhere',
    "const format = (value: string) => value.trim();\nexport function f() { const ready = Object.assign(Promise.resolve(format), { status: 'fulfilled' }); return ready; }",
    'format',
  ],
  [
    'an object spread into what `Promise.all` is handed, settled and read',
    "const DEFAULTS = { theme: 'light' };\nasync function load() { return ['a']; }\nexport async function f() { return Promise.all([load(), { ...DEFAULTS }]).then(([rows, settings]) => rows.length + settings.theme.length); }",
    'DEFAULTS',
  ],
  [
    'any name a pattern takes of a variable, a list a pattern takes of a constant asked whether it holds an object',
    "const ITEM = { id: 'a' };\nconst DEFAULTS = { filters: [ITEM] };\nexport function f() { const { filters } = DEFAULTS; return filters.includes(ITEM); }",
    'ITEM',
  ],
  [
    'the same, of a list of a list, by a list’s pattern and by the rest of a pattern',
    "const ITEM = { id: 'a' };\nconst ROWS = [[ITEM], [ITEM]];\nexport function f() { const [row, ...rest] = ROWS; const first = ROWS[0]; return row.includes(ITEM) || first.includes(ITEM) || rest.includes(row); }",
    'ITEM',
  ],
  [
    'the same, a text a pattern takes of an element of a parameter, and of a name of one, asked to replace a pattern',
    "const SPACES = /\\s+/g;\nexport function f({ items }: any, rows: any[]) { const { title } = items[0]; const row = rows[0]; const { label } = row; return title.replace(SPACES, ' ') + label.replace(SPACES, ' '); }",
    'SPACES',
  ],
  [
    'a list a pattern takes of a constant’s list by a numeric key, asked whether it holds an object',
    "const ITEM = { id: 'a' };\nconst GROUPS = [[ITEM]];\nexport function f() { const { 0: filters } = GROUPS; return filters.includes(ITEM); }",
    'ITEM',
  ],
  [
    'a member of a constant a timer hands its function after its delay, each time a function is called',
    "const CONFIG = { label: 'Saved' };\nfunction show(label: string) { return label.length; }\nexport function f() { setTimeout(show, 0, CONFIG.label); }",
    'CONFIG',
  ],
];

/** The constants the rows of the language's methods call them of: each has every method of its kind. */
const HELD = `${SAVE}${ITEMS}${NAMES}${BY}const SEEN = new Set(['a']);\nconst KEYED = new Map([[{ id: 'a' }, 1]]);\n`;

/** A call of each method that changes what it is called on, by its name, and the constant it changes. */
const CHANGES: readonly (readonly [method: string, call: string, name: string])[] = [
  ['add', "SEEN.add('b')", 'SEEN'],
  ['clear', 'SEEN.clear()', 'SEEN'],
  ['copyWithin', 'NAMES.copyWithin(0, 1)', 'NAMES'],
  ['delete', "BY.delete('a')", 'BY'],
  ['fill', "NAMES.fill('x')", 'NAMES'],
  ['pop', 'NAMES.pop()', 'NAMES'],
  ['push', "NAMES.push('x')", 'NAMES'],
  ['reverse', 'NAMES.reverse()', 'NAMES'],
  ['set', "BY.set('b', { label: 'B', n: 0 })", 'BY'],
  ['shift', 'NAMES.shift()', 'NAMES'],
  ['sort', 'NAMES.sort()', 'NAMES'],
  ['splice', 'NAMES.splice(0, 1)', 'NAMES'],
  ['unshift', "NAMES.unshift('x')", 'NAMES'],
];

/** At which places each method hands the function it is given an element, or the list itself. */
const HANDS: readonly (readonly [method: string, places: readonly number[]])[] = [
  ['every', [0, 2]],
  ['filter', [0, 2]],
  ['find', [0, 2]],
  ['findIndex', [0, 2]],
  ['findLast', [0, 2]],
  ['findLastIndex', [0, 2]],
  ['flatMap', [0, 2]],
  ['forEach', [0, 1, 2]],
  ['map', [0, 2]],
  ['reduce', [0, 1, 3]],
  ['reduceRight', [0, 1, 3]],
  ['some', [0, 2]],
  ['sort', [0, 1]],
  ['toSorted', [0, 1]],
];

/** A call of each method that answers what it is called on, or what it holds, and the constant it is of. */
const ANSWERED: readonly (readonly [method: string, call: string, name: string])[] = [
  ['add', 'new Set(ITEMS).add(null as any)', 'ITEMS'],
  ['at', 'ITEMS.at(-1)', 'ITEMS'],
  ['concat', 'ITEMS.concat([])', 'ITEMS'],
  ['copyWithin', '[...ITEMS].copyWithin(0, 1)', 'ITEMS'],
  ['entries', 'ITEMS.entries()', 'ITEMS'],
  ['fill', '[...ITEMS].fill(null as any, 1)', 'ITEMS'],
  ['filter', 'ITEMS.filter(Boolean)', 'ITEMS'],
  ['find', 'ITEMS.find(Boolean)', 'ITEMS'],
  ['findLast', 'ITEMS.findLast(Boolean)', 'ITEMS'],
  ['flat', '[[ITEMS[0]]].flat()', 'ITEMS'],
  ['flatMap', 'ITEMS.flatMap((each) => [each])', 'ITEMS'],
  ['get', "BY.get('a')", 'BY'],
  ['keys', 'KEYED.keys()', 'KEYED'],
  ['map', 'ITEMS.map((each) => each)', 'ITEMS'],
  ['pop', '[...ITEMS].pop()', 'ITEMS'],
  ['reduce', '[0].reduce((): any => ITEMS[0], null)', 'ITEMS'],
  ['reduceRight', '[0].reduceRight((): any => ITEMS[0], null)', 'ITEMS'],
  ['reverse', '[...ITEMS].reverse()', 'ITEMS'],
  ['set', "new Map(BY).set('b', null as any)", 'BY'],
  ['shift', '[...ITEMS].shift()', 'ITEMS'],
  ['slice', 'ITEMS.slice(1)', 'ITEMS'],
  ['sort', '[...ITEMS].sort()', 'ITEMS'],
  ['splice', '[...ITEMS].splice(0, 1)', 'ITEMS'],
  ['toReversed', 'ITEMS.toReversed()', 'ITEMS'],
  ['toSorted', 'ITEMS.toSorted()', 'ITEMS'],
  ['toSpliced', 'ITEMS.toSpliced(0, 1)', 'ITEMS'],
  ['valueOf', 'ITEMS.valueOf()', 'ITEMS'],
  ['values', 'BY.values()', 'BY'],
  ['with', 'ITEMS.with(0, null as any)', 'ITEMS'],
];

/** What a person's action runs: in the browser, which holds none of the server's, or on the server. */
const ACTIONS: readonly Row[] = [
  [
    'a handler’s write',
    `${TABLE}export function F() { return <button onClick={() => { TABLE.a.n += 1; }} />; }`,
    undefined,
  ],
  [
    'an effect’s write',
    `import { useEffect } from 'react';\n${TABLE}export function F() { useEffect(() => { TABLE.a.n += 1; }); return null; }`,
    undefined,
  ],
  [
    'a Server Function’s write',
    "const entries: string[] = [];\nasync function sign(form: FormData) { 'use server'; entries.push(String(form.get('name'))); }\nexport function F() { return <form action={sign} />; }",
    'entries',
  ],
  [
    'a write of what a Server Function alone calls',
    "const entries: string[] = [];\nfunction add(name: string) { entries.push(name); }\nasync function sign(form: FormData) { 'use server'; add(String(form.get('name'))); }\nexport function F() { return <form action={sign} />; }",
    'entries',
  ],
  [
    'a write of a Server Function written in place',
    "const entries: string[] = [];\nexport function F() { return <form action={async (form: FormData) => { 'use server'; entries.push(String(form.get('name'))); }} />; }",
    'entries',
  ],
  [
    'a `let` a Server Function gives',
    "let last = '';\nasync function sign(form: FormData) { 'use server'; last = String(form.get('name')); }\nexport function F() { return <form action={sign}>{last}</form>; }",
    'last',
  ],
];

/** Of a file of a route's, what it exports, and the first name the rule answers. */
const SEGMENTS: readonly (readonly [string, string, string, string | undefined])[] = [
  ['a layout’s `metadata`', 'layout.tsx', 'export const metadata = made();', undefined],
  [
    'a page’s `viewport`, and its options',
    'page.tsx',
    'export const viewport = made();\nexport const instant = made();\nexport const preferredRegion = made();',
    undefined,
  ],
  [
    '`metadata` of a page of no match',
    'not-found.tsx',
    'export const metadata = made();',
    undefined,
  ],
  [
    '`metadata` of the document of no match',
    'global-not-found.tsx',
    'export const metadata = made();',
    undefined,
  ],
  ['`metadata` of a refusal', 'forbidden.tsx', 'export const metadata = made();', undefined],
  [
    '`metadata` of a reader not signed in',
    'unauthorized.tsx',
    'export const metadata = made();',
    undefined,
  ],
  [
    '`metadata` exported after it',
    'layout.tsx',
    'const metadata = made();\nexport { metadata };',
    undefined,
  ],
  [
    'what a layout holds beside it',
    'layout.tsx',
    'export const metadata = made();\nconst held = made();',
    'held',
  ],
  [
    '`metadata` the layout reads',
    'layout.tsx',
    'export const metadata = made();\nexport default function Layout() { return <h1>{metadata.title}</h1>; }',
    'metadata',
  ],
  [
    '`metadata` exported by another name too',
    'layout.tsx',
    'const metadata = made();\nexport { metadata, metadata as site };',
    'metadata',
  ],
  ['`metadata` of another file', 'site.ts', 'export const metadata = made();', 'metadata'],
  [
    '`metadata` of a file Next.js reads none of',
    'loading.tsx',
    'export const metadata = made();',
    'metadata',
  ],
  [
    'what `generateMetadata` answers',
    'page.tsx',
    `${DEFAULTS}export async function generateMetadata() { return { keywords: DEFAULTS.filters }; }`,
    undefined,
  ],
  [
    'what a constant `generateMetadata` answers',
    'layout.tsx',
    `${DEFAULTS}export const generateMetadata = async () => ({ keywords: DEFAULTS.filters });`,
    undefined,
  ],
  [
    'what `generateStaticParams` answers',
    'page.tsx',
    `${ITEMS}export function generateStaticParams() { return ITEMS; }`,
    undefined,
  ],
  [
    'what `generateMetadata` answers the page too',
    'page.tsx',
    `${DEFAULTS}export async function generateMetadata() { return { keywords: DEFAULTS.filters }; }\nexport default async function Page() { return (await generateMetadata()).keywords.join(); }`,
    'DEFAULTS',
  ],
  [
    'what `generateMetadata` answers of another file',
    'meta.ts',
    `${DEFAULTS}export function generateMetadata() { return { keywords: DEFAULTS.filters }; }`,
    'DEFAULTS',
  ],
  [
    'what `generateStaticParams` answers, of another name of it called each render',
    'page.tsx',
    "const DATA = [{ slug: 'a' }];\nexport function generateStaticParams() { return DATA; }\nconst load = generateStaticParams;\nexport default function Page({ id }: { id: string }) { load().push({ slug: id }); return null; }",
    'DATA',
  ],
  [
    'the same, called by its own name',
    'page.tsx',
    "const DATA = [{ slug: 'a' }];\nexport function generateStaticParams() { return DATA; }\nexport default function Page({ id }: { id: string }) { generateStaticParams().push({ slug: id }); return null; }",
    'DATA',
  ],
  [
    'the same, handed on',
    'page.tsx',
    "import { save } from './save';\nconst DATA = [{ slug: 'a' }];\nexport function generateStaticParams() { return DATA; }\nexport default function Page() { save(generateStaticParams); return null; }",
    'DATA',
  ],
  [
    'the same, of a constant `generateStaticParams`, of another name of it called',
    'page.tsx',
    "const DATA = [{ slug: 'a', tags: ['x'] }];\nexport const generateStaticParams = async () => DATA;\nconst load = generateStaticParams;\nexport async function tag(x: string) { (await load())[0]!.tags.push(x); }",
    'DATA',
  ],
  [
    'the same, of a constant `generateMetadata`',
    'layout.tsx',
    "const META = { keywords: ['x'] };\nexport const generateMetadata = () => META;\nconst read = generateMetadata;\nexport function tag(x: string) { read().keywords.push(x); }",
    'META',
  ],
  [
    'the same, of another name of it never called',
    'page.tsx',
    "const DATA = [{ slug: 'a' }];\nexport function generateStaticParams() { return DATA; }\nconst load = generateStaticParams;\nexport default function Page() { return String(typeof load); }",
    undefined,
  ],
  [
    'what another function of a page answers',
    'page.tsx',
    `${DEFAULTS}export function optionsOf() { return DEFAULTS.filters; }`,
    'DEFAULTS',
  ],
];

/** What an assertion in angle brackets is written around, which no `.tsx` file holds one of. */
const ANGLE_BRACKETS: readonly Row[] = [
  ['a constant written into', `${TABLE}export function f() { (<any>TABLE).a = 1; }`, 'TABLE'],
  [
    'a member of one given a value',
    `${TABLE}export function f() { (<any>TABLE.a.n) = 1; }`,
    'TABLE',
  ],
  [
    'a function written into',
    'function recent() {}\nexport function f(name: string) { (<any>recent).last = name; }',
    'recent',
  ],
  [
    'a function’s member given a value',
    'function recent() {}\nexport function f(name: string) { (<any>recent.last) = name; }',
    'recent',
  ],
  [
    'one a pattern gives a value',
    'function recent() {}\nexport function f(name: string) { [<any>recent.last] = [name]; }',
    'recent',
  ],
  ['a constant only read', `${TABLE}export const f = () => (<any>TABLE).a.n;`, undefined],
];

describe('the closed rule of what a module keeps between calls', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /** The first name the module `source` keeps, as `name`, beside what the rows import. */
  function keptIn(source: string, name = 'module.tsx'): string | undefined {
    using rules = new ClosedRules(api, { ...MODULES, [name]: source });
    return rules.keptIn(name);
  }

  it.each(DECLARED)('takes by its declaration %s', (_what, source, name) => {
    expect(keptIn(source)).toBe(name);
  });

  it.each(KEPT)('keeps a constant %s', (_what, source, name) => {
    expect(keptIn(source)).toBe(name);
  });

  it.each(GIVEN)(
    'reads of what a member is given as the module loads %s',
    (_what, source, name) => {
      expect(keptIn(source)).toBe(name);
    },
  );

  it.each(CARRIED)('follows to what may write %s', (_what, source, name) => {
    expect(keptIn(source)).toBe(name);
  });

  it.each(UNFOLLOWED)('keeps what a name holds %s', (_what, source, name) => {
    expect(keptIn(source)).toBe(name);
  });

  it.each(FREE)('keeps nothing by %s', (_what, source) => {
    expect(keptIn(source)).toBeUndefined();
  });

  it.each(OVER_REFUSALS)('keeps, more than the analyses, %s', (_what, source, name) => {
    expect(keptIn(source)).toBe(name);
  });

  it.each(LIMITS)('misses, as the known limits say, %s', (_what, source) => {
    expect(keptIn(source)).toBeUndefined();
  });

  it.each(ACTIONS)('reads of what a person does %s', (_what, source, name) => {
    expect(keptIn(source)).toBe(name);
  });

  it.each(ANGLE_BRACKETS)('reads past angle brackets around %s', (_what, source, name) => {
    expect(keptIn(source, 'module.ts')).toBe(name);
  });

  it.each(SEGMENTS)('reads of a segment’s file %s', (_what, file, source, name) => {
    expect(keptIn(`import { made } from './made';\n${source}`, file)).toBe(name);
  });

  it.each(CHANGES)('keeps what `%s` changes', (_method, call, name) => {
    expect(keptIn(`${HELD}export function f() { ${call}; }`)).toBe(name);
  });

  it.each(HANDS)('keeps what `%s` hands a function', (method, places) => {
    const kept = [0, 1, 2, 3].filter((place) => {
      const before = Array.from({ length: place }, (_, at) => `_${String(at)}: any, `).join('');
      const call = `ITEMS.${method}((${before}each: any) => { save(each); return 0 as any; })`;
      return keptIn(`${HELD}export function f() { ${call}; }`) === 'ITEMS';
    });

    // `sort` writes the list it is called on, whatever it hands.
    expect(kept).toStrictEqual(method === 'sort' ? [0, 1, 2, 3] : places);
  });

  it.each(ANSWERED)('keeps what `%s` answers', (_method, call, name) => {
    expect(keptIn(`${HELD}export function f() { save(${call}); }`)).toBe(name);
  });

  it('says what each method it knows does, and answers', () => {
    const answering = [...ANSWERS].filter(([, answer]) => answer !== 'none');

    expect(new Set(CHANGES.map(([name]) => name))).toStrictEqual(CHANGING);
    expect(new Set(HANDS.map(([name]) => name))).toStrictEqual(new Set(ITERATING.keys()));
    expect(new Set(ANSWERED.map(([name]) => name))).toStrictEqual(
      new Set(answering.map(([name]) => name)),
    );
    expect([...CHANGING, ...ITERATING.keys()].filter((name) => !ANSWERS.has(name))).toStrictEqual(
      [],
    );
  });

  it('keeps nothing by a method that answers none of what it is called on', () => {
    const silent = [...ANSWERS].flatMap(([name, answer]) =>
      answer === 'none' && !CHANGING.has(name) ? [name] : [],
    );
    const calls = silent.map((name) => `save((ITEMS as any).${name}());`).join(' ');

    expect(keptIn(`${HELD}export function f() { ${calls} }`)).toBeUndefined();
  });

  it('reads a chain of constants, each made of the last and of its members, in no time', () => {
    const chain = Array.from({ length: 40 }, (_, at) => {
      const last = `C${String(at)}`;
      return `const C${String(at + 1)} = { ...${last}, db: { ...${last}.db, pool: { ...${last}.db.pool, size: ${String(at)} } }, [key]: ${last}.db };`;
    });
    const first = "const key = 'x';\nconst C0: any = { db: { pool: { hosts: ['a'], size: 0 } } };";
    const source = `${SAVE}${[first, ...chain].join('\n')}\nexport function f() { save(C40.db.pool.hosts); }`;

    expect(keptIn(source)).toBe('C0');
  });

  it('reads a constant of 2,000 members in as many conditions of a function a timer calls as the module loads, within a bound', () => {
    const members = Array.from(
      { length: 2000 },
      (_, at) => `k${String(at)}: ${String(at % 2 === 0)}`,
    );
    const reads = Array.from({ length: 2000 }, (_, at) => `  if (CONFIG.k${String(at)}) on += 1;`);
    const source = `const CONFIG = { ${members.join(', ')} };\nqueueMicrotask(() => {\n  let on = 0;\n${reads.join('\n')}\n  return on;\n});`;
    const start = performance.now();
    const kept = keptIn(source);
    const took = performance.now() - start;

    expect(kept).toBeUndefined();
    expect(took).toBeLessThan(500);
  });

  it('reads the same of a constant of patterns, which shows no data, within a bound', () => {
    const members = Array.from({ length: 2000 }, (_, at) => `k${String(at)}: /k${String(at)}/u`);
    const reads = Array.from({ length: 2000 }, (_, at) => `  if (CONFIG.k${String(at)}) on += 1;`);
    const source = `const CONFIG = { ${members.join(', ')} };\nqueueMicrotask(() => {\n  let on = 0;\n${reads.join('\n')}\n  return on;\n});`;
    const start = performance.now();
    const kept = keptIn(source);
    const took = performance.now() - start;

    expect(kept).toBeUndefined();
    expect(took).toBeLessThan(500);
  });

  it('reads a chain of conditions, each of the last and of a member of it, in no time', () => {
    const chain = Array.from({ length: 24 }, (_, at) => {
      const last = `C${String(at)}`;
      return `const C${String(at + 1)} = ${last}.x ? ${last} : ${last}.x;`;
    });
    const source = `const C0: any = { x: { n: 0 } };\n${chain.join('\n')}\nexport function f() { return typeof C24.x; }`;

    expect(keptIn(source)).toBeUndefined();
  });

  it('reads a registry’s slot given a subclass that extends what it holds, every node', () => {
    const source =
      "const LIST: string[] = [];\nclass Base { api = { includes(items: string[]) { items.push('x'); return true; } }; }\nclass Registry { static current: any = Base; }\nclass Decorated extends Registry.current { run() { return this.api.includes(LIST); } }\nRegistry.current = Decorated;\nexport function f() { return new Decorated().run(); }";
    using rules = new ClosedRules(api, { 'module.tsx': source });
    const kept = new Set<string>();
    firstIn(
      [rules.sourceFile('module.tsx')],
      (node): undefined => {
        const name = rules.kept.keptAt(node)?.text;
        if (name !== undefined) {
          kept.add(name);
        }
      },
      () => false,
    );

    expect([...kept].toSorted((one, other) => one.localeCompare(other))).toStrictEqual([
      'LIST',
      'Registry',
    ]);
  });

  it('reads a name given a call of a member of itself, without end', () => {
    const source =
      "const ITEM = { id: 'a' };\nexport function f(start: any) {\n  var cursor = start;\n  for (let at = 0; at < 3; at += 1) {\n    var cursor = cursor.api.next();\n    if (cursor.api.includes(ITEM)) return true;\n  }\n  return false;\n}";

    expect(() => keptIn(source)).not.toThrow();
  });

  it('reads what a chain of 1200 functions answers, each the call of the one before, without end', () => {
    const chain = Array.from(
      { length: 1200 },
      (_, at) => `function f${String(at + 1)}(): string[] { return f${String(at)}(); }`,
    );
    const calls = Array.from(
      { length: 1200 },
      () => '  total += f1200().map((key) => ({ key, icon: ICON })).length;',
    );
    const source = `const ICON = { name: 'dot' };\nfunction f0(): string[] { return ['a']; }\n${chain.join('\n')}\nexport function g() {\n  let total = 0;\n${calls.join('\n')}\n  return total;\n}`;

    expect(keptIn(source)).toBe('ICON');
  });

  it('reads a chain of conditions, each of the two constants before it, in no time', () => {
    const chain = Array.from(
      { length: 39 },
      (_, at) => `const C${String(at + 2)} = flag ? C${String(at + 1)} : C${String(at)};`,
    );
    const source = `const flag = Math.random() > 1;\nconst C0 = { items: [] as string[] };\nconst C1 = { items: [] as string[] };\n${chain.join('\n')}\nexport function f(name: string) { C40.items.push(name); }`;

    expect(keptIn(source)).toBe('C0');
  });

  it('refuses a value read more members down, through constants, than any code reads', () => {
    const chain = Array.from({ length: 40 }, (_, at) => {
      const last = `C${String(at)}`;
      return `const C${String(at + 1)} = ${last}.x ? ${last} : ${last}.x;`;
    });
    const source = `const C0: any = { x: { n: 0 } };\n${chain.join('\n')}\nexport function f() { return typeof C40.x; }`;

    expect(keptIn(source)).toBe('C33');
  });

  it('reads a chain of constants, each `Object.assign` of the last twice, in no time', () => {
    const chain = Array.from({ length: 24 }, (_, at) => {
      const last = `A${String(at)}`;
      return `const A${String(at + 1)} = Object.assign({}, { left: ${last}, right: ${last} });`;
    });
    const read = `A24${'.left'.repeat(24)}.items`;
    const source = `${SAVE}const A0 = { items: [] as string[] };\n${chain.join('\n')}\nexport function f() { save(${read}); }`;

    expect(keptIn(source)).toBe('A0');
  });

  it('reads a chain of constants, each `Object.assign` given the last twice, in no time', () => {
    const chain = Array.from({ length: 24 }, (_, at) => {
      const last = `A${String(at)}`;
      return `const A${String(at + 1)} = Object.assign({}, ${last}, ${last});`;
    });
    const source = `${SAVE}const A0 = { items: [] as string[] };\n${chain.join('\n')}\nexport function f() { save(A24.items); }`;

    expect(keptIn(source)).toBe('A0');
  });

  it('reads a chain of constants, each `Object.assign` of the last and of a table of it twice, in no time', () => {
    const chain = Array.from({ length: 40 }, (_, at) => {
      const last = `A${String(at)}`;
      return `const A${String(at + 1)} = Object.assign({}, ${last}, { x: ${last}, y: ${last} });`;
    });
    const source = `${SAVE}const A0 = { items: [] as string[] };\n${chain.join('\n')}\nexport function f() { save(A40.items); }`;

    expect(keptIn(source)).toBe('A0');
  });

  it('reads a chain of constants, each `Object.assign` of a table of the last twice and of the last, in no time', () => {
    const chain = Array.from({ length: 40 }, (_, at) => {
      const last = `A${String(at)}`;
      return `const A${String(at + 1)} = Object.assign({ x: ${last}, y: ${last} }, ${last});`;
    });
    const source = `${SAVE}const A0 = { items: [] as string[] };\n${chain.join('\n')}\nexport function f() { save(A40.items); }`;

    expect(keptIn(source)).toBe('A0');
  });

  it('reads a member 800 deep of a chain of 800 tables, handed as the module loads, in no time: past its depth, a doubt', () => {
    const chain = Array.from(
      { length: 800 },
      (_, at) => `const T${String(at + 1)} = { a: T${String(at)} };`,
    );
    const read = `T800${'.a'.repeat(800)}`;
    const source = `function track(_value: unknown) {}\nconst T0 = { v: 0, read: () => 0 };\n${chain.join('\n')}\ntrack(${read});\nexport function f() { return T0.v; }`;

    expect(keptIn(source)).toBe('T800');
  });

  it('reads a member 800 deep of a chain of 800 tables of data, handed as the module loads, in no time: the table it reaches, by its parts', () => {
    const chain = Array.from(
      { length: 800 },
      (_, at) => `const T${String(at + 1)} = { a: T${String(at)} };`,
    );
    const read = `T800${'.a'.repeat(800)}`;
    const source = `function track(_value: unknown) {}\nconst T0 = { v: 0 };\n${chain.join('\n')}\ntrack(${read});\nexport function f() { return T0.v; }`;

    expect(keptIn(source)).toBe('T0');
  });

  it('reads a namespace of a namespace, layer upon layer, in no time', () => {
    const layers = 14;
    const modules: Record<string, string> = {
      'm0.ts':
        'export const e0 = { n: 0 };\nexport const e1 = { n: 1 };\nexport const e2 = { n: 2 };',
    };
    for (let at = 1; at <= layers; at += 1) {
      modules[`m${String(at)}.ts`] =
        `import * as m from './m${String(at - 1)}';\nexport const e0 = m.e0;\nexport const e1 = m.e1;\nexport const e2 = m.e2;`;
    }
    const source = `import * as top from './m${String(layers)}';\nconst T = { x: top.e0 };\nexport function f() { return T.x.n; }`;
    using rules = new ClosedRules(api, { ...modules, 'module.tsx': source });

    expect(rules.keptIn('module.tsx')).toBeUndefined();
  });

  it('answers what the declarations hold at the file alone, and once', () => {
    using rules = new ClosedRules(api, { 'module.ts': 'export let box = { n: 0 };\nbox.n = 1;' });
    const sourceFile = rules.sourceFile('module.ts');
    const { keptAt } = rules.kept;

    expect(keptAt(sourceFile)?.text).toBe('box');
    expect(keptAt(sourceFile)).toBe(keptAt(sourceFile));
    expect(sourceFile.statements.map((each) => keptAt(each))).toStrictEqual([undefined, undefined]);
  });
});
