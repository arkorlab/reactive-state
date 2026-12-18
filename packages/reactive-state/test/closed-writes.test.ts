import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closedHeld } from '../src/compiler/closed-held.ts';
import { loadedReason } from '../src/compiler/loaded-reason.ts';
import type { Written } from '../src/compiler/readings.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { ClosedRules, type Sources } from './support/closed-rules.ts';

/**
 * The closed rules of what one module writes of what another holds (`closed-writes.ts`), and of
 * what a shell's module holds a value by (`closed-held.ts`), called on parsed sources: each write
 * form of an import, of an alias of one within the function, of a namespace import's member, through
 * what a module exports again, of a global by its name, by a key the code does not write — between
 * calls and as a module loads — and what writes none; each hand-out of a constant another module
 * writes whole, of a document, and of what a layout exports for Next.js, which the rule of what a
 * module keeps takes for a write (`closed-kept-declared.ts`); and of a module's own names, each
 * member write and annotation form, and what holds none. The modules, and what the rules are told of
 * Drizzle, are `ClosedRules`'.
 */

/**
 * The module that holds what the rows write: constants it writes whole, a table of functions, what a
 * call answered it, which no declaration tells, and a function.
 */
const HOLDER =
  "import { make } from 'lib';\nexport const box = { n: 0, inner: { n: 0 } };\nexport const list: number[] = [];\nconst inner = { n: 0 };\nexport { inner as store };\nexport const api = { add: (n: number) => n, items: [1] } as const;\nexport const made = make();\nexport function set(n: number) { return n; }\nexport default box;\n";

/** The modules that export the holder's again. */
const BARRELS: Readonly<Record<string, string>> = {
  'again.ts': "import { box } from './holder';\nexport { box };",
  'barrel.ts': "export { box } from './holder';",
  'default.ts': "import { box } from './holder';\nexport default box;",
  'star.ts': "export * from './holder';",
  'catalog.ts': "export * as catalog from './holder';",
  'catalogs.ts': "import * as catalog from './holder';\nexport { catalog };",
};

