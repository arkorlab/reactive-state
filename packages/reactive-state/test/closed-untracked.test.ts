import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { isArrowFunction, isFunctionDeclaration, type Node, type SourceFile } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BUILT_INS, PLATFORM_ALIKE } from '../src/compiler/built-ins.ts';
import { CLOSED_UNTRACKED } from '../src/compiler/closed-untracked.ts';
import { firstIn } from '../src/compiler/first-runs.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * The closed rule of what nothing tracks and of what runs in the browser alone
 * (`closed-untracked.ts`), called on parsed sources: what it answers of each node alone — a
 * global by its name, out of the lists or in them, the forms of the clock, of chance, of the
 * locale and of the time zone — the first of it among nodes, in document order, outside the
 * types, the imports, the exports of names and what it skips, and what it skips of a browser part.
 */

/** What reading the locale's method `name` is said to read. */
function locale(name: string): string {
  return `reads \`${name}\`, of the time zone or the locale where it runs`;
}

/** What a date's format's method `name`, called of no date, is said to read. */
function ofNone(name: string): string {
  return `reads \`${name}\` of no date, the present where a date's format answers it`;
}

/**
 * A namespace's size, and the time its reading may take: reading its bodies again at each read
 * took nine seconds of it.
 */
const GROWTH = {
  aliased: 4000,
  dotted: 2000,
  /** The bytes a reading of `inner` bodies may keep: their lists of each other took 95 MB of it. */
  kept: 16_000_000,
  inner: 1000,
  parts: 4000,
  aliases: 8000,
  /** Of one body, the declarations of a namespace and the aliases of its dotted child. */
  ownBody: 8000,
  bodies: 16_000,
  declarations: 4000,
  namespaces: 8000,
  timeout: 2000,
} as const;

/** What a date written as text is said to read. */
const DATE_TEXT = 'writes a date as text of the time zone where it runs';

/** What a read of what a pattern matched last is said to read. */
const MATCHED = 'RegExp capture state';

/** The globals of the lists the rule takes none of: they answer of the host. */
const HOST: ReadonlySet<string> = new Set([
  'Atomics',
  'eval',
  'FinalizationRegistry',
  'Function',
  'SharedArrayBuffer',
  'WeakRef',
  'WebAssembly',
]);

/** The globals of the lists whose forms the rule reads, each one row of its own below. */
const FORMED: ReadonlySet<string> = new Set([
  'Date',
  'Event',
  'File',
  'Intl',
  'Math',
  'RegExp',
  'URL',
]);

/** The globals of the lists the rule takes held whole: every one but the host's and the formed. */
const TAKEN = [...BUILT_INS, ...PLATFORM_ALIKE].filter(
  (name) => !FORMED.has(name) && !HOST.has(name),
);

/** Globals out of the lists, each read by its name. */
const OUT: readonly string[] = [
  'Buffer',
  'caches',
  'crypto',
  'document',
  'fetch',
  'globalThis',
  'localStorage',
  'location',
  'navigator',
  'performance',
  'requestAnimationFrame',
  'screen',
  'setTimeout',
  'window',
];

/** Of a source, each node the rule answers of, by its text, with the answer, in document order. */
const FORMS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ['export const at = Date.now();', [['Date', 'Date']]],
  ['export const at = new Date();', [['Date', 'Date']]],
  ['export const at = Date();', [['Date', 'Date']]],
  ['export const at = (parts: number[]) => new Date(...parts);', [['Date', 'Date']]],
  ['export const Made = Date;', [['Date', 'Date']]],
  ['export const at = new Date(0);', []],
  ['export const at = new Date(-1);', []],
  ["export const at = new Date('2020-01-01');", []],
  ["export const at = new Date('2020-01-01T10:00:00Z');", []],
  ["export const at = new Date('2020-01-01T10:00:00+09:00');", []],
  ["export const at = new Date('2020-01-01T10:00:00');", [['Date', 'Date.localTime']]],
  ['export const at = new Date(2020, 0, 1);', [['Date', 'Date.localTime']]],
  ['export const at = (when: number) => new Date(when);', [['Date', 'Date.localTime']]],
  ['export const at = new Date(Date.UTC(2020, 0, 1));', []],
  ["export const at = Date.parse('2020-01-01');", []],
  ['export const at = (text: string) => Date.parse(text);', [['Date', 'Date.localTime']]],
  ['export const dated = (value: unknown) => value instanceof Date;', []],
  ['export const chance = Math.random();', [['Math', 'Math.random']]],
  ['export const most = Math.max(1, 2);', []],
  ['export const { random } = Math;', [['Math', 'Math.random']]],
  ['export const now = Temporal.Now.instant();', [['Temporal', 'Temporal.Now']]],
  ["export const day = Temporal.PlainDate.from('2020-01-01');", []],
  [
    'export const made = (blob: Blob) => URL.createObjectURL(blob);',
    [['URL', 'URL.createObjectURL']],
  ],
  ["export const url = new URL('https://example.com/');", []],
  ['export const held = URL;', [['URL', 'URL']]],
  ["export const file = new File([], 'a.txt');", [['File', 'File.lastModified']]],
  ["export const file = new File([], 'a.txt', { lastModified: 0 });", []],
  ["export const file = new File([], 'a.txt', { ['lastModified']: 0 });", []],
  [
    "export const file = new File([], 'a.txt', { lastModified: 0, ['lastModified']: undefined });",
    [['File', 'File.lastModified']],
  ],
  [
    "const key = 'name';\nexport const file = new File([], 'a.txt', { lastModified: 0, [key]: 1 });",
    [['File', 'File.lastModified']],
  ],
  [
    "const key = 'name';\nexport const file = new File([], 'a.txt', { [key]: 1, lastModified: 0 });",
    [],
  ],
  ['export const filed = (value: unknown) => value instanceof File;', []],
  ["export const stamp = new Event('x').timeStamp;", [['Event', 'Event.timeStamp']]],
  ["export const kind = new Event('x').type;", []],
  ['export const mode = process.env.NODE_ENV;', []],
  ['export const given = process.argv;', [['process', 'process']]],
  [
    'export const order = (left: string, right: string) => left.localeCompare(right);',
    [['left.localeCompare', locale('localeCompare')]],
  ],
  [
    'export const shown = (count: number) => count.toLocaleString();',
    [['count.toLocaleString', locale('toLocaleString')]],
  ],
  [
    "export const shown = (day: Date) => day.toLocaleDateString('en-US');",
    [['day.toLocaleDateString', locale('toLocaleDateString')]],
  ],
  ['export const hour = (day: Date) => day.getHours();', [['day.getHours', 'Date.localTime']]],
  ['export const hour = (day: Date) => day.getUTCHours();', []],
  ["export const shown = new Intl.NumberFormat('en-US').format(1);", []],
  ["export const shown = Intl.NumberFormat('en-US', { style: 'percent' }).format(1);", []],
  ["export const rules = new Intl.PluralRules(['ja-JP', 'en-US']);", []],
  ["export const rules = new Intl.PluralRules(['zz', 'ja-JP']);", []],
  // Of a tag the language does not know, a format answers of the host's locale.
  ["export const rules = new Intl.PluralRules('zz');", [['Intl', 'Intl.PluralRules.locale']]],
  [
    "export const day = new Intl.DateTimeFormat(['zz'], { timeZone: 'UTC' });",
    [['Intl', 'Intl.DateTimeFormat.locale']],
  ],
  [
    'export const shown = new Intl.NumberFormat().format(1);',
    [['Intl', 'Intl.NumberFormat.locale']],
  ],
  ['export const rules = new Intl.PluralRules([]);', [['Intl', 'Intl.PluralRules.locale']]],
  [
    'export const shown = (tag: string) => new Intl.NumberFormat(tag).format(1);',
    [['Intl', 'Intl.NumberFormat.locale']],
  ],
  [
    "export const list = (tag: string) => new Intl.ListFormat(['en-US', tag]);",
    [['Intl', 'Intl.ListFormat.locale']],
  ],
  [
    "export const day = new Intl.DateTimeFormat('en-US');",
    [['Intl', 'Intl.DateTimeFormat.locale']],
  ],
  ["export const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' });", []],
  [
    "export const day = (options: object) => new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });",
    [],
  ],
  [
    "export const day = (options: object) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options });",
    [['Intl', 'Intl.DateTimeFormat.locale']],
  ],
  [
    "export const day = (timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone });",
    [['Intl', 'Intl.DateTimeFormat.locale']],
  ],
  [
    "export const day = new Intl.DateTimeFormat('en-US', { timeZone: undefined });",
    [['Intl', 'Intl.DateTimeFormat.locale']],
  ],
  ["export const tag = new Intl.Locale('ja-JP');", [['Intl', 'Intl.Locale.locale']]],
  [
    "export const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).formatToParts(0);",
    [],
  ],
  // A method taken off a date's format writes the present wherever it is later given no date.
  [
    "export const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).format;",
    [['Intl', 'Intl.DateTimeFormat.locale']],
  ],
  [
    "export const { format } = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' });",
    [['Intl', 'Intl.DateTimeFormat.locale']],
  ],
  ["export const { format } = new Intl.NumberFormat('en-US');", []],
  [
    "export const taken = Intl.NumberFormat.supportedLocalesOf('ja-JP');",
    [['Intl', 'Intl.NumberFormat.locale']],
  ],
  ['export const { NumberFormat } = Intl;', [['Intl', 'Intl']]],
  // A date's format given no date writes the present.
  [
    'export const now = (day: Intl.DateTimeFormat) => day.format();',
    [['day.format', ofNone('format')]],
  ],
  [
    'export const now = (day: Intl.DateTimeFormat) => day.formatToParts(undefined);',
    [['day.formatToParts', ofNone('formatToParts')]],
  ],
  [
    'export const now = (day: Intl.DateTimeFormat) => day.format(void 0);',
    [['day.format', ofNone('format')]],
  ],
  [
    'export const now = (day: Intl.DateTimeFormat, at: [number?]) => day.format(...at);',
    [['day.format', ofNone('format')]],
  ],
  ['export const then = (day: Intl.DateTimeFormat, at: number) => day.format(at);', []],
  ['export const shown = new Date(0).toString();', [['new Date(0).toString', DATE_TEXT]]],
  ['export const shown = String(new Date(0));', [['String(new Date(0))', DATE_TEXT]]],
  [`export const shown = \`\${new Date(0)}\`;`, [[`\`\${new Date(0)}\``, DATE_TEXT]]],
  ['export const shown = (count: number) => count.toString();', []],
  ["const fetch = (url: string) => url;\nexport const got = fetch('/a');", []],
  ['export const read = (options: { fetch: () => void }) => options.fetch;', []],
  ['export const held = { fetch: 1 };', []],
  ['export const held = { fetch };', [['fetch', 'fetch']]],
  ['export function given() { return [undefined, arguments]; }', []],
  // What any pattern of the isolate matched last.
  ['export const text = RegExp.$1;', [['RegExp', MATCHED]]],
  [
    "export const text = RegExp['$&'] + RegExp.lastMatch;",
    [
      ['RegExp', MATCHED],
      ['RegExp', MATCHED],
    ],
  ],
  ['export const text = (key: string) => (RegExp as any)[key];', [['RegExp', MATCHED]]],
  ['export const { $1: text } = RegExp;', [['RegExp', MATCHED]]],
  // A group of it, by the member's name, of whatever `RegExp` is reached by.
  ['export const text = (/a/.constructor as any).$1;', [['(/a/.constructor as any).$1', MATCHED]]],
  [
    "import { Pattern } from './pattern';\nexport const text = (Pattern as any).$2 + (Pattern as any)['$9'];",
    [
      ['(Pattern as any).$2', MATCHED],
      ["(Pattern as any)['$9']", MATCHED],
    ],
  ],
  ["export const text = 'a'.replace(/(a)/u, '$1') + { $: 1 }.$;", []],
  ["export const WORD = new RegExp('a', 'u');\nexport const A = RegExp('a');", []],
  ['export const is = (value: unknown) => value instanceof RegExp || typeof RegExp;', []],
  ["export const text = (RegExp as any).escape('a') + RegExp.prototype.source;", []],
  // A name another scope of the file declares is the global's where it is read outside that scope.
  [
    "export const ask = (fetch: (url: string) => void) => fetch('/a');\nexport const got = () => fetch('/b');",
    [['fetch', 'fetch']],
  ],
  [
    'export function label(location: string) { return location; }\nexport const here = () => location.href;',
    [['location', 'location']],
  ],
  [
    'export const score = (performance: number) => performance;\nexport const at = () => performance.now();',
    [['performance', 'performance']],
  ],
  [
    'export function day(Date: number) { return Date; }\nexport const at = () => Date.now();',
    [['Date', 'Date']],
  ],
  [
    'export function at() { { const performance = 1; void performance; } return performance.now(); }',
    [['performance', 'performance']],
  ],
  [
    'try { void 0; } catch (crypto) { void crypto; }\nexport const id = () => crypto.randomUUID();',
    [['crypto', 'crypto']],
  ],
  [
    'export const day = (Date: number) => Date;\nexport const shown = String(new Date(0));',
    [['String(new Date(0))', DATE_TEXT]],
  ],
  [
    'export const now = (undefined: number) => undefined;\nexport const at = (day: Intl.DateTimeFormat) => day.format(undefined);',
    [['day.format', ofNone('format')]],
  ],
  // A name an ambient declaration alone gives binds nothing that runs: a read of it is the global's.
  [
    'declare global {\n  var appState: string | undefined;\n}\nexport const read = () => global.appState;',
    [['global', 'global']],
  ],
  [
    "declare const fetch: (url: string) => void;\nexport const got = () => fetch('/b');",
    [['fetch', 'fetch']],
  ],
  [
    'declare namespace performance {\n  const now: () => number;\n}\nexport const at = () => performance.now();',
    [['performance', 'performance']],
  ],
  // So does a namespace of types alone, which is erased with them, alone or merged with an ambient one.
  [
    'namespace performance {\n  export type Sample = number;\n}\nexport const at = () => performance.now();',
    [['performance', 'performance']],
  ],
  [
    'namespace performance {\n  export type Sample = number;\n}\ndeclare namespace performance {\n  function now(): number;\n}\nexport const at = () => performance.now();',
    [['performance', 'performance']],
  ],
  // And the name a scope declares is its own there, of a parameter, a block, a function or an import.
  ['namespace Tools {\n  export const now = () => 1;\n}\nexport const at = () => Tools.now();', []],
  // Within a namespace, a `var` of its body and a member another body of it exports are its own.
  [
    "namespace Helpers {\n  export function fetch(path: string) {\n    return path;\n  }\n}\nnamespace Helpers {\n  export const got = fetch('/status');\n}",
    [],
  ],
  [
    "namespace Helpers {\n  var fetch = (path: string) => path;\n  export const got = fetch('/status');\n}",
    [],
  ],
  [
    "namespace Helpers {\n  function fetch(path: string) {\n    return path;\n  }\n}\nnamespace Helpers {\n  export const got = () => fetch('/status');\n}",
    [['fetch', 'fetch']],
  ],
  ["namespace Helpers {\n  export const got = () => fetch('/status');\n}", [['fetch', 'fetch']]],
  // An alias of a type alone, by `import … =`, binds nothing that runs: a value read past it is the
  // global's, as TypeScript resolves it.
  [
    "namespace Helpers {\n  namespace Types {\n    export interface fetch {}\n  }\n  import fetch = Types.fetch;\n  export const got = () => fetch('/status');\n}",
    [['fetch', 'fetch']],
  ],
  [
    'namespace Types {\n  export const version = 1;\n  export interface Array {}\n}\nnamespace Helpers {\n  import Date = Types.Array;\n  export const now = () => Date.now();\n}',
    [['Date', 'Date']],
  ],
  [
    "namespace Types {\n  export interface fetch {}\n}\nimport fetch = Types.fetch;\nexport const got = () => fetch('/status');",
    [['fetch', 'fetch']],
  ],
  [
    "namespace Tools {\n  export function fetch(path: string) {\n    return path;\n  }\n}\nnamespace Helpers {\n  import fetch = Tools.fetch;\n  export const got = () => fetch('/status');\n}",
    [],
  ],
  // What an alias of a value refers to runs, but the member it names is no read of a binding.
  [
    'namespace Many {\n  export namespace Source {\n    export const Value = 1;\n  }\n  import Alias = Source.Value;\n}',
    [],
  ],
  [
    "function fetch(path: string) {\n  return path;\n}\nnamespace fetch {\n  export type Options = { path: string };\n}\nexport const got = () => fetch('/b');",
    [],
  ],
  [
    "import { fetch } from './stub';\nnamespace fetch {\n  export type Options = { path: string };\n}\nexport const got = () => fetch('/status');",
    [],
  ],
  [
    "import * as fetch from './stub';\ndeclare namespace fetch {\n  type Options = { path: string };\n}\nexport const got = () => fetch.get('/status');",
    [],
  ],
  [
    "if (typeof window === 'undefined') {\n  var fetch = (path: string) => path;\n}\nnamespace fetch {\n  export type Options = { path: string };\n}\nexport const got = () => fetch('/status');",
    [['window', 'window']],
  ],
  // An ambient declaration merged with one that runs takes nothing from it: the name is that one's.
  [
    "function fetch(path: string) {\n  return path;\n}\ndeclare namespace fetch {\n  export type Options = { path: string };\n}\nexport const got = () => fetch('/b');",
    [],
  ],
  [
    'export class Clock {\n  static now() {\n    return 1;\n  }\n}\ndeclare namespace Clock {\n  export type Tick = number;\n}\nexport const at = () => Clock.now();',
    [],
  ],
  ["export const ask = (fetch: (url: string) => void) => fetch('/a');", []],
  ['export function at() { const performance = { now: () => 1 }; return performance.now(); }', []],
  ['export function at() { function crypto() { return 1; } return crypto(); }', []],
  ["import { location } from './place';\nexport const here = () => location.href;", []],
  [
    "import type { fetch } from './types';\nexport const got = () => fetch('/b');",
    [['fetch', 'fetch']],
  ],
];