/** A writer of the holder, and what it writes there between calls; none where it writes none. */
const BETWEEN: readonly (readonly [string, string, string | undefined])[] = [
  // Writes in place.
  [
    'a member assigned',
    "import { box } from './holder';\nexport function f() { box.n = 1; }",
    'box',
  ],
  [
    'a compound assignment',
    "import { box } from './holder';\nexport function f() { box.n += 1; }",
    'box',
  ],
  ['`++` of a member', "import { box } from './holder';\nexport function f() { box.n++; }", 'box'],
  [
    '`delete`',
    "import { box } from './holder';\nexport function f() { delete (box as any).n; }",
    'box',
  ],
  [
    'a changing method',
    "import { list } from './holder';\nexport function f() { list.push(1); }",
    'list',
  ],
  [
    '`Object.assign`',
    "import { box } from './holder';\nexport function f() { Object.assign(box, { n: 1 }); }",
    'box',
  ],
  [
    '`Reflect.set`',
    "import { box } from './holder';\nexport function f() { Reflect.set(box, 'n', 1); }",
    'box',
  ],
  [
    'a changing method borrowed',
    "import { list } from './holder';\nexport function f() { Array.prototype.push.call(list, 1); }",
    'list',
  ],
  // Hand-outs.
  [
    'handed to a call',
    "import { box } from './holder';\nimport { lib } from 'lib';\nexport function f() { lib(box); }",
    'box',
  ],
  ['returned', "import { box } from './holder';\nexport function f() { return box; }", 'box'],
  [
    'a member returned',
    "import { box } from './holder';\nexport const f = () => box.inner;",
    'box',
  ],
  [
    'stored in another value',
    "import { box } from './holder';\nexport function f(target: { x?: unknown }) { target.x = box; }",
    'box',
  ],
  [
    'a table’s list pushed into',
    "import { api } from './holder';\nexport function f() { (api.items as any).push(1); }",
    'api',
  ],
  [
    'a namespace’s table’s list pushed into',
    "import * as ns from './holder';\nexport function f() { (ns.api.items as any).push(1); }",
    'api',
  ],
  // Aliases within the function.
  [
    'an alias',
    "import { box } from './holder';\nexport function f() { const b = box; b.n = 2; }",
    'box',
  ],
  [
    'a loop’s variable',
    "import { box } from './holder';\nexport function f() { for (const each of [box]) each.n = 1; }",
    'box',
  ],
  // A name of the module's top level that stands for it.
  [
    'a constant of the top level',
    "import { box } from './holder';\nconst alias = box;\nexport function f() { alias.n = 1; }",
    'box',
  ],
  [
    'a constant of another constant',
    "import { box } from './holder';\nconst first = box;\nconst second = first;\nexport function f() { second.n = 1; }",
    'box',
  ],
  [
    'a constant of a namespace’s member',
    "import * as ns from './holder';\nconst items = ns.list;\nexport function f() { items.push(1); }",
    'list',
  ],
  [
    'a constant of a namespace',
    "import * as ns from './holder';\nconst all = ns;\nexport function f() { all.box.n = 1; }",
    'box',
  ],
  [
    'a pattern of the top level',
    "import * as ns from './holder';\nconst { list } = ns;\nexport function f() { list.push(1); }",
    'list',
  ],
  [
    'a constant of either value',
    "import { box, list } from './holder';\nconst either: any = process.env.A ? box : list;\nexport function f() { either.n = 1; }",
    'box',
  ],
  // What the import names.
  [
    'an export renamed',
    "import { store } from './holder';\nexport function f() { store.n = 1; }",
    'store',
  ],
  ['the default', "import box from './holder';\nexport function f() { box.n = 1; }", 'default'],
  [
    'a namespace’s member',
    "import * as ns from './holder';\nexport function f() { ns.box.n = 1; }",
    'box',
  ],
  [
    'a namespace’s member by an alias',
    "import * as ns from './holder';\nexport function f() { const s = ns.list; s.push(1); }",
    'list',
  ],
  [
    'a namespace handed whole',
    "import * as ns from './holder';\nimport { lib } from 'lib';\nexport function f() { lib(ns); }",
    'box',
  ],
  [
    'a namespace by a key not written',
    "import * as ns from './holder';\nexport function f(k: string) { (ns as any)[k].n = 1; }",
    'box',
  ],
  [
    'a name no module exports',
    "import { missing } from './holder';\nexport function f() { (missing as any).n = 1; }",
    '*',
  ],
  // Through what a module exports again.
  [
    'through `export { box } from`',
    "import { box } from './barrel';\nexport function f() { box.n = 1; }",
    'box',
  ],
  [
    'through `export * from`',
    "import { list } from './star';\nexport function f() { list.push(1); }",
    'list',
  ],
  [
    'through an import exported again',
    "import { box } from './again';\nexport function f() { box.n = 1; }",
    'box',
  ],
  [
    'through an import exported as the default',
    "import box from './default';\nexport function f() { box.n = 1; }",
    'box',
  ],
  [
    'a namespace’s member exported again',
    "import { catalog } from './catalog';\nexport function f() { catalog.list.push(1); }",
    'list',
  ],
  [
    'a namespace’s member exported by a name',
    "import { catalog } from './catalogs';\nexport function f() { catalog.box.n = 1; }",
    'box',
  ],
  [
    'a namespace exported again, handed whole',
    "import { catalog } from './catalog';\nimport { lib } from 'lib';\nexport function f() { lib(catalog); }",
    'box',
  ],
  [
    'a namespace exported again, by a key',
    "import { catalog } from './catalog';\nexport function f(k: string) { (catalog as any)[k].n = 1; }",
    'box',
  ],
  // Of what no declaration tells, in place alone.
  [
    'what a call answered it',
    "import { made } from './holder';\nexport function f() { made.n = 1; }",
    'made',
  ],
  [
    'the same by a changing method',
    "import { made } from './holder';\nexport function f() { made.push(1); }",
    'made',
  ],
  [
    'a function’s member',
    "import { set } from './holder';\nexport function f() { (set as any).last = 1; }",
    'set',
  ],
  // None.
  [
    'what a call answered it, handed on',
    "import { made } from './holder';\nimport { lib } from 'lib';\nexport function f() { lib(made); return made; }",
    undefined,
  ],
  [
    'a number read off it returned',
    "import { box } from './holder';\nexport const f = () => box.n;",
    undefined,
  ],
  [
    'a write as the module loads, of what a call answered it',
    "import { made } from './holder';\nmade.n = 1;",
    undefined,
  ],
  [
    'a read',
    "import { box } from './holder';\nexport function f(): boolean { return box.n > 0; }",
    undefined,
  ],
  [
    'a reading function',
    "import { box } from './holder';\nexport function f() { return JSON.stringify(box); }",
    undefined,
  ],
  [
    'a JSX attribute',
    "import { box } from './holder';\nexport function C() { return <div title={String(box.n)} data-box={box} />; }",
    undefined,
  ],
  [
    'a copy written',
    "import { list } from './holder';\nexport function f() { const copy = [...list]; copy.push(1); }",
    undefined,
  ],
  [
    'the module’s own value',
    'export const own = { n: 0 };\nexport function f() { own.n = 1; }',
    undefined,
  ],
  ['a local', 'export function f() { const local = { n: 0 }; local.n = 1; }', undefined],
  [
    'a `let` of the top level given again',
    "import { box } from './holder';\nlet current = box;\nexport function f() { current = { n: 1 }; }",
    undefined,
  ],
  [
    'a constant of a copy',
    "import { list } from './holder';\nconst copy = [...list];\nexport function f() { copy.push(1); }",
    undefined,
  ],
  [
    'a constant of the database’s',
    "import { db } from './database';\nconst { todos } = db;\nexport function f() { (todos as any).push(1); }",
    undefined,
  ],
  [
    'a table’s function named as a changing method',
    "import { api } from './holder';\nexport function f() { return api.add(1); }",
    undefined,
  ],
  [
    'a table’s function so named, through `export * from`',
    "import { api } from './star';\nexport function f() { return api.add(1); }",
    undefined,
  ],
  [
    'a namespace’s function so named',
    "import * as ns from './holder';\nexport function f() { return ns.set(1) + ns.api.add(1); }",
    undefined,
  ],
  [
    'a namespace’s function so named, by another name',
    "import * as ns from './holder';\nconst ops = ns;\nexport function f() { return ops.set(1); }",
    undefined,
  ],
  [
    'a package’s',
    "import { config } from 'lib';\nexport function f() { config.n = 1; }",
    undefined,
  ],
  [
    'a write as the module loads, of a constant written whole',
    "import { box } from './holder';\nbox.n = 1;",
    'box',
  ],
  // What the browser runs writes none; a Server Function runs on the server.
  [
    'a button’s handler',
    "import { box } from './holder';\nexport function C() { return <button onClick={() => { box.n = 1; }} />; }",
    undefined,
  ],
  [
    'a callback of React’s a handler alone runs',
    "import { useCallback } from 'react';\nimport { box } from './holder';\nexport function C() { const mark = useCallback(() => { box.n = 1; }, []); return <button onClick={mark} />; }",
    undefined,
  ],
  [
    'a callback of React’s the component calls',
    "import { useCallback } from 'react';\nimport { box } from './holder';\nexport function C() { const mark = useCallback(() => { box.n = 1; }, []); mark(); return <p />; }",
    'box',
  ],
  [
    'a Server Function written in a form’s action',
    "import { box } from './holder';\nexport function C() { return <form action={async () => { 'use server'; box.n = 1; }} />; }",
    'box',
  ],
  [
    'a Server Function held by a name',
    "import { box } from './holder';\nexport function C() { async function save() { 'use server'; box.n = 1; } return <form action={save} />; }",
    'box',
  ],
  [
    'a function of the top level a handler alone calls',
    "import { box } from './holder';\nfunction mark() { box.n = 1; }\nexport function C() { return <button onClick={() => mark()} />; }",
    undefined,
  ],
  [
    'a function of the top level a handler and a render call',
    "import { box } from './holder';\nfunction mark() { box.n = 1; }\nexport function C() { mark(); return <button onClick={() => mark()} />; }",
    'box',
  ],
  [
    'a function of the top level a list of names exports',
    "import { box } from './holder';\nfunction mark() { box.n = 1; }\nexport function C() { return <button onClick={() => mark()} />; }\nexport { mark };",
    'box',
  ],
  [
    'a Server Function of the top level, a form’s action',
    "import { box } from './holder';\nasync function save() { 'use server'; box.n = 1; }\nexport function C() { return <form action={save} />; }",
    'box',
  ],
  [
    'a cached function of the top level a handler calls',
    "import { box } from './holder';\nasync function load() { 'use cache'; box.n = 1; }\nexport function C() { return <button onClick={() => void load()} />; }",
    'box',
  ],
  [
    'a function of the top level a Server Function alone calls',
    "import { box } from './holder';\nfunction mark() { box.n = 1; }\nexport function C() { return <form action={async () => { 'use server'; mark(); }} />; }",
    'box',
  ],
  [
    'what a Server Function alone calls',
    "import { box } from './holder';\nexport function C() { const mark = () => { box.n = 1; }; async function save() { 'use server'; mark(); } return <form action={save} />; }",
    'box',
  ],
];

/** A writer of the holder as it loads, and what it writes there; none where it writes none. */
const LOADED: readonly (readonly [string, string, string | undefined])[] = [
  ['a member assigned', "import { made } from './holder';\nmade.n = 1;", 'made'],
  ['a changing method', "import { made } from './holder';\nmade.push(1);", 'made'],
  [
    'a member of a constant of it',
    "import { made } from './holder';\nconst alias = made;\nalias.n = 1;",
    'made',
  ],
  [
    'a function called in place',
    "import { made } from './holder';\n(() => { made.n = 1; })();",
    'made',
  ],
  ['a constant written whole', "import { box } from './holder';\nbox.n = 1;", 'box'],
  [
    'a write between calls',
    "import { made } from './holder';\nexport function f() { made.n = 1; }",
    undefined,
  ],
  [
    'handed to a call',
    "import { made } from './holder';\nimport { lib } from 'lib';\nexport const other = lib(made);",
    undefined,
  ],
];

/** A second module that holds what the rows write. */
const OTHER = 'export const other = { n: 0 };';

/**
 * A writer whose node writes more than one value, the module asked of, and what that module is
 * found to hold that the writer writes there; none where it is found to hold none.
 */
const EACH: readonly (readonly [string, string, string, string | undefined])[] = [
  [
    'each target of an assignment',
    "import { box } from './holder';\nimport { other } from './other';\nexport function f() { [box.n, other.n] = [1, 2]; }",
    'other.ts',
    'other.ts#other <- w.ts',
  ],
  [
    'each argument handed',
    "import { box } from './holder';\nimport { other } from './other';\nimport { lib } from 'lib';\nexport function f() { lib(box, other); }",
    'other.ts',
    'other.ts#other <- w.ts',
  ],
  [
    'an argument after a package’s',
    "import { configure, options } from 'pkg';\nimport { box } from './holder';\nexport function f() { configure(options, box); }",
    'holder.ts',
    'holder.ts#box <- w.ts',
  ],
  [
    'the first target',
    "import { box } from './holder';\nimport { other } from './other';\nexport function f() { [box.n, other.n] = [1, 2]; }",
    'holder.ts',
    'holder.ts#box <- w.ts',
  ],
  [
    'one holder twice, its first name',
    "import { box, list } from './holder';\nexport function f() { [box.n, list[0]] = [1, 2]; }",
    'holder.ts',
    'holder.ts#box <- w.ts',
  ],
  [
    'either member of a namespace',
    "import * as ns from './pair';\nexport function f(flag: boolean) { (flag ? ns.box : ns.other).n++; }",
    'other.ts',
    'other.ts#other <- w.ts',
  ],
  [
    'the first member of a namespace',
    "import * as ns from './pair';\nexport function f(flag: boolean) { (flag ? ns.box : ns.other).n++; }",
    'holder.ts',
    'holder.ts#box <- w.ts',
  ],
  [
    'the value `Reflect.set` is given',
    "import { box } from './holder';\nexport function f() { Reflect.set(globalThis, 'OTHER', box); }",
    'holder.ts',
    'holder.ts#box <- w.ts',
  ],
  [
    'nothing of a commit’s arguments',
    "import { orm } from './db';\nimport { box } from './holder';\nexport function f() { orm.delete(box); }",
    'holder.ts',
    undefined,
  ],
];