/** A module of a column builder's function that runs on a write, which reads the clock. */
const COLUMN_DEFAULT =
  "import { text } from 'drizzle-orm/sqlite-core';\nexport const id = text('id').$defaultFn(() => crypto.randomUUID());";

/** Of a module, the first read of what nothing tracks, read whole but on a write (`false`). */
const FIRST: readonly (readonly [string, string, string | undefined])[] = [
  ['document order', 'export const wide = window.innerWidth;\nexport const got = fetch;', 'window'],
  [
    'types',
    'type Shown = typeof document;\nexport const shown = 1 as unknown as Shown & Window;',
    undefined,
  ],
  [
    'imports and exports',
    "import { held } from './held';\nexport { location as here };",
    undefined,
  ],
  ['a column builder’s write', COLUMN_DEFAULT, undefined],
  [
    'a method of the name of another',
    'const store = { $defaultFn: (made: () => string) => made };\nexport const id = store.$defaultFn(() => crypto.randomUUID());',
    'crypto',
  ],
  [
    'Node’s global beside an augmentation of it',
    'declare global {\n  var appState: string | undefined;\n}\nexport const read = () => global.appState;',
    'global',
  ],
  [
    'a global beside a parameter of its name',
    "export const ask = (fetch: (url: string) => void) => fetch('/a');\nexport const got = () => fetch('/b');",
    'fetch',
  ],
  // A parameter a `var` of the body declares again is the parameter, in the list of parameters too.
  [
    'a parameter a `var` declares again',
    'function make(value: number[]) { var value = [1]; value[0] += 1; return value; }\nexport const payload = make([0]);',
    undefined,
  ],
  [
    'a parameter a `var` of a block declares again, read after it',
    "function make(value: { id?: string }, flag: boolean) { if (flag) { var value = {} as { id?: string }; } value.id = 'fresh'; return value; }\nexport const payload = make({}, true);",
    undefined,
  ],
  [
    'a parameter another’s default reads, beside a `var` of its name',
    "function make(value: string, other = value) { var value = 'x'; return value + other; }\nexport const payload = make('a');",
    undefined,
  ],
  [
    'a global a default reads, beside a `var` of its name, which the default does not see',
    'export function at(got = fetch) { var fetch = 1; return [got, fetch]; }',
    'fetch',
  ],
  // A method's computed name and its decorators run in the scope around it, not its parameters'.
  [
    'a global a computed name of a class’s method reads, beside a parameter and a `var` of its name',
    'export class C { [Date.now()](Date: number) { var Date: number; return Date; } }',
    'Date',
  ],
  [
    'a global a computed name of an object’s method reads, beside a parameter and a `var` of its name',
    'export const o = { [Math.random()](Math: number) { var Math: number; return Math; } };',
    'Math.random',
  ],
  [
    'a global a computed name of a setter reads, beside a parameter and a `var` of its name',
    'export const o = { set [Math.random()](Math: number) { var Math: number; void Math; } };',
    'Math.random',
  ],
  [
    'a global a decorator of a method reads, beside a parameter and a `var` of its name',
    'function log(n: number) { return (..._a: unknown[]) => { void n; }; }\nexport class C { @log(Date.now()) m(Date: number) { var Date: number; return Date; } }',
    'Date',
  ],
  [
    'a global a decorator of a parameter reads, beside a parameter and a `var` of its name',
    'function log(n: number) { return (..._a: unknown[]) => { void n; }; }\nexport class C { m(@log(Date.now()) Date: number) { var Date: number; return Date; } }',
    'Date',
  ],
  [
    'a global a computed name of a method reads, beside a parameter and a `var` given a value',
    'export class Labels { [Date.now()](Date: number) { var Date = 0; return Date; } }',
    'Date',
  ],
  [
    'a global a computed name of a class in a default reads, beside a parameter and a `var`',
    'export function make(x = class { [Date.now()](Date: number) { var Date: number; return Date; } }) { return x; }',
    'Date',
  ],
];