/** A reader of a global by its name. */
const READER =
  "export function g(): boolean { return (globalThis as any).KEY === 1 && Math.max(1, 2) > 1 && console.length > 0 && process.env.MODE === 'x'; }";

/** A writer of a global between calls, and the name the reader reads it by; none of no write. */
const GLOBALS: readonly (readonly [string, string, string | undefined])[] = [
  ['a member of the global object', 'export function f() { (globalThis as any).KEY = 1; }', 'KEY'],
  ['of `window`', 'export function f() { (window as any).KEY = 1; }', 'KEY'],
  [
    'of an alias within the function',
    'export function f() { const g: any = globalThis; g.KEY = 1; }',
    'KEY',
  ],
  [
    'of a constant of the module’s',
    'const g: any = globalThis;\nexport function f() { g.KEY = 1; }',
    'KEY',
  ],
  ['by `Reflect.set`', "export function f() { Reflect.set(globalThis, 'KEY', 1); }", 'KEY'],
  [
    'by `Object.defineProperty`',
    "export function f() { Object.defineProperty(globalThis, 'KEY', { value: 1 }); }",
    'KEY',
  ],
  ['a global’s own member', 'export function f() { console.log = () => {}; }', 'console'],
  ['the environment', "export function f() { process.env.MODE = 'y'; }", 'process.env'],
  ['by a key not written', 'export function f(k: string) { (globalThis as any)[k] = 1; }', 'KEY'],
  [
    'none of the global object handed',
    "import { lib } from 'lib';\nexport function f() { lib(globalThis); }",
    undefined,
  ],
  ['into a built-in’s prototype', 'export function f() { (Array.prototype as any).x = 1; }', 'KEY'],
  [
    'none of a read',
    'export function f(): boolean { return (globalThis as any).OTHER === 1; }',
    undefined,
  ],
  ['none of another name', 'export function f() { (globalThis as any).OTHER = 1; }', undefined],
  [
    'none of another name by `Reflect.set`',
    "export function f() { Reflect.set(globalThis, 'OTHER', 1); }",
    undefined,
  ],
  [
    'none of another name defined',
    "export function f() { Object.defineProperty(globalThis, 'OTHER', { value: 1 }); }",
    undefined,
  ],
  [
    'none of another name deleted',
    "export function f() { Reflect.deleteProperty(globalThis, 'OTHER'); }",
    undefined,
  ],
  ['none as it loads', '(globalThis as any).KEY = 1;', undefined],
];

/** A reader and a writer of the environment, and the name the reader is found to read it by. */
const ENVIRONMENT: readonly (readonly [string, string, string, string | undefined])[] = [
  [
    'written through a pattern in a function',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    "export function f() { const { env } = process; env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'written through a constant of the module’s',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    "const { env } = process;\nexport function f() { env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'a global beside it read through a constant of the module’s',
    'const held: any = globalThis;\nexport function g(): boolean { return held.KEY === 1; }',
    'export function f() { (globalThis as any).KEY = 1; }',
    'KEY',
  ],
  [
    'read in parentheses',
    "export function g(): boolean { return (process).env.MODE === 'x'; }",
    "export function f() { process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'read through a cast',
    "export function g(): boolean { return (process as any).env.MODE === 'x'; }",
    "export function f() { process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'read through `!` and a type assertion',
    "export function g(): boolean { return (<any>process!).env.MODE === 'x'; }",
    "export function f() { process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'read by its name',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    "export function f() { process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'written through a cast',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    "export function f() { (process as any).env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'read off the global object',
    "export function g(): boolean { return globalThis.process.env.MODE === 'x'; }",
    "export function f() { process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'read off `window` through a cast',
    "export function g(): boolean { return (window as any).process.env.MODE === 'x'; }",
    "export function f() { process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'read off the global object, wrapped',
    "export function g(): boolean { return (globalThis.process as any).env.MODE === 'x'; }",
    "export function f() { process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'written off the global object',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    "export function f() { globalThis.process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'written off `window` through a cast',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    "export function f() { (window as any).process.env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'written off the global object, wrapped',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    "export function f() { (globalThis.process as any).env.MODE = 'y'; }",
    'process.env',
  ],
  [
    'written by `Reflect.set` off the global object',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    "export function f() { Reflect.set(globalThis.process.env, 'MODE', 'y'); }",
    'process.env',
  ],
  [
    'replaced off the global object',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    'export function f() { (globalThis.process as any).env = {}; }',
    'process.env',
  ],
  [
    'another member written off the global object, `process`',
    'export function g(): boolean { return process.exitCode === 1; }',
    'export function f() { globalThis.process.exitCode = 1; }',
    'process',
  ],
  [
    'none of another member written off the global object',
    "export function g(): boolean { return process.env.MODE === 'x'; }",
    'export function f() { globalThis.process.exitCode = 1; }',
    undefined,
  ],
  [
    'none of another member read off the global object',
    'export function g(): boolean { return globalThis.process.exitCode === 1; }',
    "export function f() { process.env.MODE = 'y'; }",
    undefined,
  ],
  [
    'none of another member read',
    'export function g(): boolean { return (process).exitCode === 1; }',
    "export function f() { process.env.MODE = 'y'; }",
    undefined,
  ],
];

/**
 * A reader of a document, and what a module it does not import is found to write of it as it loads:
 * none of a declaration that is erased (`import type`, `export type`), as the package README says a
 * module imports another; a declaration of inline types alone loads it.
 */
const DOCUMENTS: readonly (readonly [string, string, string | undefined])[] = [
  [
    'imported for its type alone',
    "import type data from './data.json';\nexport type Data = typeof data;",
    undefined,
  ],
  [
    'of inline types alone, which loads it',
    "import { type Shape } from './data.json';\nexport type S = Shape;",
    'data.json#default <- w.ts',
  ],
  ['a type re-exported', "export type { default as Data } from './data.json';", undefined],
  [
    'of inline types alone re-exported, which loads it',
    "export { type Shape } from './data.json';",
    'data.json#default <- w.ts',
  ],
  [
    'a value beside a type',
    "import data, { type Shape } from './data.json';\nexport const n: Shape = Object.keys(data).length;",
    'data.json#default <- w.ts',
  ],
  ['loaded for its effect', "import './data.json';", 'data.json#default <- w.ts'],
  [
    'a value re-exported',
    "export { default as data } from './data.json';",
    'data.json#default <- w.ts',
  ],
];

/** What no declaration tells — documents', a layout's `metadata` — and what no code writes beside them. */
const UNDECLARED: Sources = {
  'again.ts': "export { default as data } from './data.json';",
  'card.module.css': '',
  'data.json': '{}',
  'layout.tsx':
    "import { made } from 'lib';\nexport const metadata = made({ title: 'a' });\nexport const instant = { levels: ['warning'] };\nexport const revalidate = 60;",
  'logo.png': '',
  'posts.yaml': '',
};

/** Of those, the modules the rows ask of. */
const ASKED: readonly string[] = [
  '/app/data.json',
  '/app/posts.yaml',
  '/app/card.module.css',
  '/app/logo.png',
  '/app/layout.tsx',
];

/**
 * A use between calls of an object no declaration tells — a document's, what a layout exports for
 * Next.js to read — and what it is found to write of it.
 */
const HANDED_UNDECLARED: readonly (readonly [string, string, string | undefined])[] = [
  [
    'a document handed to a call',
    "import data from './data.json';\nimport { lib } from 'lib';\nexport function f() { lib(data); }",
    'data.json#default <- w.ts',
  ],
  [
    'a document’s member returned',
    "import data from './data.json';\nexport function f() { return data.title; }",
    'data.json#default <- w.ts',
  ],
  [
    'another module’s export of a document handed',
    "import { data } from './again';\nimport { lib } from 'lib';\nexport function f() { lib(data); }",
    'data.json#default <- w.ts',
  ],
  [
    'a document written in place',
    "import data from './data.json';\nexport function f() { (data as any).x = 1; }",
    'data.json#default <- w.ts',
  ],
  [
    'a document read in place',
    "import data from './data.json';\nexport function f() { return data.title.toUpperCase() + data.list.map((each) => each.label).join(); }",
    undefined,
  ],
  [
    'a document of another format handed to a call',
    "import posts from './posts.yaml';\nimport { lib } from 'lib';\nexport function f() { lib(posts); }",
    'posts.yaml#default <- w.ts',
  ],
  [
    'a document of another format read in place',
    "import posts from './posts.yaml';\nexport function f() { return posts.length + posts.map((each) => each.title).join(); }",
    undefined,
  ],
  [
    'a style sheet’s names handed to a call',
    "import styles from './card.module.css';\nimport { clsx } from 'clsx';\nexport function f() { return clsx(styles, styles.root); }",
    undefined,
  ],
  [
    'an image handed to a call',
    "import logo from './logo.png';\nimport { getImageProps } from 'next/image';\nexport function f() { return getImageProps({ alt: '', src: logo }); }",
    undefined,
  ],
  [
    'a layout’s `metadata` handed to a call',
    "import { metadata } from './layout';\nimport { lib } from 'lib';\nexport function f() { lib(metadata); }",
    'layout.tsx#metadata <- w.ts',
  ],
  [
    'a layout handed whole',
    "import * as layout from './layout';\nimport { lib } from 'lib';\nexport function f() { lib(layout); }",
    'layout.tsx#metadata <- w.ts',
  ],
  [
    'a layout’s `metadata` read in place',
    "import { metadata } from './layout';\nexport function f() { return metadata.title.toUpperCase(); }",
    undefined,
  ],
  [
    'a page’s options handed to a call',
    "import { instant } from './layout';\nimport { lib } from 'lib';\nexport function f() { lib(instant); }",
    'layout.tsx#instant <- w.ts',
  ],
  [
    'another export of a layout’s handed to a call',
    "import { revalidate } from './layout';\nimport { lib } from 'lib';\nexport function f() { lib(revalidate); }",
    undefined,
  ],
];

/**
 * A use between calls of what such an object holds, by a function it is handed to, and what it is
 * found to write of it.
 */
const ELEMENTS: readonly (readonly [string, string, string | undefined])[] = [
  [
    'to a function by its name',
    "import data from './data.json';\nfunction mark(each: { n: number }) { each.n = 1; }\nexport function f() { data.items.forEach(mark); }",
    'data.json#default <- w.ts',
  ],
  [
    'to what a call answers',
    "import data from './data.json';\nimport { priced } from './priced';\nexport function f(rate: number) { return data.items.map(priced(rate)).length; }",
    'data.json#default <- w.ts',
  ],
  [
    'to a function bound',
    "import data from './data.json';\nimport { mark } from './mark';\nexport function f(name: string) { data.items.forEach(mark.bind(null, name)); }",
    'data.json#default <- w.ts',
  ],
  [
    'of a list of its values',
    "import data from './data.json';\nimport { mark } from './mark';\nexport function f() { Object.values(data.items).forEach(mark); }",
    'data.json#default <- w.ts',
  ],
  [
    'by `Array.from`',
    "import data from './data.json';\nimport { mark } from './mark';\nexport function f() { Array.from(data.items, mark); }",
    'data.json#default <- w.ts',
  ],
  [
    'written in place by `Array.from`',
    "import data from './data.json';\nexport function f() { Array.from(data.items, (each) => (each.n = 1)); }",
    'data.json#default <- w.ts',
  ],
  [
    'written in place in parentheses by `Array.from`',
    "import data from './data.json';\nexport function f() { Array.from(data.items, ((each) => { each.n = 1; return each; })); }",
    'data.json#default <- w.ts',
  ],
  [
    'written in place under an assertion',
    "import data from './data.json';\nexport function f() { data.items.forEach(((each) => { each.n = 1; }) as (each: any) => void); }",
    'data.json#default <- w.ts',
  ],
  [
    'of a constant of it',
    "import data from './data.json';\nimport { mark } from './mark';\nconst { items } = data;\nexport function f() { items.forEach(mark); }",
    'data.json#default <- w.ts',
  ],
  [
    'of a layout’s `metadata`',
    "import { metadata } from './layout';\nimport { mark } from './mark';\nexport function f() { metadata.keywords.forEach(mark); }",
    'layout.tsx#metadata <- w.ts',
  ],
  [
    'to the language’s function that reads',
    "import data from './data.json';\nexport function f() { return data.items.filter(Boolean).map(String).join(); }",
    undefined,
  ],
  [
    'to a function written in place',
    "import data from './data.json';\nexport function f() { return data.items.toSorted((a, b) => a.n - b.n).map((each) => each.n).join(); }",
    undefined,
  ],
  [
    'to a function written in place by `Array.from`',
    "import data from './data.json';\nexport function f() { return Array.from(data.items, (each) => each.n).join(); }",
    undefined,
  ],
  [
    'of a style sheet’s names',
    "import styles from './card.module.css';\nimport { mark } from './mark';\nexport function f() { Object.values(styles).forEach(mark); }",
    undefined,
  ],
];

/** A module's source, and the name a shell's rule finds it holds a value by; none of no such name. */
const HELD: readonly (readonly [string, string, string | undefined])[] = [
  ['a function’s member', 'export function fn() {}\nfn.cache = 1;', 'fn'],
  [
    'in a function',
    'export function fn() {}\nexport function g() { (fn as any).cache = 1; }',
    'fn',
  ],
  ['by `Object.assign`', 'export function fn() {}\nObject.assign(fn, { a: 1 });', 'fn'],
  [
    'by `Object.defineProperty`',
    "export function fn() {}\nObject.defineProperty(fn, 'a', { value: 1 });",
    'fn',
  ],
  [
    'by `delete`',
    'export function fn() {}\nexport function g() { delete (fn as any).cache; }',
    'fn',
  ],
  [
    'a member’s changing method',
    'export function fn() {}\nexport function g() { (fn as any).list.push(1); }',
    'fn',
  ],
  ['a class’s', 'export class Viewer {}\n(Viewer as any).count = 1;', 'Viewer'],
  ['an enum’s', 'export enum Mode { A }\n(Mode as any).B = 1;', 'Mode'],
  ['an import’s', "import { viewer } from './v';\nviewer.last = '';", 'viewer'],
  ['a constant of a function', 'export const fn = () => 1;\n(fn as any).cache = 2;', 'fn'],
  [
    'a function expression’s own name',
    'export const load = function load() { (load as any).last = 1; };',
    'load',
  ],
  [
    'an alias within the function',
    'export function fn() {}\nexport function g() { const f: any = fn; f.cache = 1; }',
    'fn',
  ],
  [
    'an annotation called with members',
    "export const viewer: { (): string; last?: string } = () => '';",
    'viewer',
  ],
  [
    'an assertion of an alias',
    "type Labeled = { (): string; label: string };\nexport const named = (() => '') as Labeled;",
    'named',
  ],
  [
    'an intersection',
    "export const both: (() => string) & { label: string } = Object.assign(() => '', { label: '' });",
    'both',
  ],
  [
    'a type the module does not declare',
    "import type { Extra } from './t';\nexport const f: (() => void) & Extra = () => {};",
    'f',
  ],
  [
    'an assertion in parentheses',
    "type Labeled = { (): string; label: string };\nexport const named = ((() => '') as Labeled);",
    'named',
  ],
  [
    'a `satisfies` in parentheses',
    "type Labeled = { (): string; label?: string };\nexport const named = ((() => '') satisfies Labeled);",
    'named',
  ],
  ['in a block of the top level', 'export function fn() {}\n{ (fn as any).cache = 1; }', 'fn'],
  ['an enum’s member stepped', 'export enum Mode { A }\n(Mode as any).A++;', 'Mode'],
  ['a member of the client written', "import { orm } from './db';\n(orm as any).extra = 1;", 'orm'],
  [
    'a member beside a name given again',
    'let fn = () => 1;\nconst box = { n: 0 };\nexport function g() { [box.n, (fn as any).cache] = [1, 2]; }',
    'fn',
  ],
  // None.
  ['a call’s type alone', "export const f: () => string = () => '';", undefined],
  ['members alone', 'export const box: { a: number } = { a: 1 };', undefined],
  ['a constant of an object', 'const box = { a: 1 };\nbox.a = 2;', undefined],
  ['a function given again', 'let fn = () => 1;\nexport function g() { fn = () => 2; }', undefined],
  [
    'a function given again beside a member',
    'let fn = () => 1;\nconst box = { n: 0 };\nexport function g() { [fn, box.n] = [() => 2, 1]; }',
    undefined,
  ],
  [
    'a local’s member',
    'export function g() { function inner() {} (inner as any).x = 1; }',
    undefined,
  ],
  [
    'a name declared again',
    'export function fn() {}\nexport function g(fn: { x: number }) { fn.x = 1; }',
    undefined,
  ],
  ['a read', 'export function fn() {}\nexport const n = fn.length;', undefined],
  ['the database', "import { db } from './database';\n(db as any).x = 1;", undefined],
  [
    'a commit of the client',
    "import { orm } from './db';\nimport { tasks } from './schema';\nexport async function f() { await orm.delete(tasks); }",
    undefined,
  ],
  [
    'a name a block declares again',
    'export function fn() {}\n{ const fn = { n: 0 }; fn.n = 1; }',
    undefined,
  ],
  [
    'an enum a block declares again',
    'export enum Mode { A }\n{ const Mode = { A: 1 }; Mode.A = 2; }',
    undefined,
  ],
  ['an enum’s member negated', 'export enum Mode { A }\nexport const off = !Mode.A;', undefined],
  [
    'handed to a helper',
    "import { put } from './put';\nexport function viewer() {}\nput(viewer);",
    undefined,
  ],
];

/** Of `written`, its holder's name and its name there, its writer's, and the global it names. */
function said(written: Written | undefined): string | undefined {
  if (written === undefined) {
    return undefined;
  }
  const global = written.global === undefined ? '' : ` (${written.global})`;
  return `${path.basename(written.holder)}#${written.name} <- ${path.basename(written.writer)}${global}`;
}

describe('the closed rules of what one module writes of another’s', () => {
  let api: API;
  const opened: Disposable[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    for (const each of opened) {
      each[Symbol.dispose]();
    }
    api[Symbol.dispose]();
  });

  /** What the rule of writes answers of `sources`. */
  function writesOf(sources: Sources): ClosedRules['writes'] {
    const rules = new ClosedRules(api, sources);
    opened.push(rules);
    return rules.writes;
  }

  it.each(BETWEEN)('between calls, writes by %s', (_name, writer, name) => {
    const { firstIn } = writesOf({ 'holder.ts': HOLDER, ...BARRELS, 'w.tsx': writer });

    expect(said(firstIn(['/app/holder.ts']))).toBe(
      name === undefined ? undefined : `holder.ts#${name} <- w.tsx`,
    );
  });

  it.each(HANDED_UNDECLARED)('between calls, writes by %s', (_name, writer, written) => {
    const { firstIn } = writesOf({ ...UNDECLARED, 'w.ts': writer });

    expect(said(firstIn(ASKED))).toBe(written);
  });

  it.each(ELEMENTS)('hands on elements %s', (_name, writer, written) => {
    const { firstIn } = writesOf({ ...UNDECLARED, 'w.ts': writer });

    expect(said(firstIn(ASKED))).toBe(written);
  });

  it.each(LOADED)('as it loads, writes by %s', (_name, writer, name) => {
    const { firstIn, loadedIn } = writesOf({ 'holder.ts': HOLDER, 'w.ts': writer });
    const route = new Set(['/app/holder.ts']);
    const both = new Set(['/app/holder.ts', '/app/w.ts']);

    expect(said(loadedIn(route))).toBe(
      name === undefined ? undefined : `holder.ts#${name} <- w.ts`,
    );
    expect(loadedIn(both)).toBeUndefined();
    // What a constant written whole holds is told by its literal no longer: every use of it is.
    expect(name === 'made' && firstIn(['/app/holder.ts']) !== undefined).toBe(false);
  });

  it.each(GLOBALS)('of a global, writes %s', (_name, writer, name) => {
    const { firstIn } = writesOf({ 'r.ts': READER, 'w.ts': writer });

    expect(said(firstIn(['/app/r.ts']))).toBe(
      name === undefined ? undefined : `r.ts#${name} <- w.ts (${name})`,
    );
  });

  it('holds a global by the module that reads it, as it loads too', () => {
    const { firstIn, loadedIn } = writesOf({
      'r.ts': READER,
      'w.ts': '(globalThis as any).KEY = 1;',
    });
    const route = new Set(['/app/r.ts']);
    const both = new Set(['/app/r.ts', '/app/w.ts']);

    expect(said(loadedIn(route))).toBe('r.ts#KEY <- w.ts (KEY)');
    expect(loadedIn(both)).toBeUndefined();
    expect(firstIn(['/app/r.ts'])).toBeUndefined();
  });

  it('writes a document a module imports, as the module holds it', () => {
    const { firstIn, loadedIn } = writesOf({
      'data.json': '{}',
      'r.ts': "import data from './data.json';\nexport const n = Object.keys(data).length;",
      'w.ts':
        "import data from './data.json';\n(data as any).x = 1;\nexport function f() { (data as any).y = 1; }",
    });
    const route = new Set(['/app/r.ts']);

    expect(said(firstIn(['/app/data.json']))).toBe('data.json#default <- w.ts');
    expect(said(loadedIn(route))).toBe('data.json#default <- w.ts');
  });

  it.each(EACH)('records of one node %s', (_name, writer, file, written) => {
    const { firstIn } = writesOf({
      'db.ts': 'export const orm = { delete: (table: unknown) => table };',
      'holder.ts': HOLDER,
      'other.ts': OTHER,
      'pair.ts': "export { box } from './holder';\nexport { other } from './other';",
      'w.ts': writer,
    });

    expect(said(firstIn([`/app/${file}`]))).toBe(written);
  });

  it.each(ENVIRONMENT)('of the environment, %s', (_name, reader, writer, name) => {
    const { firstIn } = writesOf({ 'r.ts': reader, 'w.ts': writer });

    expect(said(firstIn(['/app/r.ts']))).toBe(
      name === undefined ? undefined : `r.ts#${name} <- w.ts (${name})`,
    );
  });

  it.each(DOCUMENTS)('of a document as it loads, %s', (_name, reader, written) => {
    const { loadedIn } = writesOf({
      'data.json': '{}',
      'r.ts': reader,
      'w.ts': "import data from './data.json';\n(data as any).x = 1;",
    });
    const route = new Set(['/app/r.ts']);

    expect(said(loadedIn(route))).toBe(written);
  });

  it('answers the first writer of each holder, a name before the whole', () => {
    const { firstIn } = writesOf({
      'holder.ts': HOLDER,
      'w1.ts':
        "import { missing } from './holder';\nexport function f() { (missing as any).n = 1; }",
      'w2.ts': "import { list } from './holder';\nexport function f() { list.push(1); }",
      'w3.ts': "import { box } from './holder';\nexport function f() { box.n = 1; }",
    });

    expect(said(firstIn(['/app/w3.ts', '/app/holder.ts']))).toBe('holder.ts#list <- w2.ts');
  });

  it('writes nothing by a commit, nor by Drizzle’s call', () => {
    const { firstIn } = writesOf({
      'db.ts': 'export const orm = { delete: (table: unknown) => table };',
      'schema.ts': 'export const todos = { id: 1 };',
      'w.ts':
        "import { eq } from 'drizzle-orm';\nimport { orm } from './db';\nimport { todos } from './schema';\nexport function f(id: number) { orm.delete(todos); return eq(todos.id, id); }",
    });

    expect(firstIn(['/app/db.ts', '/app/schema.ts'])).toBeUndefined();
  });

  it('says what a route reads of a global a module it does not import writes as it loads', () => {
    const modules = {
      kindOf: (file: string) => (file.includes('operations') ? 'operations' : 'plain') as never,
      nameOf: (file: string) => path.basename(file),
    };
    const written = { global: 'KEY', holder: '/app/r.ts', name: 'KEY' };

    expect(loadedReason({ ...written, writer: '/app/w.ts' }, modules)).toBe(
      'reads `KEY`, a global, which `w.ts`, a module this route does not import, writes as it loads: write the value where it is read, or import that module where it is read',
    );
    expect(loadedReason({ ...written, writer: '/app/w.operations.ts' }, modules)).toBe(
      'reads `KEY`, a global, which `w.operations.ts`, a module of server operations this route does not run, writes as it loads: write the value where it is read',
    );
    expect(loadedReason({ holder: '/app/h.ts', name: 'box', writer: '/app/w.ts' }, modules)).toBe(
      'reads `box` of `h.ts`, which `w.ts`, a module this route does not import, writes as it loads: write the value where `box` is declared, or import that module where it is read',
    );
  });
});

describe('the closed rule of what a shell’s module holds a value by', () => {
  let api: API;
  const opened: Disposable[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    for (const each of opened) {
      each[Symbol.dispose]();
    }
    api[Symbol.dispose]();
  });

  /** The rule over `sources`, by their names under `/app`. */
  function heldOf(sources: Sources): ReturnType<typeof closedHeld> {
    const rules = new ClosedRules(api, sources);
    opened.push(rules);
    return closedHeld(rules.reading);
  }

  it.each(HELD)('holds by %s', (_name, source, name) => {
    const held = heldOf({ 'm.ts': source });

    expect(held(['/app/m.ts'], () => [], true)).toStrictEqual(
      name === undefined ? undefined : { file: '/app/m.ts', name },
    );
  });

  it('answers the first module, and none of another judgement', () => {
    const held = heldOf({
      'a.ts': 'export const n = 1;',
      'b.ts': 'export function fn() {}\nfn.cache = 1;',
      'c.ts': 'export class Viewer {}\n(Viewer as any).count = 1;',
      'd.json': '{}',
    });
    const files = ['/app/d.json', '/app/a.ts', '/app/b.ts', '/app/c.ts'];

    expect(held(files, () => files, true)).toStrictEqual({ file: '/app/b.ts', name: 'fn' });
    expect(held(files, () => files, false)).toBeUndefined();
  });
});