/** Of a browser part, the first read the rule finds outside the code of the browser alone (`true`). */
const RENDERED: readonly (readonly [string, string, string | undefined])[] = [
  [
    'an event of a component',
    "import { Button } from './ui';\nexport function Row() { return <Button onClick={() => fetch('/a')} />; }",
    undefined,
  ],
  [
    'an event of an element',
    "export function Row() { return <button onClick={() => fetch('/a')} />; }",
    undefined,
  ],
  [
    'a ref',
    "export function Row() { return <p ref={(node) => { document.title = 'x'; }} />; }",
    undefined,
  ],
  [
    'a form’s action',
    "export function Row() { return <form action={async () => { await fetch('/a'); }} />; }",
    undefined,
  ],
  [
    'a button’s form action',
    "export function Row() { return <button formAction={() => fetch('/a')} />; }",
    undefined,
  ],
  [
    'React’s effect',
    "import { useEffect } from 'react';\nexport function Row() { useEffect(() => { document.title = 'x'; }, []); return <p />; }",
    undefined,
  ],
  [
    'React’s layout effect, of its namespace',
    "import * as React from 'react';\nexport function Row() { React.useLayoutEffect(() => { document.title = 'x'; }); return <p />; }",
    undefined,
  ],
  [
    'React’s callback',
    "import { useCallback } from 'react';\nexport function Row() { const go = useCallback(() => fetch('/a'), []); return <p onClick={go} />; }",
    undefined,
  ],
  [
    'another module’s effect',
    "import { useEffect } from './hooks';\nexport function Row() { useEffect(() => { document.title = 'x'; }, []); return <p />; }",
    'document',
  ],
  [
    'another module’s callback',
    "import { useCallback } from './hooks';\nexport function Row() { const go = useCallback(() => fetch('/a'), []); return <p onClick={go} />; }",
    'fetch',
  ],
  [
    'a state’s initializer',
    "import { useState } from 'react';\nexport function Row() { const [at] = useState(() => Date.now()); return <p>{at}</p>; }",
    'Date',
  ],
  [
    'a memo',
    "import { useMemo } from 'react';\nexport function Row() { const chance = useMemo(() => Math.random(), []); return <p>{chance}</p>; }",
    'Math.random',
  ],
  [
    'a render prop',
    "import { List } from './ui';\nexport function Row() { return <List render={() => Date.now()} />; }",
    'Date',
  ],
];

/**
 * Of a browser part, a function a name holds in the function it stands in: skipped where each read
 * of the name there stands in the browser's code alone (`true`), read where one does not.
 */
const HELD: readonly (readonly [string, string, string | undefined])[] = [
  [
    'a constant read by an event alone',
    "export function Row() { const onSave = () => fetch('/a'); return <button onClick={onSave} />; }",
    undefined,
  ],
  [
    'a declaration read by an event alone',
    "export function Row() { function onSave() { void fetch('/a'); } return <button onClick={onSave} />; }",
    undefined,
  ],
  [
    'one read by an event and by a ref',
    "export function Row() { const attach = () => { document.title = 'x'; }; return <div ref={attach} onClick={attach} />; }",
    undefined,
  ],
  [
    'one read inside a skipped function alone',
    "export function Row() { const save = () => fetch('/a'); return <button onClick={() => save()} />; }",
    undefined,
  ],
  [
    'one read inside another held one alone',
    "export function Row() { const save = () => fetch('/a'); const onSave = () => save(); return <button onClick={onSave} />; }",
    undefined,
  ],
  [
    'a Server Function of a form’s action, and what it alone calls',
    "export function Row() { const at = () => Date.now(); async function save() { 'use server'; await fetch('/a', { body: String(at()) }); } return <form action={save} />; }",
    undefined,
  ],
  [
    'one React’s effect is handed',
    "import { useEffect } from 'react';\nexport function Row() { const sync = () => { document.title = 'x'; }; useEffect(sync, []); return <p />; }",
    undefined,
  ],
  // React's `useCallback` hands back the function it is given, which is read as that function is.
  [
    'one of React’s callback, read by an event and by another’s alone',
    "import { useCallback } from 'react';\nexport function Row() { const save = useCallback(() => fetch('/a'), []); const onSave = useCallback(() => save(), [save]); return <button onClick={onSave} />; }",
    undefined,
  ],
  [
    'one of React’s callback, which an effect calls and depends on',
    "import { useCallback, useEffect } from 'react';\nexport function Row() { const load = useCallback(async () => { await fetch('/a'); }, []); useEffect(() => { void load(); }, [load]); return <p />; }",
    undefined,
  ],
  [
    'one of React’s callback, which a handle depends on',
    "import { useCallback, useImperativeHandle } from 'react';\nexport function Row({ ref }: { ref: never }) { const load = useCallback(() => fetch('/a'), []); useImperativeHandle(ref, () => ({}), [load]); return <p onClick={load} />; }",
    undefined,
  ],
  [
    'one of React’s callback, called in the body',
    "import { useCallback } from 'react';\nexport function Row() { const ago = useCallback((at: number) => Date.now() - at, []); return <time>{ago(0)}</time>; }",
    'Date',
  ],
  [
    'one of React’s callback, handed to a list’s method',
    "import { useCallback } from 'react';\nexport function Row({ list }: { list: readonly number[] }) { const show = useCallback((at: number) => <p key={at}>{Date.now() - at}</p>, []); return list.map(show); }",
    'Date',
  ],
  [
    'one of React’s callback, handed to a render prop',
    "import { useCallback } from 'react';\nimport { List } from './ui';\nexport function Row() { const show = useCallback(() => Date.now(), []); return <List render={show} />; }",
    'Date',
  ],
  [
    'one of React’s callback, returned by a hook',
    "import { useCallback } from 'react';\nexport function useStamp() { const stamp = useCallback(() => Date.now(), []); return { stamp }; }",
    'Date',
  ],
  [
    'one of React’s callback, in a list no hook compares',
    "import { useCallback } from 'react';\nexport function Row() { const stamp = useCallback(() => Date.now(), []); return [stamp].map((each) => each()); }",
    'Date',
  ],
  [
    'one of React’s callback no name holds',
    "import { useCallback } from 'react';\nexport function useStamp() { return useCallback(() => Date.now(), []); }",
    'Date',
  ],
  [
    'one called in the body too',
    'export function Row() { const stamp = () => Date.now(); const at = stamp(); return <button onClick={stamp}>{at}</button>; }',
    'Date',
  ],
  [
    'one handed to a render prop',
    "import { List } from './ui';\nexport function Row() { const show = () => Date.now(); return <List render={show} />; }",
    'Date',
  ],
  [
    'one spread into the props',
    'export function Row() { const stamp = () => Date.now(); return <button {...{ onClick: stamp }} />; }',
    'Date',
  ],
  [
    'one returned',
    'export function useStamp() { const stamp = () => Date.now(); return stamp; }',
    'Date',
  ],
  [
    'a constant of the module’s top level, read by an event alone',
    'const stamp = () => Date.now();\nexport function Row() { return <button onClick={stamp} />; }',
    undefined,
  ],
  [
    'a declaration of the top level, which events of two components call',
    "async function leave() { await fetch('/a'); }\nexport function Out() { return <button onClick={() => void leave()} />; }\nexport function Off() { return <button onClick={() => void leave()} />; }",
    undefined,
  ],
  [
    'one of the top level, which another such one alone calls',
    "const said = async () => (await fetch('/a')).text();\nfunction tell() { void said(); }\nexport function Row() { return <button onClick={tell} />; }",
    undefined,
  ],
  [
    'one of React’s callback that calls one of the top level',
    "import { useCallback } from 'react';\nfunction leave() { void fetch('/a'); }\nexport function Row() { const go = useCallback(() => leave(), []); return <button onClick={go} />; }",
    undefined,
  ],
  [
    'a Server Function of the top level, a form’s action',
    "async function save() { 'use server'; await fetch('/a'); }\nexport function Row() { return <form action={save} />; }",
    undefined,
  ],
  [
    'one of the top level, called in a body too',
    'function stamp() { return Date.now(); }\nexport function Row() { return <button onClick={stamp}>{stamp()}</button>; }',
    'Date',
  ],
  [
    'one of the top level, which a function that renders calls',
    'const stamp = () => Date.now();\nfunction shown() { return stamp(); }\nexport function Row() { return <button onClick={stamp}>{shown()}</button>; }',
    'Date',
  ],
  [
    'a component of the top level',
    'function At() { return <time>{Date.now()}</time>; }\nexport function Row() { return <At />; }',
    'Date',
  ],
  [
    'one of the top level no code reads',
    'function stamp() { return Date.now(); }\nexport function Row() { return <p />; }',
    'Date',
  ],
  [
    'one exported by a word a comment follows',
    'export/* of every page */ function stamp() { return Date.now(); }\nexport function Row() { return <button onClick={stamp} />; }',
    'Date',
  ],
  [
    'one exported by a list of names',
    'function stamp() { return Date.now(); }\nexport function Row() { return <button onClick={stamp} />; }\nexport { stamp };',
    'Date',
  ],
  [
    'one the module exports by default',
    'function stamp() { return Date.now(); }\nexport function Row() { return <button onClick={stamp} />; }\nexport default stamp;',
    'Date',
  ],
  [
    'one of the top level, whose name a function declares again',
    'const stamp = () => Date.now();\nexport function Row() { return <button onClick={stamp} />; }\nexport function read(stamp: number) { return stamp; }',
    'Date',
  ],
  [
    'one exported',
    'export function stamp() { return Date.now(); }\nexport function Row() { return <button onClick={stamp} />; }',
    'Date',
  ],
  [
    'one whose name the function declares again',
    'export function Row() { const stamp = () => Date.now(); const read = (stamp: number) => stamp; return <button onClick={stamp}>{read(1)}</button>; }',
    'Date',
  ],
  [
    'one a `let` holds',
    'export function Row() { let stamp = () => Date.now(); return <button onClick={stamp} />; }',
    'Date',
  ],
];

describe('the closed rule of what nothing tracks', () => {
  let api: API;
  /** The collector, of a flag set as the suite starts, so that a row measures what a reading keeps. */
  let collectGarbage: () => void;

  beforeAll(() => {
    api = openTypeScript();
    setFlagsFromString('--expose-gc');
    collectGarbage = runInNewContext('gc') as () => void;
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /** What `read` answers of `source`, parsed as a module of TSX. */
  function parsed<T>(source: string, read: (sourceFile: SourceFile) => T): T {
    using module = parseModule(api, 'row.tsx', source);
    return read(module.sourceFile);
  }

  /**
   * Each node of `source` the rule answers of alone, by its text, with the answer: of each node
   * that runs, as `firstIn` walks them, the types left out.
   */
  function answered(source: string): readonly (readonly [string, string])[] {
    return parsed(source, (sourceFile) => {
      const found: (readonly [string, string])[] = [];
      const collect = (node: Node): undefined => {
        const answer = CLOSED_UNTRACKED.untrackedAt(node);
        if (answer !== undefined) {
          found.push([node.getText(), answer]);
        }
      };
      firstIn([sourceFile], collect, () => false);
      return found;
    });
  }

  it.each(TAKEN)('takes %s held whole', (name) => {
    expect(answered(`export const held = ${name};`)).toStrictEqual([]);
  });

  it.each([...HOST, ...OUT])('reads %s by its name', (name) => {
    expect(answered(`export const held = ${name};`)).toStrictEqual([[name, name]]);
  });

  it.each(FORMS)('answers of %s', (source, answers) => {
    expect(answered(source)).toStrictEqual(answers);
  });

  it(
    'reads a namespace of many declarations in time that grows as it does',
    { timeout: GROWTH.timeout },
    () => {
      const lines = Array.from(
        { length: GROWTH.declarations },
        (_, index) => `  export const v${String(index)} = Math.floor(${String(index)});`,
      );

      expect(answered(`namespace Many {\n${lines.join('\n')}\n}`)).toStrictEqual([]);
    },
  );

  it(
    'reads a file of many namespaces in time that grows as it does',
    { timeout: GROWTH.timeout },
    () => {
      const namespaces = Array.from(
        { length: GROWTH.namespaces },
        (_, index) => `namespace N${String(index)} {\n  export const value = Math.floor(1);\n}`,
      );

      expect(answered(namespaces.join('\n'))).toStrictEqual([]);
    },
  );

  it(
    'reads a namespace of many bodies in time that grows as it does',
    { timeout: GROWTH.timeout },
    () => {
      const bodies = Array.from(
        { length: GROWTH.bodies },
        (_, index) =>
          `namespace Same {\n  export const v${String(index)} = Math.floor(${String(index)});\n}`,
      );

      expect(answered(bodies.join('\n'))).toStrictEqual([]);
    },
  );

  it(
    'reads a namespace of many aliases in time that grows as it does',
    { timeout: GROWTH.timeout },
    () => {
      const aliases = Array.from(
        { length: GROWTH.aliases },
        (_, index) => `  import A${String(index)} = Source.Value;`,
      );
      const source = `namespace Many {\n  export namespace Source {\n    export const Value = 1;\n  }\n${aliases.join('\n')}\n  export const at = Math.floor(1);\n}`;

      expect(answered(source)).toStrictEqual([]);
    },
  );

  it(
    'reads a namespace of many bodies, each of an alias, in time that grows as they do',
    { timeout: GROWTH.timeout },
    () => {
      const bodies = Array.from(
        { length: GROWTH.aliased },
        (_, index) =>
          `namespace Many {\n  import A${String(index)} = Source.Value;\n  export const v${String(index)} = A${String(index)};\n}`,
      );
      const source = `namespace Many {\n  export namespace Source {\n    export const Value = 1;\n  }\n}\n${bodies.join('\n')}`;

      expect(answered(source)).toStrictEqual([]);
    },
  );

  it(
    'reads dotted namespaces of one name, each of an alias, in time that grows as they do',
    { timeout: GROWTH.timeout },
    () => {
      const bodies = Array.from(
        { length: GROWTH.aliased },
        (_, index) =>
          `namespace Many.X${String(index)} {\n  import A${String(index)} = Many.Source.Value;\n  export const v${String(index)} = A${String(index)};\n}`,
      );
      const source = `namespace Many {\n  export namespace Source {\n    export const Value = 1;\n  }\n}\n${bodies.join('\n')}`;

      expect(answered(source)).toStrictEqual([]);
    },
  );

  it(
    'reads a dotted namespace of many aliases in a body in time that grows as they do',
    { timeout: GROWTH.timeout },
    () => {
      const exports = Array.from(
        { length: GROWTH.dotted },
        (_, index) => `    export const e${String(index)} = ${String(index)};`,
      );
      const aliases = Array.from(
        { length: GROWTH.dotted },
        (_, index) =>
          `    import A${String(index)} = Inner.Source.Value;\n    export const v${String(index)} = A${String(index)};`,
      );
      const source = `namespace Outer {\n  export namespace Inner {\n    export namespace Source {\n      export const Value = 1;\n    }\n${exports.join('\n')}\n  }\n  export namespace Inner.Child {\n${aliases.join('\n')}\n  }\n}`;

      expect(answered(source)).toStrictEqual([]);
    },
  );

  it(
    'keeps of dotted namespaces in many bodies what grows as they do',
    { timeout: GROWTH.timeout },
    () => {
      const bodies = Array.from(
        { length: GROWTH.inner },
        (_, index) =>
          `namespace Outer {\n  export namespace Inner.Child${String(index)} {\n    import A = Source.Value;\n    export const value = A;\n  }\n}`,
      );
      const source = `namespace Source {\n  export const Value = 1;\n}\n${bodies.join('\n')}`;
      const { found, kept } = parsed(source, (sourceFile) => {
        collectGarbage();
        const before = process.memoryUsage().heapUsed;
        const answers: string[] = [];
        const collect = (node: Node): undefined => {
          const answer = CLOSED_UNTRACKED.untrackedAt(node);
          if (answer !== undefined) {
            answers.push(answer);
          }
        };
        firstIn([sourceFile], collect, () => false);
        collectGarbage();
        return { found: answers, kept: process.memoryUsage().heapUsed - before };
      });

      expect(found).toStrictEqual([]);
      expect(kept).toBeLessThan(GROWTH.kept);
    },
  );

  it(
    'reads dotted names of three parts in many bodies in time that grows as they do',
    { timeout: GROWTH.timeout },
    () => {
      const bodies = Array.from(
        { length: GROWTH.parts },
        (_, index) =>
          `namespace Outer {\n  export namespace Inner.Mid.Child${String(index)} {\n    import A = Source.Value;\n    export const value = A;\n  }\n}`,
      );
      const source = `namespace Source {\n  export const Value = 1;\n}\n${bodies.join('\n')}`;

      expect(answered(source)).toStrictEqual([]);
    },
  );

  it(
    'reads a body of many declarations of a dotted child aliases in time that grows as it does',
    { timeout: GROWTH.timeout },
    () => {
      const inners = Array.from(
        { length: GROWTH.ownBody },
        (_, index) => `  export namespace Inner {\n    export const c${String(index)} = 1;\n  }`,
      );
      const aliases = Array.from(
        { length: GROWTH.ownBody },
        (_, index) => `    import A${String(index)} = Source.Value;`,
      );
      const source = `namespace Source {\n  export const Value = 1;\n}\nnamespace Outer {\n${inners.join('\n')}\n  export namespace Inner.Child {\n${aliases.join('\n')}\n  }\n}`;

      expect(answered(source)).toStrictEqual([]);
    },
  );

  it.each(FIRST)('finds the first read, of %s', (_name, source, answer) => {
    expect(parsed(source, (sourceFile) => CLOSED_UNTRACKED.untrackedIn([sourceFile], false))).toBe(
      answer,
    );
  });

  it('reads a column builder’s write where the browser’s code alone is skipped', () => {
    expect(
      parsed(COLUMN_DEFAULT, (sourceFile) => CLOSED_UNTRACKED.untrackedIn([sourceFile], true)),
    ).toBe('crypto');
  });

  it.each(RENDERED)('skips the browser’s code alone, of %s', (_name, source, answer) => {
    expect(parsed(source, (sourceFile) => CLOSED_UNTRACKED.untrackedIn([sourceFile], true))).toBe(
      answer,
    );
  });

  it.each(HELD)('reads a function held by a name, of %s', (_name, source, answer) => {
    expect(parsed(source, (sourceFile) => CLOSED_UNTRACKED.untrackedIn([sourceFile], true))).toBe(
      answer,
    );
  });

  it('tells the browser’s code alone of a component’s', () => {
    const source =
      "import { useState } from 'react';\nexport function Row() { const [at] = useState(() => 0); return <p onClick={() => at} />; }";
    const skipped = parsed(source, (sourceFile) => {
      const skips = CLOSED_UNTRACKED.runsOffServer;
      const functions: boolean[] = [];
      const visit = (node: Node): void => {
        if (isArrowFunction(node)) {
          functions.push(skips(node));
        }
        node.forEachChild(visit);
      };
      sourceFile.forEachChild(visit);
      return functions;
    });

    expect(skipped).toStrictEqual([false, true]);
  });

  it.each([
    {
      // What one request of it keeps, another's render reads: it is none of the browser's code here.
      skipped: [false, false, false],
      source:
        "const seen: string[] = [];\nfunction keep(name: string): void { seen.push(name); }\nasync function sign(form: FormData): Promise<void> { 'use server'; keep(String(form.get('name'))); }\nexport function Guests() { return <form action={sign}><p>{seen.join()}</p></form>; }",
      what: 'none of a Server Function, nor of what it alone calls',
    },
    {
      skipped: [false, false],
      source:
        "async function load(id: string): Promise<string> { 'use cache: remote'; return id; }\nexport function Widget() { return <button onClick={load}>load</button>; }",
      what: 'none of a cached function',
    },
    {
      skipped: [true, false, true],
      source:
        'function stamped(): number { return Date.now(); }\nexport function Widget() { return <button onClick={() => console.log(stamped())}>stamp</button>; }',
      what: 'what only a handler calls of its own',
    },
    {
      skipped: [false, false, true],
      source:
        'namespace clock { export function stamped(): number { return Date.now(); } }\nexport function Widget() { return <button onClick={() => console.log(clock.stamped())}>stamp</button>; }',
      what: 'not what a namespace exports',
    },
  ])('tells the browser’s code alone of a module of Client Components: $what', (row) => {
    const skipped = parsed(row.source, (sourceFile) => {
      const skips = CLOSED_UNTRACKED.runsOffServer;
      const functions: boolean[] = [];
      const visit = (node: Node): void => {
        if (isArrowFunction(node) || isFunctionDeclaration(node)) {
          functions.push(skips(node));
        }
        node.forEachChild(visit);
      };
      sourceFile.forEachChild(visit);
      return functions;
    });

    expect(skipped).toStrictEqual(row.skipped);
  });

  it('reads what nothing tracks of such a module outside a Server Function, and what it keeps not', () => {
    // An inline Server Function of a form's action runs as the browser calls it, never as the
    // module renders: what it reads that nothing tracks is none of the render's, and what it
    // keeps is what one request leaves for another's render.
    const skipped = parsed(
      "export function Guests() { return <form action={async () => { 'use server'; await fetch('/a'); }} />; }",
      (sourceFile) => {
        const unrendered = CLOSED_UNTRACKED.runsUnrendered;
        const served = CLOSED_UNTRACKED.runsOffServer;
        const functions: (readonly [boolean, boolean])[] = [];
        const visit = (node: Node): void => {
          if (isArrowFunction(node)) {
            functions.push([unrendered(node), served(node)]);
          }
          node.forEachChild(visit);
        };
        sourceFile.forEachChild(visit);
        return functions;
      },
    );

    expect(skipped).toStrictEqual([[true, false]]);
  });
});
