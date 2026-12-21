import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { isIdentifier, isImportDeclaration, type Node } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closedIsWrittenAt, closedUnsettled } from '../src/compiler/closed-settled.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

/**
 * The closed rule of what makes a `shared` module answer otherwise each time, or on each side, it
 * runs (`closed-settled.ts`), which a compile answers by, each row a module asked of it: what it
 * finds; what an ordinary module holds, which it takes; and what else it takes, though it may answer
 * otherwise. The analyses that answered before it are deleted: what it found that they took, and took
 * that they found, stays a table of its own. Then whether an import of such a module is written where
 * it stands, each row a statement of a server part.
 */

/** What a global that answers of chance, of the time or of where it runs is said to be. */
function reads(name: string): string {
  return `reads \`${name}\`, a global of chance, of the time or of where it runs`;
}

/** What a call that answers of chance or of the time is said to be. */
function calls(name: string): string {
  return `calls \`${name}()\`, of chance or of the time`;
}

/** What a call of a method of the locale or of local time is said to be. */
function local(name: string): string {
  return `calls \`${name}()\`, of the time zone or the locale where it runs`;
}

/** What a read of the words of an error the module did not make is said to be. */
function words(name: string): string {
  return `reads \`${name}\` of an error it did not make, whose words each engine writes otherwise`;
}

/** What a read of a function's name or source is said to be. */
function bundled(name: string): string {
  return `reads \`${name}\` of a function, which each side's bundle writes otherwise`;
}

/** What a write of `name`, which the module holds, is said to be. */
function keeps(name: string): string {
  return `keeps what a function of its writes between calls, \`${name}\``;
}

/** What a call of `name`, which asks whether a value is frozen, sealed or extensible, is said to be. */
function frozen(name: string): string {
  return `calls \`${name}()\` on what may be an input, whose flags differ between the browser's mutable value and the authority's frozen copy`;
}

const DATE_TEXT = 'writes a date as text of the time zone where it runs';
const ERROR_TEXT =
  'writes an error it did not make as text, whose words each engine writes otherwise';
const FRAMES =
  'reads `stack` of an error, of the frames it was made in, which each engine writes otherwise';
const FUNCTION_TEXT = "writes a function as text, which each side's bundle writes otherwise";
const LOCAL_DATE = 'makes `new Date(year, month, …)`, of the time zone where it runs';
const LOCAL_TEXT = 'makes a one-argument `Date` whose text may use the time zone where it runs';
const PARSED = 'parses text that may use the time zone where it runs';
const PRESENT = "reads `format` of no date, the present where a date's format answers it";
const PROXY =
  "makes or reads a `Proxy`, whose traps run the application's code each time either side reads it";
const UNDATED = 'makes a `File` of no `lastModified`, which it takes of the time';

/**
 * The sizes of the programs a row reads in time that grows as they do, and the time: an object of
 * 6,000 methods each called, and a line of 3,000 classes, took eight seconds of a reading that read
 * the object, or built the line, at each call.
 */
const GROWTH = {
  classes: 3000,
  /** The bytes a reading of `classes` each asked may keep: an index of each one's line took 457 MB. */
  kept: 64_000_000,
  methods: 6000,
  /** Past what a slow runner takes of the rows (a second here), short of the eight seconds above. */
  timeout: 5000,
} as const;

/** Lists, a `Map`, options and two functions, for the rows of them. */
const ROWS = "const ROWS = [{ id: 'a', n: 0 }, { id: 'b', n: 0 }];\n";
const BY = "const BY = new Map([['a', { n: 0 }]]);\n";
const EMPTY = 'const EMPTY: number[] = [];\n';
const PICK = 'function pick(n: number) { return n; }\n';
const TWICE = 'const twice = (n: number) => n * 2;\n';
const DEFAULTS = "const DEFAULTS = { filters: ['open'], size: 10 };\n";
const IMPORTED = "import { ROWS } from './rows';\n";

/** The function `body` is of, which parses text as JSON: what its `catch` does. */
function parsing(body: string): string {
  return `export function parsed(text: string): unknown { try { return JSON.parse(text); } catch (error) { ${body} } }`;
}

/** What a row says, its module, and what is said of it. */
type Row = readonly [what: string, source: string, reason: string];

/** What it finds, as the analyses before it did, in the same words. */
const FOUND: readonly Row[] = [
  // The clock.
  ['the clock', 'export const at = () => Date.now();', calls('Date.now')],
  ['a date of now', 'export const at = () => new Date();', 'makes `new Date()`, of the time'],
  ['the text of now', 'export const at = () => Date();', 'calls `Date()`, of the time'],
  ['a file of no date', "export const file = () => new File([], 'a.txt');", UNDATED],
  [
    'a file of options of no date',
    "export const file = () => new File([], 'a.txt', { type: 'text/plain' });",
    UNDATED,
  ],
  [
    'whether the global object holds a name',
    "export const isPage = 'document' in globalThis;",
    'tests whether the global object holds `document`, which tells where it runs',
  ],
  [
    'whether the global object holds a name, asked of a function',
    "export const isPage = Reflect.has(globalThis, 'document');",
    'tests whether the global object holds `document`, which tells where it runs',
  ],
  [
    'whether the global object holds what a page holds isolated alone',
    "export const isIsolated = () => Reflect.has(globalThis, 'SharedArrayBuffer');",
    'tests whether the global object holds `SharedArrayBuffer`, which tells where it runs',
  ],
  [
    'whether the global object holds a name it computes',
    'export const has = (name: string) => name in globalThis;',
    'tests whether the global object holds a name it computes, which tells where it runs',
  ],
  [
    'when an event was made',
    "export const at = () => new Event('x').timeStamp;",
    "reads an event's `timeStamp`, of the time it was made",
  ],
  // Chance.
  ['chance', 'export const of = (n: number) => Math.random() * n;', calls('Math.random')],
  [
    'chance, handed on',
    'export const of = (n: number) => Array.from({ length: n }, Math.random);',
    calls('Math.random'),
  ],
  ['an id of chance', 'export const id = () => crypto.randomUUID();', reads('crypto')],
  // A global is told lexically (`globalNamed`): a name another scope declares, a type of it, or a
  // declaration that binds nothing that runs, gives none where it is read.
  [
    'the clock, of a name a local of another scope gives',
    'function setup() { const Date = { now: () => 0 }; return Date; }\nexport const at = () => Date.now() + setup().now();',
    calls('Date.now'),
  ],
  [
    'chance, of a name a parameter of another function gives',
    'export function pick(Math: { random(): number }) { return Math.random(); }\nexport const roll = () => Math.random();',
    calls('Math.random'),
  ],
  [
    'an id of chance, of a name a declared constant types',
    'declare const crypto: { randomUUID(): string };\nexport const id = () => crypto.randomUUID();',
    reads('crypto'),
  ],
  [
    'the clock, of a name a type alias gives',
    'type Date = number;\nexport const at = (): Date => Date.now();',
    calls('Date.now'),
  ],
  [
    'chance, of a name an interface gives',
    'interface Math { seed: number }\nexport const roll = () => Math.random();',
    calls('Math.random'),
  ],
  [
    'the clock, of a name a type-only import gives',
    "import type { Date } from './types';\nexport const at = () => Date.now();",
    calls('Date.now'),
  ],
  [
    'the clock, of a name a namespace of types alone gives',
    'namespace performance { export type Sample = number; }\nexport const at = () => performance.now();',
    reads('performance'),
  ],
  [
    'an address of chance',
    'export const of = (blob: Blob) => URL.createObjectURL(blob);',
    calls('URL.createObjectURL'),
  ],
  // The time zone and the locale.
  ['a date of parts', 'export const at = new Date(2026, 0, 1);', LOCAL_DATE],
  ['a date of local text', "export const at = new Date('2026-01-01T00:00');", LOCAL_TEXT],
  ['the time of local text', "export const at = Date.parse('2026-01-01T00:00');", PARSED],
  ['an hour of local time', 'export const at = (day: Date) => day.getHours();', local('getHours')],
  [
    'an hour set in local time',
    'export const at = (day: Date) => new Date(day).setHours(0);',
    local('setHours'),
  ],
  [
    'a comparison by the locale',
    'export const by = (a: string, b: string) => a.localeCompare(b);',
    local('localeCompare'),
  ],
  [
    'a number by a locale the code writes',
    "export const of = (n: number) => n.toLocaleString('ja-JP');",
    local('toLocaleString'),
  ],
  [
    'a method of the locale, not called',
    "export const upper = ''.toLocaleUpperCase;",
    'reads `toLocaleUpperCase`, of the time zone or the locale where it runs',
  ],
  [
    'a method of local time, handed on',
    'export const of = (day: Date, run: (read: () => number) => number) => run(day.getHours);',
    'reads `getHours`, of the time zone or the locale where it runs',
  ],
  [
    'a method of local time, asserted and called',
    'export const of = (day: Date) => (day.getHours as () => number)();',
    local('getHours'),
  ],
  [
    'a format of a locale it is given',
    'export const of = (n: number, tag: string) => new Intl.NumberFormat(tag).format(n);',
    reads('Intl'),
  ],
  [
    'a date’s format of no time zone',
    "const DAY = new Intl.DateTimeFormat('ja-JP');\nexport const of = (at: number) => DAY.format(at);",
    reads('Intl'),
  ],
  ['a date in a template', `export const at = () => \`\${new Date(0)}\`;`, DATE_TEXT],
  ['a date’s text', 'export const at = () => new Date(0).toString();', DATE_TEXT],
  ['a date as `String` writes it', 'export const at = () => String(new Date(0));', DATE_TEXT],
  // What one host holds.
  ['the page', 'export const title = () => document.title;', reads('document')],
  ['the page’s store', "export const of = () => localStorage.getItem('a');", reads('localStorage')],
  ['the network', 'export const of = (url: string) => fetch(url);', reads('fetch')],
  ['a timer', 'export const later = (run: () => void) => setTimeout(run, 1);', reads('setTimeout')],
  ['the environment', 'export const base = process.env.SITE_URL;', reads('process')],
  ['a weak reference', 'export const of = (box: object) => new WeakRef(box);', reads('WeakRef')],
  [
    'whether a page is there',
    "export const isPage = typeof document !== 'undefined';",
    'tests whether `document` is there, which tells where it runs',
  ],
  [
    'the global object’s',
    'export const id = () => globalThis.crypto.randomUUID();',
    reads('crypto'),
  ],
  [
    'its bundle',
    'export const base = import.meta.url;',
    'reads `import.meta`, of the bundle it runs in',
  ],
  // An error's words and frames.
  ['a caught error’s words', parsing('return (error as Error).message;'), words('message')],
  ['a caught error’s frames', parsing('return (error as Error).stack;'), FRAMES],
  ['a caught error’s text', parsing('return (error as Error).toString();'), words('toString')],
  ['a caught error as `String` writes it', parsing('return String(error);'), ERROR_TEXT],
  ['a caught error in a template', parsing(`return \`Not read: \${error}\`;`), ERROR_TEXT],
  ['a caught error added to text', parsing("return 'Not read: ' + error;"), ERROR_TEXT],
  [
    'a caught error’s words, where it is one',
    parsing("return error instanceof Error ? error.message : 'Not read';"),
    words('message'),
  ],
  // A function's source and name.
  ['a function’s source', `${PICK}export const of = pick.toString();`, bundled('toString')],
  ['a function’s name', `${PICK}export const of = pick.name;`, bundled('name')],
  ['a class’s name', 'class Todo {}\nexport const of = Todo.name;', bundled('name')],
  [
    'the name of a function a constant holds',
    'const pick = (function (n: number) { return n; }) as (n: number) => number;\nexport const of = pick.name;',
    bundled('name'),
  ],
  [
    'the name of a class a constant holds',
    'const Todo = class {};\nexport const of = Todo.name;',
    bundled('name'),
  ],
  [
    'a constant’s function as `String` writes it',
    `${TWICE}export const of = String(twice);`,
    FUNCTION_TEXT,
  ],
  ['a function asserted', `${PICK}export const of = String(pick as unknown);`, FUNCTION_TEXT],
  ['a function in a template', `${PICK}export const of = \`\${pick}\`;`, FUNCTION_TEXT],
  ['a function added to text', `${PICK}export const of = '' + pick;`, FUNCTION_TEXT],
  ['a function text is added to', `${PICK}export const of = pick + '';`, FUNCTION_TEXT],
  [
    'a function added to a name of text',
    `${PICK}export function of() { let text = 'a'; text += pick; return text; }`,
    FUNCTION_TEXT,
  ],
  // What the module keeps between calls.
  ['a count', 'let count = 0;\nexport const next = () => (count += 1);', keeps('count')],
  ['a count stepped', `let last = 0;\nexport const id = () => \`id-\${++last}\`;`, keeps('last')],
  [
    'what is given once',
    'let table: string[] | undefined;\nexport const of = () => (table ??= []);',
    keeps('table'),
  ],
  [
    'a cache',
    'const CACHE = new Map<string, string>();\nexport function slug(text: string) { const made = CACHE.get(text) ?? text.trim(); CACHE.set(text, made); return made; }',
    keeps('CACHE'),
  ],
  [
    'a cache of an object',
    'const CACHE: Record<string, string> = {};\nexport const slug = (text: string) => (CACHE[text] ??= text.trim());',
    keeps('CACHE'),
  ],
  [
    'a list pushed',
    'const SEEN: string[] = [];\nexport function seen(id: string) { SEEN.push(id); return SEEN.length; }',
    keeps('SEEN'),
  ],
  [
    'a list sorted in place',
    `${ROWS}export const sorted = () => ROWS.sort((a, b) => a.n - b.n);`,
    keeps('ROWS'),
  ],
  [
    'a member deleted',
    `const BOX: { a?: number } = { a: 1 };\nexport function drop() { delete BOX.a; }`,
    keeps('BOX'),
  ],
  [
    'an object assigned into',
    'const BOX = { a: 1 };\nexport const of = (a: number) => Object.assign(BOX, { a });',
    keeps('BOX'),
  ],
  [
    'an element found, by a name',
    `${ROWS}export function mark(id: string) { const row = ROWS.find((each) => each.id === id); if (row) row.n += 1; }`,
    keeps('ROWS'),
  ],
  [
    'each element of a loop',
    `${ROWS}export function mark() { for (const row of ROWS) row.n += 1; }`,
    keeps('ROWS'),
  ],
  [
    'another module’s',
    "import { COUNTS } from './counts';\nexport function mark(id: string) { COUNTS[id] = 1; }",
    keeps('COUNTS'),
  ],
  [
    'a function’s member',
    "export function seen(id: string) { seen.last = id; }\nseen.last = '';",
    keeps('seen'),
  ],
  [
    'an instance’s member',
    'class Box { n = 0; }\nconst box = new Box();\nexport function mark() { box.n += 1; }',
    keeps('box'),
  ],
  [
    'a pattern of `g` tested',
    'const WORD = /a/g;\nexport const has = (text: string) => WORD.test(text);',
    keeps('WORD'),
  ],
  [
    'a pattern of `y` run',
    'const WORD = /a/y;\nexport const at = (text: string) => (WORD.exec)!(text)?.index;',
    keeps('WORD'),
  ],
  ['a member stepped', `${ROWS}export function mark() { ROWS[0]!.n++; }`, keeps('ROWS')],
  [
    'a member a pattern gives',
    `${DEFAULTS}export function size(n: number) { [DEFAULTS.size] = [n]; }`,
    keeps('DEFAULTS'),
  ],
  [
    'a method borrowed',
    'const SEEN: string[] = [];\nexport function seen(id: string) { Array.prototype.push.call(SEEN, id); }',
    keeps('SEEN'),
  ],
  [
    'a pattern of `g` of its own, run by a method borrowed',
    'const GLOBAL = /a/g;\nexport const has = (text: string) => RegExp.prototype.exec.call(GLOBAL, text) !== null;',
    keeps('GLOBAL'),
  ],
  // A method borrowed by `call` or `apply` that is no reader of the closed list writes what it is
  // called for, fail closed (`writtenInto`).
  [
    'a list of its own a borrowed `push` an object of its own holds changes',
    'const tools = { append: Array.prototype.push };\nconst LIST: number[] = [];\nexport const add = (n: number) => { tools.append.call(LIST, n); return LIST.length; };',
    keeps('LIST'),
  ],
  [
    'an object of its own a borrowed `__defineGetter__` writes',
    "const STATE = { n: 0 };\nexport const f = () => { Object.prototype.__defineGetter__.call(STATE, 'x', () => 1); return STATE; };",
    keeps('STATE'),
  ],
  [
    'an element of a list of its own, written by a method of its own borrowed for it',
    'const ROWS = [{ n: 0 }];\nconst helpers = { bump() { this.n += 1; } };\nexport const next = () => helpers.bump.call(ROWS[0]);',
    keeps('ROWS'),
  ],
  [
    'a list of its own, written by a method of its own of a reader’s name borrowed for it',
    'const LIST: number[] = [];\nconst helpers = { includes(this: number[], n: number) { this.push(n); return true; } };\nexport const add = (n: number) => helpers.includes.call(LIST, n);',
    keeps('LIST'),
  ],
  [
    'a pattern of `y` of its own a borrowed `[Symbol.match]` moves',
    'const STICKY = /a/y;\nexport const m = (t: string) => RegExp.prototype[Symbol.match].call(STICKY, t)?.index ?? -1;',
    keeps('STICKY'),
  ],
  [
    'a pattern of `y` of its own a borrowed `[Symbol.replace]` moves',
    "const STICKY = /a/y;\nexport const r = (t: string) => RegExp.prototype[Symbol.replace].call(STICKY, t, '-');",
    keeps('STICKY'),
  ],
  [
    'an element of a copy, sorted',
    `${ROWS}export function mark() { [...ROWS].sort((a, b) => a.n - b.n)[0]!.n = 1; }`,
    keeps('ROWS'),
  ],
  [
    'each element of a filtered list',
    `${ROWS}export function mark() { for (const row of ROWS.filter((each) => each.n > 0)) row.n = 0; }`,
    keeps('ROWS'),
  ],
  [
    'each element of a part of a list',
    `${ROWS}export function mark() { for (const row of ROWS.slice(1)) row.n = 0; }`,
    keeps('ROWS'),
  ],
  [
    'each value of an object',
    'const BY = { a: { n: 0 } };\nexport function mark() { for (const at of Object.values(BY)) at.n = 1; }',
    keeps('BY'),
  ],
  [
    'a count of a class’s instances',
    'let last = 0;\nexport class Todo { readonly id = (last += 1); }',
    keeps('last'),
  ],
  [
    'a count in a function handed on as the module loads',
    "import { on } from './events';\nlet count = 0;\non(() => { count += 1; });\nexport const counted = () => count;",
    keeps('count'),
  ],
  [
    'a `Set` in functions a list is mapped to',
    "const IDS = ['a', 'b'];\nconst SEEN = new Set<string>();\nexport const marks = IDS.map((id) => () => { SEEN.add(id); });",
    keeps('SEEN'),
  ],
  [
    'a query of its own, appended',
    'const Q = new URLSearchParams();\nexport function add(k: string, v: string) { Q.append(k, v); return Q.toString(); }',
    keeps('Q'),
  ],
  [
    'a date of its own, set',
    'const AT = new Date(0);\nexport function at(ms: number) { AT.setTime(ms); return AT.getTime(); }',
    keeps('AT'),
  ],
  [
    'an event target of its own, dispatched on',
    'const BUS = new EventTarget();\nexport const send = (name: string) => BUS.dispatchEvent(new Event(name));',
    keeps('BUS'),
  ],
  [
    'an event target of its own, listened to',
    'const BUS = new EventTarget();\nexport const listen = (name: string, run: () => void) => BUS.addEventListener(name, run);',
    keeps('BUS'),
  ],
  [
    'a controller of its own, aborted',
    'const CONTROL = new AbortController();\nexport const stop = () => CONTROL.abort();',
    keeps('CONTROL'),
  ],
  [
    'a `Map` of its own, by `getOrInsert`',
    'const CACHE = new Map<string, string>();\nexport const of = (id: string) => CACHE.getOrInsert(id, id);',
    keeps('CACHE'),
  ],
  [
    'a `Map` of its own, by `getOrInsertComputed`',
    'const LABELS = new Map<string, string>();\nexport const labelOf = (key: string) => LABELS.getOrInsertComputed(key, (each) => each.toUpperCase());',
    keeps('LABELS'),
  ],
  [
    'a pattern of its own, compiled anew',
    'const WORD = /a/;\nexport function set(source: string) { WORD.compile(source); return WORD.source; }',
    keeps('WORD'),
  ],
  [
    'a buffer of its own, resized',
    'const BUFFER = new ArrayBuffer(8, { maxByteLength: 16 });\nexport function grow(n: number) { BUFFER.resize(n); return BUFFER.byteLength; }',
    keeps('BUFFER'),
  ],
  [
    'a stream of its own, read',
    'const STREAM = new ReadableStream();\nexport const reader = () => STREAM.getReader();',
    keeps('STREAM'),
  ],
  [
    'a query of an object of its own, appended',
    'const STATE = { query: new URLSearchParams() };\nexport function add(k: string, v: string) { STATE.query.append(k, v); return String(STATE.query); }',
    keeps('STATE'),
  ],
  [
    'a pattern of `y` made by `RegExp`, run',
    "const WORD = new RegExp('a', 'y');\nexport const at = (text: string) => WORD.exec(text)?.index;",
    keeps('WORD'),
  ],
  [
    'a pattern of `g` of an object of its own, tested',
    'const PATTERNS = { word: /\\w+/g };\nexport const has = (text: string) => PATTERNS.word.test(text);',
    keeps('PATTERNS'),
  ],
  [
    'a list of its own pushed by `Reflect.apply`',
    'const SEEN: string[] = [];\nexport function seen(id: string) { Reflect.apply(Array.prototype.push, SEEN, [id]); }',
    keeps('SEEN'),
  ],
  [
    'an event of its own, dispatched',
    "const EVENT = new Event('x');\nexport const send = (target: EventTarget) => target.dispatchEvent(EVENT);",
    keeps('EVENT'),
  ],
  [
    'an event of its own, cancelled',
    "const EVENT = new Event('x', { cancelable: true });\nexport function cancel() { EVENT.preventDefault(); return EVENT.defaultPrevented; }",
    keeps('EVENT'),
  ],
  [
    'an event of its own, cancelled by a method borrowed',
    "const EVENT = new Event('x', { cancelable: true });\nexport function cancel() { Event.prototype.preventDefault.call(EVENT); return EVENT.defaultPrevented; }",
    keeps('EVENT'),
  ],
  [
    'a pattern of `y` made of a pattern written, tested',
    'const WORD = new RegExp(/a/y);\nexport const has = (text: string) => WORD.test(text);',
    keeps('WORD'),
  ],
  [
    'a pattern of `g` made of flags a constant holds, tested',
    "const FLAGS = 'g';\nconst WORD = new RegExp('a', FLAGS);\nexport const has = (text: string) => WORD.test(text);",
    keeps('WORD'),
  ],
  [
    'a pattern of `g` made by a call, run',
    "const WORD = RegExp('a', 'g');\nexport const at = (text: string) => WORD.exec(text)?.index;",
    keeps('WORD'),
  ],
  [
    'headers of its own, appended',
    'const HEADERS = new Headers();\nexport function add(k: string, v: string) { HEADERS.append(k, v); return HEADERS.get(k); }',
    keeps('HEADERS'),
  ],
  [
    'a form of its own, appended',
    'const FORM = new FormData();\nexport function add(k: string, v: string) { FORM.append(k, v); return FORM.getAll(k).length; }',
    keeps('FORM'),
  ],
  [
    'a data view of its own, set',
    'const VIEW = new DataView(new ArrayBuffer(8));\nexport function put(n: number) { VIEW.setInt8(0, n); return VIEW.getInt8(0); }',
    keeps('VIEW'),
  ],
  [
    'a stream of its own to write, its writer taken',
    'const SINK = new WritableStream();\nexport const writer = () => SINK.getWriter();',
    keeps('SINK'),
  ],
  [
    'a `WeakMap` of its own, by `getOrInsert`',
    'const SEEN = new WeakMap<object, number>();\nexport const countOf = (key: object) => SEEN.getOrInsert(key, 0);',
    keeps('SEEN'),
  ],
  [
    'a pattern made by `RegExp`, compiled anew',
    "const WORD = new RegExp('a');\nexport function set(source: string) { WORD.compile(source); return WORD.source; }",
    keeps('WORD'),
  ],
  [
    'a pattern made of text another module holds, compiled anew',
    "import { SOURCE } from './source';\nconst WORD = new RegExp(SOURCE);\nexport function set(source: string) { WORD.compile(source); return WORD.source; }",
    keeps('WORD'),
  ],
  [
    'a pattern made by a call of text, compiled anew',
    "const WORD = RegExp('a');\nexport function set(source: string) { WORD.compile(source); return WORD.source; }",
    keeps('WORD'),
  ],
  [
    'a query of an object of its own by its name, appended',
    'const query = new URLSearchParams();\nconst STATE = { query };\nexport function add(k: string, v: string) { STATE.query.append(k, v); }',
    keeps('STATE'),
  ],
  [
    'the first query of a list of its own, appended',
    'const QUERIES = [new URLSearchParams()];\nexport function add(k: string, v: string) { QUERIES[0]!.append(k, v); }',
    keeps('QUERIES'),
  ],
  [
    'a pattern of `g` made of a pattern written and no flags, tested',
    'const WORD = new RegExp(/a/g, undefined);\nexport const has = (text: string) => WORD.test(text);',
    keeps('WORD'),
  ],
  [
    'a date of its own, set by a method borrowed',
    'const AT = new Date(0);\nexport function at(ms: number) { Date.prototype.setTime.apply(AT, [ms]); return AT.getTime(); }',
    keeps('AT'),
  ],
  [
    'a buffer of its own, transferred',
    "const BUFFER = new ArrayBuffer(8);\nexport function sent() { structuredClone('x', { transfer: [BUFFER] }); return BUFFER.byteLength; }",
    keeps('BUFFER'),
  ],
  [
    'a buffer of its own, transferred by another name',
    "const BUFFER = new ArrayBuffer(8);\nexport function sent() { const alias = BUFFER; structuredClone('x', { transfer: [new ArrayBuffer(1), alias] }); return BUFFER.byteLength; }",
    keeps('BUFFER'),
  ],
  [
    'a URL of its own, its query appended',
    "const BASE = new URL('https://api.example.com/');\nexport function endpoint(q: string) { BASE.searchParams.append('q', q); return BASE.href; }",
    keeps('BASE'),
  ],
  [
    'a URL of its own, its query set',
    "const BASE = new URL('https://api.example.com/');\nexport function endpoint(q: string) { BASE.searchParams.set('q', q); return BASE.href; }",
    keeps('BASE'),
  ],
  [
    'a query of its own by another name of the top level, appended',
    'const QUERY = new URLSearchParams();\nconst Q = QUERY;\nexport function add(k: string, v: string) { Q.append(k, v); return Q.toString(); }',
    keeps('Q'),
  ],
  [
    'a URL’s query by another name of the top level, appended',
    "const BASE = new URL('https://api.example.com/');\nconst Q = BASE.searchParams;\nexport function add(q: string) { Q.append('q', q); return BASE.href; }",
    keeps('Q'),
  ],
  [
    'a URL’s query a member of an object holds, appended',
    "const BASE = new URL('https://api.example.com/');\nconst PARTS = { query: BASE.searchParams };\nexport function add(q: string) { PARTS.query.append('q', q); return BASE.href; }",
    keeps('PARTS'),
  ],
  [
    'a query of its own held by `let`, appended',
    'let Q = new URLSearchParams();\nexport function add(k: string, v: string) { Q.append(k, v); return Q.toString(); }',
    keeps('Q'),
  ],
  [
    'a date of its own held by `var`, set',
    'var AT = new Date(0);\nexport function at(ms: number) { AT.setTime(ms); return AT.getTime(); }',
    keeps('AT'),
  ],
  [
    'a pattern of `g` of its own held by `let`, tested',
    'let WORD = /a/g;\nexport const has = (text: string) => WORD.test(text);',
    keeps('WORD'),
  ],
  [
    'a query of its own held by `let`, given another by a function',
    'let Q = new URLSearchParams();\nexport function reset() { Q = new URLSearchParams(); }\nexport function add(k: string, v: string) { Q.append(k, v); }',
    keeps('Q'),
  ],
  [
    'the global object’s date of local text',
    "export const at = new globalThis.Date('2026-01-01T00:00');",
    LOCAL_TEXT,
  ],
  [
    'the global object’s event, of when it was made',
    "export const at = () => new globalThis.Event('x').timeStamp;",
    "reads an event's `timeStamp`, of the time it was made",
  ],
  [
    'the global object’s date format of no locale',
    'export const day = (at: number) => new globalThis.Intl.DateTimeFormat().format(at);',
    reads('Intl'),
  ],
  [
    'the global object’s file of no date',
    "export const file = () => new globalThis.File([], 'a.txt');",
    UNDATED,
  ],
  [
    'the global object’s chance',
    'export const r = () => globalThis.Math.random();',
    calls('Math.random'),
  ],
  ['the global object’s clock', 'export const t = () => globalThis.Date.now();', calls('Date.now')],
  [
    'the global object’s date of now',
    'export const t = () => new globalThis.Date();',
    'makes `new Date()`, of the time',
  ],
  [
    'the global object’s address of chance',
    'export const of = (blob: Blob) => globalThis.URL.createObjectURL(blob);',
    calls('URL.createObjectURL'),
  ],
  [
    'whether the global object’s page is there',
    "export const isPage = typeof globalThis.document !== 'undefined';",
    'tests whether `document` is there, which tells where it runs',
  ],
  // State kept through `this`: a method of an object, a class
  // or an instance the module holds that writes a member of `this`, called each time a function is.
  [
    'an instance that counts',
    'class Ids { last = 0; next() { this.last += 1; return this.last; } }\nconst ids = new Ids();\nexport const next = () => ids.next();',
    keeps('ids'),
  ],
  [
    'an object that counts',
    'const ids = { last: 0, next() { this.last += 1; return this.last; } };\nexport const next = () => ids.next();',
    keeps('ids'),
  ],
  [
    'a class that counts, by a static method',
    'class Ids { static last = 0; static next() { this.last += 1; return this.last; } }\nexport const next = () => Ids.next();',
    keeps('Ids'),
  ],
  [
    'an instance that counts by a method its class inherits',
    'class Base { n = 0; bump() { return ++this.n; } }\nclass Child extends Base {}\nconst counter = new Child();\nexport const label = (value: string) => value + String(counter.bump());',
    keeps('counter'),
  ],
  [
    'a class that counts by a static method it inherits',
    'class Base { static n = 0; static bump() { return ++this.n; } }\nclass Child extends Base {}\nexport const label = (value: string) => value + String(Child.bump());',
    keeps('Child'),
  ],
  [
    'an object that counts through a name it gives itself',
    'const counter = { n: 0, bump() { const self = this; return ++self.n; } };\nexport const label = (value: string) => value + String(counter.bump());',
    keeps('counter'),
  ],
  [
    'an instance that counts by a field of an arrow',
    'class Counter { n = 0; bump = () => ++this.n; }\nconst counter = new Counter();\nexport const label = (value: string) => value + String(counter.bump());',
    keeps('counter'),
  ],
  [
    'an instance that fills a map of its own',
    'class Cache { map = new Map<string, string>(); get(key: string) { this.map.set(key, key.toUpperCase()); return this.map.get(key); } }\nconst cache = new Cache();\nexport const of = (key: string) => cache.get(key);',
    keeps('cache'),
  ],
  [
    'an instance that counts by a method borrowed',
    'class Ids { last = 0; next() { this.last += 1; return this.last; } }\nconst ids = new Ids();\nexport const next = () => Ids.prototype.next.call(ids);',
    keeps('ids'),
  ],
  // A member of `this` named by a variable is `this` named, fail closed, as `const self = this` is.
  [
    'an instance that fills a map of its own through a name it gives the map',
    'class Cache { map = new Map<string, number>(); put(k: string) { const m = this.map; m.set(k, 1); return m.size; } }\nconst cache = new Cache();\nexport const put = (k: string) => cache.put(k);',
    keeps('cache'),
  ],
  [
    'an instance that counts through a name it gives a member of its own',
    'class Stats { state = { n: 0 }; hit() { const s = this.state; s.n += 1; return s.n; } }\nconst stats = new Stats();\nexport const hit = () => stats.hit();',
    keeps('stats'),
  ],
  [
    'an object that counts through a name it gives a member of its own',
    'const stats = { state: { n: 0 }, hit() { const s = this.state; s.n += 1; return s.n; } };\nexport const hit = () => stats.hit();',
    keeps('stats'),
  ],
  [
    'an instance that writes a key of a member of its own through a name it gives it',
    'class Cache { byId: Record<string, number> = {}; put(k: string) { const by = this.byId; by[k] = 1; return Object.keys(by).length; } }\nconst cache = new Cache();\nexport const put = (k: string) => cache.put(k);',
    keeps('cache'),
  ],
  [
    'an instance that counts through what a pattern takes of a list of its own',
    'class Counter { items = [{ n: 0 }]; bump() { const [box] = this.items; return ++box!.n; } }\nconst counter = new Counter();\nexport const next = () => counter.bump();',
    keeps('counter'),
  ],
  [
    'an object that reads a member of its own into a name',
    'const counter = { n: 1, next() { const n = this.n; return n + 1; } };\nexport const next = () => counter.next();',
    keeps('counter'),
  ],
  // Whether an input is frozen, sealed or extensible, by its name: the authority's inputs are frozen
  // copies.
  [
    'whether an input is frozen',
    "export const label = (items: readonly string[]) => (Object.isFrozen(items) ? 'authority' : 'browser');",
    frozen('Object.isFrozen'),
  ],
  [
    'whether an input is sealed',
    "export const label = (items: readonly string[]) => (Object.isSealed(items) ? 'authority' : 'browser');",
    frozen('Object.isSealed'),
  ],
  [
    'whether an input is extensible',
    "export const label = (items: readonly string[]) => (Object.isExtensible(items) ? 'browser' : 'authority');",
    frozen('Object.isExtensible'),
  ],
  [
    'whether an input is extensible, asked of `Reflect`',
    "export const label = (items: readonly string[]) => (Reflect.isExtensible(items) ? 'browser' : 'authority');",
    frozen('Reflect.isExtensible'),
  ],
  // Past an assertion in angle brackets, which a `.ts` file alone may hold.
  [
    'a list pushed, asserted',
    `${EMPTY}export function add(n: number) { (<any>EMPTY).push(n); }`,
    keeps('EMPTY'),
  ],
  [
    'a count asserted',
    'let count = 0;\nexport function next() { (<any>count)++; }',
    keeps('count'),
  ],
  ['a caught error asserted', parsing('return (<Error>error).message;'), words('message')],
  // The first of two, as the module writes them.
  [
    'the first of two',
    'export const at = () => Date.now();\nexport const title = () => document.title;',
    calls('Date.now'),
  ],
  [
    'the first of two, the other way round',
    'export const title = () => document.title;\nexport const at = () => Date.now();',
    reads('document'),
  ],
  [
    'one in a class’s field',
    'export class Todo { readonly id = Math.random(); }',
    calls('Math.random'),
  ],
  ['one in a default', 'export const at = (now = Date.now()) => now;', calls('Date.now')],
];

/** What it finds in words of its own, where the analyses before it found it in others. */
const REWORDED: readonly Row[] = [
  [
    'a global neither of the language nor of every side',
    'export const of = (bytes: string) => Buffer.from(bytes);',
    reads('Buffer'),
  ],
  [
    'a member of the page’s global object',
    'export const wide = () => window.innerWidth;',
    reads('window'),
  ],
  [
    'a date of a spread',
    'export const at = (parts: [number, number]) => new Date(...parts);',
    LOCAL_DATE,
  ],
  [
    'a wait',
    'export const wait = (view: Int32Array) => Atomics.wait(view, 0, 0, 1);',
    reads('Atomics'),
  ],
  [
    'a constant of its own by another name',
    `${EMPTY}export function add(n: number) { const list = EMPTY; list.push(n); }`,
    keeps('EMPTY'),
  ],
  [
    'a date’s format given no date',
    "const DAY = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' });\nexport const today = () => DAY.format();",
    PRESENT,
  ],
  [
    'a date’s format given `undefined`',
    "const DAY = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' });\nexport const today = () => DAY.format(undefined);",
    PRESENT,
  ],
  [
    'a date’s format made where it is given no date',
    "export const today = () => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' }).format();",
    PRESENT,
  ],
  [
    'a date’s format a function makes, given no date',
    "export function today() { const day = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' }); return day.format(); }",
    PRESENT,
  ],
  [
    'a date’s format made by a call, given no date',
    "const DAY = Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' });\nexport const today = () => DAY.format();",
    PRESENT,
  ],
  [
    'a date’s format in parts given no date',
    "const DAY = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' });\nexport const parts = () => DAY.formatToParts();",
    "reads `formatToParts` of no date, the present where a date's format answers it",
  ],
  // A Proxy: the rule says what it finds, that the module makes or reads one.
  ['a Proxy', 'export const labels = new Proxy({}, {});', PROXY],
  ['what answers a Proxy', 'export const of = (box: object) => new Proxy(box, {});', PROXY],
  [
    'an object that counts, by a name a function gives it',
    'const state = { count: 0, bump() { return ++this.count; } };\nexport function caption(value: string) { const alias = state; return value + String(alias.bump()); }',
    keeps('state'),
  ],
  [
    'whether each input is frozen, by the test handed on',
    'export const frozenOf = (all: readonly (readonly string[])[]) => all.filter(Object.isFrozen);',
    "reads `Object.isFrozen`, whose answer of an input differs between the browser's mutable value and the authority's frozen copy",
  ],
];

/** What it finds of modules the analyses before it let a dynamic site be computed of. */
const STRICTER: readonly Row[] = [
  // Since the tenth round of review, what `Reflect.apply` is handed as `this` is written, of any
  // function borrowed, fail closed; the rule takes a write the review's rules find where it is plainly the
  // module's. Of these two the write is none, `join`'s, or of a name given either of two: an
  // over-refusal the user kept on 2026-12-14, where a method borrowed by `call` or `apply` writes
  // nothing (`writtenInto`, `closed-settled-writes.ts`).
  [
    'a list of its own read by `Reflect.apply`',
    "const SEEN: string[] = [];\nexport const joined = () => Reflect.apply(Array.prototype.join, SEEN, [',']);",
    keeps('SEEN'),
  ],
  [
    'a constant’s list, or one of its own, pushed by `Reflect.apply`',
    `${EMPTY}export function upTo(n: number) { let list = EMPTY; if (n > 0) { list = []; Reflect.apply(Array.prototype.push, list, [n]); } return list; }`,
    keeps('EMPTY'),
  ],
  [
    'a write of each element of a list',
    `${ROWS}export function mark() { ROWS.forEach((row) => { row.n += 1; }); }`,
    keeps('ROWS'),
  ],
  [
    'a write in what a list is mapped by',
    `${ROWS}export const marked = () => ROWS.map((row) => { row.n += 1; return row; });`,
    keeps('ROWS'),
  ],
  [
    'a write of an element of a copy',
    `${ROWS}export function marked() { const rows = [...ROWS]; rows[0]!.n = 1; return rows; }`,
    keeps('ROWS'),
  ],
  [
    'a write of a value of a `Map`',
    `${BY}export function mark() { const at = BY.get('a')!; at.n = 1; }`,
    keeps('BY'),
  ],
  [
    'whether a value is the global object',
    'export const isGlobal = (value: unknown) => value === globalThis;',
    reads('globalThis'),
  ],
  [
    'a write of each element a reduction is handed',
    `${ROWS}export const total = () => ROWS.reduce((sum, row) => { row.n += 1; return sum + row.n; }, 0);`,
    keeps('ROWS'),
  ],
  [
    'a write of each value a `Map` holds',
    `${BY}export function mark() { for (const at of BY.values()) at.n = 1; }`,
    keeps('BY'),
  ],
  [
    'a write of each element of a list in another order',
    `${ROWS}export function mark() { for (const row of ROWS.toSorted((a, b) => a.n - b.n).toReversed()) row.n = 0; }`,
    keeps('ROWS'),
  ],
  [
    'a write of an element of a list made of it',
    `${ROWS}export function marked() { const rows = Array.from(ROWS); rows[0]!.n = 1; return rows; }`,
    keeps('ROWS'),
  ],
  [
    'a write of an element of the rest of a list',
    `${ROWS}export function marked() { const [, ...rest] = ROWS; rest[0]!.n = 1; return rest; }`,
    keeps('ROWS'),
  ],
  [
    'a write of what a pattern takes',
    "const ROWS = [{ tags: ['a'] }];\nexport function tag(id: string) { const [{ tags }] = ROWS as [{ tags: string[] }]; tags.push(id); }",
    keeps('ROWS'),
  ],
  [
    'a write by a name given once',
    `${ROWS}export function mark(id: string) { let row; row = ROWS.find((each) => each.id === id); row!.n = 1; }`,
    keeps('ROWS'),
  ],
  [
    'a write of a list given, or else a constant’s, where it stands',
    `${EMPTY}export function add(n: number, given?: number[]) { (given ?? EMPTY).push(n); }`,
    keeps('EMPTY'),
  ],
  [
    'a write of what a name given itself holds, or else of a constant',
    'interface Step { n: number; next?: Step }\nconst FIRST: Step = { n: 0 };\nexport function stepped() { let step: Step | undefined; step = step?.next; (step ?? FIRST).n = 1; }',
    keeps('FIRST'),
  ],
  [
    'a write of what a list of queries of its own holds',
    'const QUERIES = [new URLSearchParams()];\nexport function add(k: string, v: string) { QUERIES.forEach((query) => query.append(k, v)); return QUERIES.length; }',
    keeps('QUERIES'),
  ],
  [
    'a write of a member of a list given, or else of a constant’s, where it stands',
    `${DEFAULTS}export function add(filter: string, given?: typeof DEFAULTS) { (given ?? DEFAULTS).filters.push(filter); }`,
    keeps('DEFAULTS'),
  ],
  [
    'a transfer of the buffers of a list of its own',
    "const BUFFERS = [new ArrayBuffer(8)];\nexport function sent() { structuredClone('x', { transfer: [...BUFFERS] }); return BUFFERS.length; }",
    keeps('BUFFERS'),
  ],
  [
    'a write of either of two queries of its own',
    'const A = new URLSearchParams();\nconst B = new URLSearchParams();\nexport function add(first: boolean, k: string, v: string) { (first ? A : B).append(k, v); }',
    keeps('A'),
  ],
  [
    'a write of a query made there, or of its own',
    'const Q = new URLSearchParams();\nexport function add(fresh: boolean, k: string) { (fresh ? new URLSearchParams() : Q).append(k, k); }',
    keeps('Q'),
  ],
  [
    'whether a member of the global object by a key it computes is there',
    "export const has = (key: string) => typeof (globalThis as Record<string, unknown>)[key] !== 'undefined';",
    reads('globalThis'),
  ],
  [
    'a member of the global object by a key it computes',
    'export const of = (key: string) => (globalThis as Record<string, unknown>)[key];',
    reads('globalThis'),
  ],
  [
    'a write of either of two',
    'const A = { n: 0 };\nconst B = { n: 0 };\nexport function mark(a: boolean) { (a ? A : B).n += 1; }',
    keeps('A'),
  ],
  [
    'a pattern of `g` each of a list is tested by',
    'const WORDS = [/a/g, /b/g];\nexport const any = (text: string) => WORDS.some((word) => word.test(text));',
    keeps('WORDS'),
  ],
  [
    'a Proxy it hands no one',
    "export function labelOf(id: string) { const labels = new Proxy({ a: 'A' }, {}); return id + labels.a; }",
    PROXY,
  ],
  // Any read of `Proxy` but a test of it, as `compiler-shared-presence` has it.
  [
    'whether a Proxy may be made revocable',
    "export const has = typeof Proxy.revocable === 'function';",
    PROXY,
  ],
  // A method borrowed by `call` that hands a function an element, or answers one, is no reader of the
  // closed list: what it is called for is written, fail closed, as the rule of what a module keeps
  // reads it (`writtenInto`).
  [
    'a list of its own a borrowed `forEach` hands a function that writes',
    `${ROWS}export function mark() { Array.prototype.forEach.call(ROWS, (row: { n: number }) => { row.n += 1; }); }`,
    keeps('ROWS'),
  ],
  [
    'a list of its own a borrowed `map` hands a function that writes',
    `${ROWS}export const marked = () => Array.prototype.map.call(ROWS, (row: { n: number }) => { row.n += 1; return row; });`,
    keeps('ROWS'),
  ],
  [
    'an element a borrowed `find` answers of a list of its own, written',
    `${ROWS}export function mark(id: string) { const row = Array.prototype.find.call(ROWS, (each: { id: string }) => each.id === id) as { n: number }; row.n += 1; }`,
    keeps('ROWS'),
  ],
  [
    'a value a borrowed `get` answers of a `Map` of its own, written',
    `${BY}export function mark() { const at = Map.prototype.get.call(BY, 'a') as { n: number }; at.n += 1; }`,
    keeps('BY'),
  ],
  // Any method of the name in the line of classes counts, and a generator's as it is called, though
  // only its iteration writes (`lineWrites`, `writesItself`).
  [
    'an instance whose class gives a method anew that its base’s writes by',
    'class Base { n = 0; bump() { this.n += 1; return this.n; } }\nclass Child extends Base { bump() { return 0; } }\nconst counter = new Child();\nexport const of = () => counter.bump();',
    keeps('counter'),
  ],
  [
    'a generator’s method that writes `this`, called and never iterated',
    'class Base { last = 0; *all() { this.last += 1; yield this.last; } }\nclass Ids extends Base {}\nconst ids = new Ids();\nexport const last = () => { ids.all(); return ids.last; };',
    keeps('ids'),
  ],
  // Whether a value is frozen is asked by a name, of whatever it is handed (`FLAGS`).
  [
    'whether a copy it makes is frozen',
    'export const isOwn = (rows: readonly string[]) => Object.isFrozen([...rows]);',
    frozen('Object.isFrozen'),
  ],
  [
    'whether a constant of its own is frozen',
    'const OPTIONS = Object.freeze({ size: 10 });\nexport const isFixed = () => Object.isFrozen(OPTIONS);',
    frozen('Object.isFrozen'),
  ],
  // `this` named, by a pattern too, is read as written, fail closed (`writesItself`).
  [
    'an object whose method takes a member of `this` apart and only reads it',
    "const api = { base: '/api', url(path: string) { const { base } = this; return base + path; } };\nexport const url = (p: string) => api.url(p);",
    keeps('api'),
  ],
];

/** What an ordinary module holds, which it takes. */
const TAKEN: readonly (readonly [what: string, source: string])[] = [
  // A name a declaration around the read gives is no global's (`globalNamed`).
  [
    'a clock of a local in scope',
    'export const at = () => { const Date = { now: () => 0 }; return Date.now(); };',
  ],
  ['a clock of a parameter', 'export const at = (Date: { now(): number }) => Date.now();'],
  [
    'chance of an import of a value',
    "import { Math } from './math';\nexport const roll = () => Math.random();",
  ],
  [
    'a clock of a class of the name',
    'class Date { static now() { return 0; } }\nexport const at = () => Date.now();',
  ],
  [
    'a clock of a constant of the top level',
    'const performance = { now: () => 0 };\nexport const at = () => performance.now();',
  ],
  [
    'labels by a status',
    "const LABELS = { done: 'Done', open: 'Open' } as const;\nexport const labelOf = (status: keyof typeof LABELS): string => LABELS[status];",
  ],
  [
    'a label or the status itself',
    "export const LABELS: Record<string, string> = { done: 'Done' };\nexport function labelOf(status: string): string { return LABELS[status] ?? status; }",
  ],
  [
    'an option found',
    "const FILTERS = [{ id: 'all', label: 'All' }, { id: 'open', label: 'Open' }];\nexport const filterOf = (id: string) => FILTERS.find((each) => each.id === id) ?? FILTERS[0];",
  ],
  [
    'a list filtered',
    "interface Todo { readonly done: boolean }\nexport const visible = (todos: readonly Todo[], filter: 'all' | 'done') => todos.filter((todo) => filter === 'all' || todo.done);",
  ],
  [
    'a `Map` built once and read',
    "const FILTERS = [{ id: 'all' }, { id: 'open' }];\nconst BY_ID = new Map(FILTERS.map((each) => [each.id, each]));\nexport const filterOf = (id: string) => BY_ID.get(id);",
  ],
  [
    'a `Set` of names',
    "const RESERVED = new Set(['edit', 'new']);\nexport const isReserved = (slug: string) => RESERVED.has(slug);",
  ],
  [
    'a query parsed',
    "export function parsed(search: string) { const query = new URLSearchParams(search); const page = Number(query.get('page') ?? '1'); return { page: Number.isInteger(page) ? page : 1, text: query.get('q') ?? '' }; }",
  ],
  [
    'a query written',
    `export function hrefOf(path: string, filter: string, page = 1) { const query = new URLSearchParams({ filter }); if (page > 1) query.set('page', String(page)); query.sort(); return \`\${path}?\${query.toString()}\`; }`,
  ],
  [
    'a slug',
    "export const slugOf = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/gu, '-');",
  ],
  [
    'a comparison by `<`',
    'interface Todo { readonly title: string }\nexport const byTitle = (a: Todo, b: Todo) => (a.title < b.title ? -1 : Number(a.title > b.title));',
  ],
  [
    'a copy sorted by an order',
    "const ORDER = ['high', 'low'];\nexport const sorted = (all: readonly string[]) => [...all].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));",
  ],
  [
    'a constant’s list, filtered and sorted',
    `${ROWS}export const sorted = () => ROWS.filter((row) => row.n > 0).sort((a, b) => a.n - b.n);`,
  ],
  [
    'a copy of a constant’s list, pushed',
    `${ROWS}export function more(id: string) { const rows = [...ROWS]; rows.push({ id, n: 0 }); return rows; }`,
  ],
  [
    'a constant’s list, or one of its own',
    `${EMPTY}export function upTo(n: number) { let list = EMPTY; if (n > 0) { list = []; for (let at = 0; at < n; at += 1) list.push(at); } return list; }`,
  ],
  [
    'a list given, or a constant’s',
    `${EMPTY}export function add(n: number, given?: number[]) { const list = (given ?? EMPTY) as number[]; list.push(n); return list; }`,
  ],
  [
    'a list given, or a constant’s by a default',
    `${EMPTY}export function add(n: number, list = EMPTY) { list.push(n); return list; }`,
  ],
  [
    'a member given, or a constant’s by a default',
    `${EMPTY}export function add({ list = EMPTY }: { list?: number[] }, n: number) { list.push(n); return list; }`,
  ],
  [
    'a member given, or of a constant’s by a default',
    `${DEFAULTS}export function add(filter: string, { filters } = DEFAULTS) { filters.push(filter); return filters; }`,
  ],
  [
    'a copy of a constant’s list and one of its own, written',
    `${ROWS}export function more(id: string) { const rows = [...ROWS, { id, n: 0 }]; rows.at(-1)!.n = 1; return rows; }`,
  ],
  [
    'a constant’s list and more after it, the last written',
    `${ROWS}export function more(all: typeof ROWS) { const rows = ROWS.concat(all); rows.at(-1)!.n = 1; return rows; }`,
  ],
  [
    'objects of its own that hold a constant’s, one written',
    `${ROWS}export function marked() { const all = ROWS.map((row) => ({ mark: { n: 0 }, row })); all[0]!.mark.n = 1; return all; }`,
  ],
  [
    'objects of its own that hold a constant’s, by `Array.from`, one written',
    `${ROWS}export function marked() { const all = Array.from(ROWS, (row) => ({ mark: { n: 0 }, row })); all[0]!.mark.n = 1; return all; }`,
  ],
  [
    'the rest of a constant’s list, pushed',
    `${ROWS}export function others(id: string) { const [, ...rest] = ROWS; rest.push({ id, n: 0 }); return rest; }`,
  ],
  [
    'what a constant’s list is reduced to, written',
    `${ROWS}export function sums() { const sums = ROWS.reduce<Record<string, number>>((all, row) => ({ ...all, [row.id]: row.n }), {}); sums.all = 2; return sums; }`,
  ],
  [
    'what another module’s list is reduced to, sorted',
    `${IMPORTED}export const ids = () => ROWS.reduce<string[]>((all, row) => [...all, row.id], []).sort();`,
  ],
  [
    'options assigned into a constant’s, or into its own',
    `${DEFAULTS}export function options(given?: object) { let all: object = DEFAULTS; if (given) { all = {}; Object.assign(all, given); } return all; }`,
  ],
  [
    'options copied by hand, a list of them pushed',
    `${DEFAULTS}export function options(filter: string) { const all = { ...DEFAULTS, filters: [...DEFAULTS.filters] }; all.filters.push(filter); return all; }`,
  ],
  [
    'a list of its own beside another module’s, pushed',
    `${IMPORTED}export function start(id: string) { const state = { rows: ROWS, seen: [] as string[] }; state.seen.push(id); return state; }`,
  ],
  [
    'an entry of an object, written',
    "const LABELS = { done: 'Done' };\nexport const loud = () => Object.entries(LABELS).map((entry) => { entry[1] = entry[1].toUpperCase(); return entry; });",
  ],
  [
    'a function `test` of a module imported whole, handed a constant',
    "import * as check from './check';\nconst RULES = [{ min: 1 }];\nexport const ok = (v: number) => check.test(RULES, v);",
  ],
  [
    'a function `test` of an object of its own, handed a constant',
    'const RULES = [{ min: 1 }];\nconst checks = { test: (rules: { min: number }[], v: number) => rules.every((rule) => v >= rule.min) };\nexport const ok = (v: number) => checks.test(RULES, v);',
  ],
  [
    'a function `exec` of an object of its own, handed a constant',
    "const STEPS = ['a', 'b'];\nconst runner = { exec: (steps: string[]) => steps.join(',') };\nexport const run = () => runner.exec(STEPS);",
  ],
  [
    'a query made each call, appended',
    'export function q(k: string, v: string) { const query = new URLSearchParams(); query.append(k, v); return query.toString(); }',
  ],
  [
    'a query of its own, appended as it loads',
    "const Q = new URLSearchParams();\nQ.append('a', '1');\nexport const query = () => Q.toString();",
  ],
  [
    'the global object’s numbers',
    'export const most = (a: number, b: number) => globalThis.Math.max(a, b);',
  ],
  [
    'the global object’s date of a day written',
    "export const LAUNCH = new globalThis.Date('2026-01-01');",
  ],
  [
    'the time of a day written, by the global object’s `Date`',
    "export const at = globalThis.Date.parse('2026-01-01');",
  ],
  [
    'an address parsed by the global object’s `URL`',
    "export const url = globalThis.URL.parse('https://example.com/');",
  ],
  [
    'a time in UTC, by the global object’s `Date`',
    'export const at = globalThis.Date.UTC(2026, 0, 1);',
  ],
  [
    'the global object’s file of a date written',
    "export const file = () => new globalThis.File([], 'a', { lastModified: 0 });",
  ],
  [
    'the global object’s event, of its type',
    "export const type = () => new globalThis.Event('x').type;",
  ],
  [
    'a query of a URL of its own, read',
    "const BASE = new URL('https://api.example.com/?a=1');\nexport const a = () => BASE.searchParams.get('a');",
  ],
  [
    'a URL made each call, its query appended',
    "export function endpoint(q: string) { const url = new URL('https://api.example.com/'); url.searchParams.append('q', q); return url.href; }",
  ],
  [
    'a URL made of one of its own, its query appended',
    "const BASE = new URL('https://api.example.com/');\nexport function endpoint(q: string) { const url = new URL(BASE); url.searchParams.append('q', q); return url.href; }",
  ],
  [
    'the global object’s date of a number',
    'export const dayOf = (at: number) => new globalThis.Date(at).toISOString();',
  ],
  [
    'whether the global object’s date is there',
    "export const has = typeof globalThis.Date === 'function';",
  ],
  [
    'a copy of a constant’s list, pushed by `Reflect.apply`',
    `${ROWS}export function more(id: string) { const rows = [...ROWS]; Reflect.apply(Array.prototype.push, rows, [{ id, n: 0 }]); return rows; }`,
  ],
  [
    'a pattern of `u` made by `RegExp`, tested',
    "const SLUG = new RegExp('^[a-z0-9-]+$', 'u');\nexport const isSlug = (text: string) => SLUG.test(text);",
  ],
  [
    'a pattern made of text and no flags, tested',
    "const WORD = new RegExp('a');\nexport const has = (s: string) => WORD.test(s);",
  ],
  [
    'a pattern made of nothing, tested',
    'const WORD = RegExp();\nexport const has = (s: string) => WORD.test(s);',
  ],
  [
    'a pattern of `i`, tested',
    'const YES = /^(yes|y|true)$/i;\nexport const isYes = (text: string) => YES.test(text.trim());',
  ],
  [
    'a buffer made each call, transferred',
    "export function sent() { const buffer = new ArrayBuffer(8); structuredClone('x', { transfer: [buffer] }); return buffer.byteLength; }",
  ],
  [
    'the best of a list, written',
    `${ROWS}export function bump() { ROWS.reduce((best, row) => (row.n > best.n ? row : best)).n += 1; }`,
  ],
  [
    'a pattern it is handed, tested',
    'export const has = (pattern: RegExp, text: string) => pattern.test(text);',
  ],
  [
    'a date of its own, read',
    'const EPOCH = new Date(0);\nexport const since = (at: number) => at - EPOCH.getTime();',
  ],
  [
    'a controller made each call, aborted',
    'export function stopped() { const control = new AbortController(); control.abort(); return control.signal.aborted; }',
  ],
  [
    'an event made each call, dispatched on a target made each call',
    "export function sent() { const target = new EventTarget(); return target.dispatchEvent(new Event('x')); }",
  ],
  [
    'a format of its own, given nothing',
    "const money = { format: () => '¥0' };\nexport const zero = () => money.format();",
  ],
  [
    'a total',
    'export const total = (rows: readonly { amount: number }[]) => rows.reduce((sum, row) => sum + row.amount, 0);',
  ],
  [
    'rows by their day',
    'export function byDay(rows: readonly { day: string; n: number }[]) { const days: Record<string, number[]> = {}; for (const row of rows) (days[row.day] ??= []).push(row.n); return days; }',
  ],
  [
    'the numbers of pages',
    'export const pages = (count: number, size: number) => Array.from({ length: Math.ceil(count / size) }, (_, at) => at + 1);',
  ],
  [
    'a number held within two',
    'const { max, min } = Math;\nexport const held = (n: number, low: number, high: number) => min(high, max(low, n));',
  ],
  [
    'what a value is',
    "export const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';\nexport const isDate = (value: unknown) => value instanceof Date;",
  ],
  [
    'a value, or what a function makes of the last',
    'export const resolved = <T,>(next: T | ((last: T) => T), last: T): T => (next instanceof Function ? next(last) : next);',
  ],
  [
    'a pattern of no flag tested',
    'const EMAIL = /^[^@]+@[^@]+$/u;\nexport const isEmail = (text: string) => EMAIL.test(text);',
  ],
  [
    'a pattern of `g` replaced, and matched',
    "const SPACES = /\\s+/gu;\nexport const words = (text: string) => text.replace(SPACES, ' ').match(SPACES) ?? [];",
  ],
  [
    'a pattern of `g` made where it moves',
    'export function spans(text: string) { const word = /a/gu; const found: number[] = []; for (let at = word.exec(text); at; at = word.exec(text)) found.push(at.index); return found; }',
  ],
  [
    'JSON, or nothing',
    'export function parsed(text: string): unknown { try { return JSON.parse(text); } catch { return undefined; } }',
  ],
  ['JSON, its error logged', parsing('console.error(error); return undefined;')],
  [
    'JSON, its error thrown again',
    parsing('if (error instanceof SyntaxError) return undefined; throw error;'),
  ],
  ['JSON, its error a cause', parsing("throw new TypeError('Not read', { cause: error });")],
  ['JSON, its error answered as it is', parsing('return { error };')],
  [
    'a caught error’s member of its own',
    parsing('return (error as { position?: number }).position;'),
  ],
  [
    'a date of a number',
    'export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);',
  ],
  [
    'text handed on beside `Date.parse`',
    "export const of = (run: (text: string, by: (text: string) => number) => number) => run('2026-01-01T00:00', Date.parse);",
  ],
  [
    'a month in UTC',
    'export const daysOf = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();',
  ],
  [
    'a day the code writes',
    "const LAUNCH = new Date('2026-01-01T00:00:00Z');\nconst EPOCH = '2026-01-01';\nexport const since = (at: number) => at - LAUNCH.getTime() - new Date(EPOCH).getTime() - Date.parse('2026-01-01');",
  ],
  [
    'a time from now, given now',
    'export const minutesAgo = (at: number, now: number) => Math.round((now - at) / 60_000);',
  ],
  [
    'what a parameter is given, or a constant, written',
    "const FRESH = { id: 'fresh' };\nexport function made(value: { id: string }) { value = FRESH; value.id = 'safe'; return value; }",
  ],
  [
    'what a promise’s callback is handed, or a constant, written',
    "const FRESH = { id: 'fresh' };\nexport const settled = (run: Promise<{ id: string }>) => run.then((value) => { value = FRESH; value.id = 'safe'; return value; });",
  ],
  [
    'what a parameter’s pattern is given, or a constant, written',
    "const FRESH = { id: 'fresh' };\nexport function made({ value }: { value: { id: string } }) { value = FRESH; value.id = 'safe'; return value; }",
  ],
  [
    'a sum of value objects, from a constant',
    'class Money { constructor(readonly amount: number) {} add(other: Money): Money { return new Money(this.amount + other.amount); } }\nconst ZERO = new Money(0);\nexport const total = (all: readonly Money[]) => all.reduce((sum, each) => sum.add(each), ZERO);',
  ],
  [
    'a value object',
    `export class Money { constructor(readonly amount: number) {} add(other: Money): Money { return new Money(this.amount + other.amount); } format(): string { return \`¥\${this.amount}\`; } }\nexport const shown = (all: readonly Money[]) => all.reduce((sum, each) => sum.add(each), new Money(0)).format();`,
  ],
  // Of state kept through `this`, what writes none of it each time a function is called: a method
  // that reads `this`, one called as the module loads alone, of an instance made each call, and one
  // that writes what it is handed.
  [
    'a value object of its own, formatted',
    `class Money { constructor(readonly amount: number) {} format(): string { return \`¥\${this.amount}\`; } }\nconst ZERO = new Money(0);\nexport const zero = () => ZERO.format();`,
  ],
  [
    'an object whose method reads a member of its own',
    "const LABELS = { prefix: '#', of(id: string) { return this.prefix + id; } };\nexport const labelOf = (id: string) => LABELS.of(id);",
  ],
  [
    'an object that counts as the module loads alone',
    'const ids = { last: 0, next() { this.last += 1; return this.last; } };\nexport const FIRST = ids.next();',
  ],
  [
    'an instance made each call, counted',
    'class Ids { last = 0; next() { this.last += 1; return this.last; } }\nexport const next = () => new Ids().next();',
  ],
  [
    'a class whose constructor writes its fields, made each call',
    'class Point { x: number; constructor(x: number) { this.x = x; } }\nconst ORIGIN = new Point(0);\nexport const moved = (by: number) => new Point(ORIGIN.x + by);',
  ],
  [
    'an instance whose method writes what it is handed',
    'class Marker { mark(row: { seen?: boolean }) { row.seen = true; return row; } }\nconst MARKER = new Marker();\nexport const marked = (row: { seen?: boolean }) => MARKER.mark(row);',
  ],
  // A parameter a `var` declares again is the parameter, no global (`declarationOf`).
  [
    'a parameter a `var` declares again',
    'function make(value: number[]) { var value = [1]; value[0] += 1; return value; }\nexport const payload = make([0]);',
  ],
  [
    'a parameter a `var` of a block declares again, read after it',
    "function make(value: { id?: string }, flag: boolean) { if (flag) { var value = {} as { id?: string }; } value.id = 'fresh'; return value; }\nexport const payload = make({}, true);",
  ],
  [
    'a parameter another’s default reads, beside a `var` of its name',
    "function make(value: string, other = value) { var value = 'x'; return value + other; }\nexport const payload = make('a');",
  ],
  // A method borrowed by `call` that changes nothing writes nothing.
  [
    'a list of its own a borrowed `includes` reads',
    "const FILTERS = ['t1', 't2'];\nexport const borrowed = (text: string) => (Array.prototype.includes.call(FILTERS, text) ? text : '');",
  ],
  [
    'a pattern of `g` of its own a borrowed `[Symbol.match]` reads',
    'const GLOBAL = /a/g;\nexport const matched = (text: string) => String(RegExp.prototype[Symbol.match].call(GLOBAL, text));',
  ],
  [
    'a list of its own a borrowed `join` reads',
    "const NAMES = ['a', 'b'];\nexport const joined = () => Array.prototype.join.call(NAMES, ',');",
  ],
  [
    'an object of its own a borrowed `toString` reads',
    'const STATE = { n: 0 };\nexport const kind = () => Object.prototype.toString.call(STATE);',
  ],
  [
    'a table of its own a borrowed `hasOwnProperty` asks',
    'const BY_ID: Record<string, number> = { a: 1 };\nexport const has = (id: string) => Object.prototype.hasOwnProperty.call(BY_ID, id);',
  ],
  [
    'a pattern of `y` of its own a borrowed `[Symbol.search]` restores',
    'const STICKY = /a/y;\nexport const at = (t: string) => RegExp.prototype[Symbol.search].call(STICKY, t);',
  ],
  [
    'a pattern of `y` of its own a borrowed `[Symbol.split]` copies',
    'const STICKY = /a/y;\nexport const parts = (t: string) => RegExp.prototype[Symbol.split].call(STICKY, t).length;',
  ],
  [
    'a pattern of no flag of its own a borrowed `test` runs',
    'const WORD = /a/;\nexport const has = (t: string) => RegExp.prototype.test.call(WORD, t);',
  ],
  [
    'a pattern of `g` of its own, its `[Symbol.replace]` bound to it',
    "const GLOBAL = /a/g;\nconst replace = GLOBAL[Symbol.replace].bind(GLOBAL);\nexport const replaced = (text: string) => replace(text, '-');",
  ],
  [
    'a reducer',
    "export function reduced(state: readonly string[], action: { item: string; type: 'add' | 'drop' }): readonly string[] { switch (action.type) { case 'add': { return [...state, action.item]; } default: { return state.filter((each) => each !== action.item); } } }",
  ],
  [
    'an enum',
    'export enum Status { Done, Open }\nexport const isDone = (status: Status) => status === Status.Done;',
  ],
  [
    'routes',
    `export const ROUTES = { home: () => '/', project: (id: string) => \`/projects/\${encodeURIComponent(id)}\` } as const;\nexport const links = (ids: readonly string[]) => [ROUTES.home(), ...ids.map(ROUTES.project)];`,
  ],
  [
    'messages by a language',
    `const MESSAGES = { en: { hello: 'Hello' }, ja: { hello: 'こんにちは' } } as const;\nexport const hello = (language: 'en' | 'ja', name: string) => \`\${MESSAGES[language].hello} \${name}\`;`,
  ],
  [
    'defaults under options',
    "const DEFAULTS = { filters: ['open'], size: 10 };\nexport const optionsOf = (given: Partial<typeof DEFAULTS>) => Object.assign({}, DEFAULTS, given, { filters: [...DEFAULTS.filters] });",
  ],
  [
    'a constant handed on',
    'export const NO_ROWS: readonly string[] = [];\nexport const orNone = (rows?: readonly string[]) => rows ?? NO_ROWS;',
  ],
  [
    'a colour by a name',
    "const PALETTE = ['red', 'blue'];\nexport function colourOf(name: string) { let hash = 0; for (const each of name) hash = Math.imul(hash, 31) + (each.codePointAt(0) ?? 0); return PALETTE[Math.abs(hash) % PALETTE.length]; }",
  ],
  [
    'a comparator made',
    'export const by = <T, K extends keyof T>(key: K) => (a: T, b: T) => (a[key] < b[key] ? -1 : 1);',
  ],
  [
    'a function handed on by its name, and called in a sum',
    `${TWICE}export const doubled = (all: readonly number[]) => all.map(twice);\nexport const more = (n: number) => twice(n) + 1;`,
  ],
  [
    'data of a function’s and an error’s members',
    'interface Pile { readonly message: string; readonly name: string; readonly stack: readonly string[] }\nexport const shown = (pile: Pile) => pile.stack.join() + pile.name + pile.message;',
  ],
  [
    'names the browser has too',
    `export const line = (location: { city: string }, name: string, status: number) => \`\${name} \${location.city} \${status}\`;`,
  ],
  [
    'members named as globals are',
    'export const held = { Proxy: 1, fetch: () => 2 };\nexport const of = (box: { document: string; process: string }) => box.document + box.process;',
  ],
  ['whether a Proxy may be made', "export const has = typeof Proxy === 'function';"],
  [
    'whether the global object holds what every side does',
    "export const has = 'Map' in globalThis && Object.hasOwn(globalThis, 'Set');",
  ],
  [
    'a file of a date a constant holds',
    "const AT = 0;\nexport const file = () => new File([], 'a.txt', { lastModified: AT });",
  ],
  [
    'a file of a date by a key it computes',
    "const KEY = 'lastModified';\nexport const file = () => new File([], 'a.txt', { [KEY]: 0 });",
  ],
  ['the name of the class of files', 'export const kind = () => File.name;'],
  ['whether the global object is there', "export const has = typeof globalThis === 'object';"],
  [
    'whether a function is made with `new`',
    'export function Todo() { return new.target === undefined; }',
  ],
  [
    'types of the browser’s',
    'export const keyOf = (event: KeyboardEvent) => event.key;\nexport const valueOf = (event: Event) => (event.target as HTMLInputElement).value;',
  ],
  [
    'a table written as it loads',
    "const LABELS: Record<string, string> = {};\nfor (const [id, label] of [['a', 'A']] as const) LABELS[id] = label;\nexport const labelOf = (id: string) => LABELS[id] ?? id;",
  ],
  [
    'a list’s objects written as it loads, by `forEach`',
    "const ROWS: { id: string; slug?: string }[] = [{ id: 'A' }];\nROWS.forEach((row) => { row.slug = row.id.toLowerCase(); });\nexport const slugs = () => ROWS.map((row) => row.slug);",
  ],
  [
    'a `let` given as it loads',
    "let label = 'a';\nif (label.length > 0) label = 'b';\nexport const shown = (text: string) => label + text;",
  ],
  [
    'an error of its own words',
    `export const said = () => new Error('Not read').message;\nexport function checked(text: string) { if (text === '') throw new RangeError(\`Empty: \${text}\`); return text; }`,
  ],
  [
    'a copy the platform makes',
    'export const copied = <T,>(value: T): T => globalThis.structuredClone(value);\nexport const bytes = (text: string) => new TextEncoder().encode(text).length;',
  ],
];

/**
 * What it takes where the analyses before it found it: what it knows to be alike, or leaves as a
 * doubt, and what code it does not follow does.
 */
const LOOSER: readonly (readonly [what: string, source: string])[] = [
  // A global of its own: a namespace that runs is the module's, no global (`globalNamed`).
  [
    'a namespace of its own',
    'export namespace ids { export const first = 1; }\nexport const of = ids.first;',
  ],
  // A callee's global is told by `globalOf` (`globalCallee`), a read's by `globalNamed`.
  [
    'a write by `Object.assign` where another scope declares `Object`: a callee’s global is told by `globalOf`',
    'const STATE = { n: 0 };\nfunction setup() { const Object = { assign: (a: unknown) => a }; return Object; }\nexport const bump = (n: number) => { Object.assign(STATE, { n }); return setup(); };',
  ],
  // Alike, or no such thing.
  [
    'a number of a written locale',
    "const YEN = new Intl.NumberFormat('ja-JP', { currency: 'JPY', style: 'currency' });\nexport const priceOf = (amount: number) => YEN.format(amount);",
  ],
  [
    'a day of a written locale and zone',
    "const DAY = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' });\nexport const dayOf = (at: number) => DAY.format(at);",
  ],
  [
    'functions named as a list’s',
    'const todos = { delete: (all: readonly string[], item: string) => all.filter((each) => each !== item) };\nexport const without = (all: readonly string[], item: string) => todos.delete(all, item);',
  ],
  [
    'a table written as it loads, by `forEach`',
    "const AT: Record<string, number> = {};\n['a', 'b'].forEach((id, at) => { AT[id] = at; });\nexport const placeOf = (id: string) => AT[id];",
  ],
  [
    'a function of another module’s named as a list’s',
    "import * as cart from './cart';\nexport const add = (id: string) => cart.add(id);",
  ],
  [
    'a function a tag takes',
    `const loud = (text: string) => text.toUpperCase();\nexport const line = (tag: (parts: TemplateStringsArray, by: unknown) => string) => tag\`a\${loud}\`;`,
  ],
  ['the name of a function it is given', 'export const nameOf = (run: () => void) => run.name;'],
  [
    'whether the platform copies',
    "export const copied = <T,>(value: T): T => (typeof structuredClone === 'function' ? structuredClone(value) : value);",
  ],
  [
    'whether there is what a page holds isolated alone',
    "export const isIsolated = () => typeof SharedArrayBuffer !== 'undefined';",
  ],
  [
    'whether the global object holds the platform’s copy',
    "export const has = 'structuredClone' in globalThis;",
  ],
  [
    'a file of parts it is given, spread',
    'export const file = (parts: [BlobPart[], string]) => new File(...parts);',
  ],
  [
    'a file of options it is given',
    'export const file = (options: FilePropertyBag) => new File([], "a.txt", options);',
  ],
  [
    'the language’s calendar',
    'export const dayOf = (text: string) => Temporal.PlainDate.from(text).toString();',
  ],
  // A doubt.
  [
    'a date of text it is given',
    'export const dayOf = (row: { createdAt: string }) => new Date(row.createdAt).toISOString();',
  ],
  [
    'a date of a sum',
    'export const later = (at: Date, days: number) => new Date(at.getTime() + days * 86_400_000);',
  ],
  ['the time of text it is given', 'export const at = (text: string) => Date.parse(text);'],
  [
    'a function of `Math` by a name it is given',
    "export const rounded = (n: number, by: 'ceil' | 'floor') => Math[by](n);",
  ],
  [
    'a function of `URL` by a name it is given, of text',
    "export const of = (by: 'canParse' | 'parse') => URL[by]('https://example.com/');",
  ],
  ['the words of an error it is given', 'export const said = (error: Error) => error.message;'],
  ['the frames of an error it makes', "export const at = () => new Error('here').stack;"],
  ['the frames of an error it is given', 'export const at = (error: Error) => error.stack;'],
  [
    'an error it is given, in a template',
    `export const said = (error: Error) => \`Not read: \${error}\`;`,
  ],
  [
    'the words a `catch` takes of an error by a pattern',
    'export function parsed(text: string): unknown { try { return JSON.parse(text); } catch ({ message }) { return message; } }',
  ],
  [
    'the words of what a promise is rejected with',
    'export const loaded = (run: Promise<string>) => run.catch((error: Error) => error.message);',
  ],
  ['a date it is given, as `String` writes it', 'export const said = (at: Date) => String(at);'],
  ['a request of a path', 'export const of = (path: string) => new Request(path);'],
  [
    'chance taken off its object',
    'const { random } = Math;\nexport const of = (n: number) => random() * n;',
  ],
  [
    'the clock of `Date` by another name',
    'const Clock = Date;\nexport const at = () => Clock.now();',
  ],
  [
    'a class that extends `Date`',
    'class Stamp extends Date {}\nexport const at = () => new Stamp().getTime();',
  ],
  [
    'a write by `Object.assign` by another name',
    'const STATE = { n: 0 };\nconst { assign } = Object;\nexport const bump = (n: number) => assign(STATE, { n });',
  ],
  [
    'line endings of the host',
    "export const file = (text: string) => new Blob([text], { endings: 'native' });",
  ],
  ['the boundary of a body of a form', 'export const body = () => new Response(new FormData());'],
  [
    'when an event it holds was made',
    "const EVENT = new Event('x');\nexport const at = () => EVENT.timeStamp;",
  ],
  [
    'a pattern of `y` of its own, a text matched by it',
    'const WORD = /a/y;\nexport const first = (text: string) => text.match(WORD);',
  ],
  [
    'a class taken off `Intl`',
    'const { NumberFormat } = Intl;\nexport const of = (n: number) => new NumberFormat().format(n);',
  ],
  // What a call writes.
  [
    'a `Map` handed to what writes it',
    'const CACHE = new Map<string, string>();\nfunction keep(cache: Map<string, string>, id: string) { cache.set(id, id); return id; }\nexport const of = (id: string) => keep(CACHE, id);',
  ],
  [
    'an object that counts by a method of its own that calls another',
    'const counter = { n: 0, step() { this.n += 1; }, bump() { this.step(); return this.n; } };\nexport const next = () => counter.bump();',
  ],
  [
    'an instance a static field of its class holds, that counts',
    'class Ids { static shared = new Ids(); n = 0; next() { this.n += 1; return this.n; } }\nexport const id = () => Ids.shared.next();',
  ],
  [
    'an instance of a class by another name, that counts',
    'class Ids { n = 0; next() { this.n += 1; return this.n; } }\nconst Made = Ids;\nconst ids = new Made();\nexport const id = () => ids.next();',
  ],
  [
    'an instance a function of its own makes, that counts',
    'class Ids { n = 0; next() { this.n += 1; return this.n; } }\nconst made = () => new Ids();\nconst ids = made();\nexport const id = () => ids.next();',
  ],
  [
    'an instance of a class a constant holds, that counts',
    'const Ids = class { n = 0; next() { this.n += 1; return this.n; } };\nconst ids = new Ids();\nexport const id = () => ids.next();',
  ],
  [
    'whether an input is frozen, by the test taken off `Object`',
    "const { isFrozen } = Object;\nexport const label = (items: readonly string[]) => (isFrozen(items) ? 'authority' : 'browser');",
  ],
  [
    'whether an input is frozen, asked of `Object` by another name',
    "const O = Object;\nexport const label = (items: readonly string[]) => (O.isFrozen(items) ? 'authority' : 'browser');",
  ],
  [
    'a property’s descriptor of an input',
    "export const writable = (item: { id: string }) => Object.getOwnPropertyDescriptor(item, 'id')?.writable === true;",
  ],
  [
    'a count a function closes over',
    'function counter() { let n = 0; return () => ++n; }\nexport const next = counter();',
  ],
  [
    'a function of an object of its own named as a query’s',
    'const html = { append: (a: string, b: string) => a + b };\nexport const joined = (a: string, b: string) => html.append(a, b);',
  ],
  [
    'a function of an object of its own named as an iterator’s',
    'const pager = { next: (page: number) => page + 1 };\nexport const nextPage = (page: number) => pager.next(page);',
  ],
  [
    'a number’s format given no number',
    "const YEN = new Intl.NumberFormat('ja-JP');\nexport const none = () => YEN.format();",
  ],
  ['an iterator', 'const IDS = [1, 2].values();\nexport const next = () => IDS.next().value;'],
  [
    'an instance of its own class, by a method of its own named as an iterator’s',
    'class Pager { next(page: number) { return page + 1; } }\nconst PAGER = new Pager();\nexport const nextPage = (page: number) => PAGER.next(page);',
  ],
  [
    'a query of an object of its own a spread may give another',
    'const EXTRA: { query?: URLSearchParams } = {};\nconst STATE = { query: new URLSearchParams(), ...EXTRA };\nexport function add(k: string, v: string) { STATE.query.append(k, v); return String(STATE.query); }',
  ],
  [
    'an object of its own beside a date, by a function of its own named as a date’s',
    'const STATE = { at: new Date(0), label: { setTime: (n: number) => n } };\nexport const of = (n: number) => STATE.label.setTime(n);',
  ],
  [
    'an object of its own in a list beside a query, by a function of its own named as a query’s',
    'const LIST = [new URLSearchParams(), { append: (k: string) => k }];\nexport const add = (k: string) => LIST[1]!.append(k, k);',
  ],
  [
    'a `let` of its own a loop’s head gives again',
    "let last = '';\nexport function lastOf(ids: readonly string[]) { for (last of ids) void 0; return last; }",
  ],
  [
    'a list of its own pushed by a method bound to it',
    'const SEEN: string[] = [];\nconst push = SEEN.push.bind(SEEN);\nexport const seen = (id: string) => push(id);',
  ],
  [
    'a buffer of its own transferred by options a name holds',
    "const BUFFER = new ArrayBuffer(8);\nexport function sent() { const options = { transfer: [BUFFER] }; structuredClone('x', options); return BUFFER.byteLength; }",
  ],
  [
    'a query of its own held by `let` and given another as it loads, appended',
    "let Q = new URLSearchParams();\nQ = new URLSearchParams('a=1');\nexport function add(k: string, v: string) { Q.append(k, v); return Q.toString(); }",
  ],
  [
    'a query of its own held by `let` and given another by a loop as it loads, appended',
    "let Q = new URLSearchParams();\nfor (Q of [new URLSearchParams('a=1')]) void Q;\nexport function add(k: string, v: string) { Q.append(k, v); }",
  ],
  [
    'the global object’s date format of a written locale and zone',
    "export const day = (at: number) => new globalThis.Intl.DateTimeFormat('ja-JP', { timeZone: 'UTC' }).format(at);",
  ],
  [
    'patterns made of each other, tested',
    'const A = new RegExp(B);\nconst B = new RegExp(A);\nexport const has = (s: string) => A.test(s);',
  ],
  [
    'a pattern of flags it computes, tested',
    "const WORD = new RegExp('a', 'g' + '');\nexport const has = (text: string) => WORD.test(text);",
  ],
];

/**
 * Statements of a server part that reads `defaults`, an import of a shared module's, and whether each
 * writes it where it stands.
 */
const STATEMENTS: readonly (readonly [written: boolean, statements: readonly string[]])[] = [
  [
    true,
    [
      'defaults.value = first;',
      'defaults.value ??= first;',
      'defaults.count++;',
      'delete defaults.value;',
      'defaults.rows[0].done = true;',
      'defaults.rows.push(first);',
      'const sorted = defaults.rows.sort((a, b) => a.n - b.n);',
      'defaults.by.set(first, first);',
      'Object.assign(defaults, { first });',
      '[defaults.value] = [first];',
      '({ value: defaults.value } = own);',
      '(defaults.rows ?? []).push(first);',
      '(first ? defaults.a : defaults.b).push(first);',
      'Array.prototype.push.call(defaults.rows, first);',
      '(defaults as { value: number }).value = first;',
      'own.rows.forEach((row) => { defaults.total += row.n; });',
      '(first, defaults.rows).push(first);',
      'defaults.at.setUTCDate(1);',
      "defaults.query.append('a', first);",
      'defaults.ids.next();',
      'for (defaults.value of [first]) void 0;',
      'for (defaults.value in own) void 0;',
      'for ([defaults.value] of [[first]]) void 0;',
      'for ({ a: defaults.value } of [own]) void 0;',
      'Object.freeze(defaults);',
      'Object.seal(defaults.rows);',
      'Object.preventExtensions(defaults.by);',
      'Reflect.preventExtensions(defaults.rows);',
      'structuredClone(first, { transfer: [defaults.buffer] });',
      'structuredClone(first, { transfer: [defaults.buffer as ArrayBuffer] });',
      'structuredClone(first, { transfer: [...defaults.buffers] });',
      'structuredClone(first, { ...{ transfer: [defaults.buffer] } });',
      "structuredClone(first, { 'transfer': [defaults.buffer] });",
      "postMessage(first, '*', [defaults.buffer]);",
      'new EventTarget().dispatchEvent(defaults.event);',
      // A method of an object of the module's named as an iterator's is read as one's.
      'const page = defaults.pager.next(first);',
      // Either answer of a choice, below a member too.
      '(own ?? defaults).nested.value = 1;',
      '(own ?? defaults).rows.length = 0;',
      'delete (own ?? defaults).rows[0];',
      'Object.assign((own ?? defaults).options, first);',
      '(own ?? defaults).at.setHours(0);',
      '(first ? own : defaults).rows.push(first);',
      '(own.rows ?? defaults.rows)[0].done = true;',
      '(first && defaults).rows.push(1);',
      '(own, defaults).rows.push(1);',
      '((own ?? defaults) as any).rows.push(1);',
      '(first ? (own ?? defaults) : own).value = 1;',
      'structuredClone(first, { transfer: [(own ?? defaults).buffer] });',
      // A function that writes what it is given first, or the receiver of `Reflect.set`, of a list written there too.
      'Atomics.store(defaults.view, 0, 1);',
      "Reflect.set(own, 'x', 1, defaults);",
      'Reflect.apply(Array.prototype.push, defaults.rows, [first]);',
      'Object.assign(...[defaults, first]);',
      'Object.assign(...[defaults.options, first]);',
      'Object.freeze(...[defaults]);',
      'Object.assign(...first, defaults);',
      'defaults.target.dispatchEvent(first);',
      // A buffer a method fills.
      'crypto.getRandomValues(defaults);',
      'globalThis.crypto.getRandomValues(defaults.bytes);',
      'new TextEncoder().encodeInto(first, defaults.bytes);',
      // A writer borrowed for it.
      'Date.prototype.setTime.call(defaults.at, 0);',
      'Reflect.apply(Date.prototype.setTime, defaults.at, [0]);',
      'Event.prototype.preventDefault.call(defaults.event);',
      'Date.prototype.setTime.apply(defaults.at, [0]);',
      // An element of what a spread gives first.
      'Object.freeze(...defaults.rows);',
    ],
  ],
  [
    false,
    [
      'const shown = defaults.value;',
      'const copy = structuredClone(defaults); copy.rows.push(first);',
      'const rows = [...defaults.rows].sort((a, b) => a.n - b.n);',
      'const sorted = defaults.rows.reduce((all, row) => [...all, row], []).sort((a, b) => a.n - b.n);',
      'const mine: number[] = []; (defaults.ready && mine).push(first);',
      '(defaults.ready && other.rows).push(first);',
      'let mine; mine = defaults.rows;',
      'own.value = defaults.value;',
      'own[defaults.key] = first;',
      'own.rows.push(defaults.value, ...defaults.rows);',
      'const next = helper(defaults, first);',
      'const merged = Object.assign({}, defaults, { first });',
      'const mine = defaults; mine.value = first;',
      'mine.sort((a, b) => defaults.order.indexOf(a) - defaults.order.indexOf(b));',
      'structuredClone(defaults, { transfer: [own.buffer] });',
      'Object.freeze({ ...defaults });',
      'Object.freeze([...defaults.rows]);',
      'Object.freeze(own, defaults);',
      'Object.freeze([defaults][0]);',
      'structuredClone(first, { other: [defaults.buffer] });',
      'port.postMessage(defaults.buffer, [own.buffer]);',
      'own.dispatchEvent(first, defaults.event);',
      'for (const value of defaults.rows) void value;',
      'for (own.value of defaults.rows) void 0;',
      'defaults.rows.reduce((all, row) => all, {}).x = 1;',
      '(own ?? []).push(defaults.value);',
      'Object.assign(...[first, defaults]);',
      "Reflect.set(own, 'x', defaults, own);",
      'Reflect.apply(Array.prototype.push, own.rows, [defaults]);',
      'Reflect.apply(Array.prototype.slice, defaults.rows, []);',
      'Atomics.load(defaults.view, 0);',
      'crypto.getRandomValues(new Uint8Array(defaults.bytes));',
      'new TextEncoder().encodeInto(defaults.text, own.bytes);',
      'const frozen = Object.isFrozen(defaults);',
      'const at = Date.prototype.getTime.call(defaults.at);',
      'const day = new Date(defaults.at); day.setTime(0);',
    ],
  ],
  [
    // Where the analyses before it found none.
    true,
    [
      'defaults.rows.find((row) => row.id === first)!.done = true;',
      'defaults.rows.at(-1)!.done = true;',
      'defaults.by.get(first)!.done = true;',
      'port.postMessage(first, [defaults.buffer]);',
      'port.postMessage(first, { transfer: [defaults.buffer] });',
      // What a reduction of no start answers is an element of what it is called on.
      'defaults.rows.reduce((all) => all).at.setTime(1);',
      'defaults.rows.reduceRight((all) => all).seen = true;',
      // A freeze of either of two, one a copy of the import's and one the module's own: the rule of what
      // a module keeps reads a freeze as a write of what it is handed, and here of the node, not of the import asked.
      'Object.freeze(first ? [...defaults.rows] : own);',
    ],
  ],
];

/**
 * The methods of the language's and the platform's classes that write what they are called on, of
 * those the rule of what a module keeps names none of: each is a write of an import's member.
 */
const WRITERS = [
  '__defineGetter__',
  '__defineSetter__',
  'abort',
  'addEventListener',
  'compile',
  'dispatchEvent',
  'enqueue',
  'getOrInsert',
  'getOrInsertComputed',
  'getReader',
  'getWriter',
  'grow',
  'initEvent',
  'pipeThrough',
  'pipeTo',
  'prepend',
  'preventDefault',
  'releaseLock',
  'removeEventListener',
  'resize',
  'stopImmediatePropagation',
  'stopPropagation',
  'tee',
  'transfer',
  'transferToFixedLength',
  'setDate',
  'setFullYear',
  'setHours',
  'setMilliseconds',
  'setMinutes',
  'setMonth',
  'setSeconds',
  'setTime',
  'setUTCDate',
  'setUTCFullYear',
  'setUTCHours',
  'setUTCMilliseconds',
  'setUTCMinutes',
  'setUTCMonth',
  'setUTCSeconds',
  'setYear',
  'append',
  'next',
  'return',
  'throw',
  'setBigInt64',
  'setBigUint64',
  'setFloat16',
  'setFloat32',
  'setFloat64',
  'setInt16',
  'setInt32',
  'setInt8',
  'setUint16',
  'setUint32',
  'setUint8',
] as const;

/** The functions of the language's that write what they are given first, of those the rule of what a module keeps names none of. */
const WRITING = [
  'Atomics.add',
  'Atomics.and',
  'Atomics.compareExchange',
  'Atomics.exchange',
  'Atomics.or',
  'Atomics.store',
  'Atomics.sub',
  'Atomics.xor',
  'Object.freeze',
  'Object.preventExtensions',
  'Object.seal',
  'Reflect.preventExtensions',
] as const;

describe('the closed rule of what makes a `shared` module answer otherwise', () => {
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

  /** What it says makes the module `source` answer otherwise. */
  function answerOf(source: string): string | undefined {
    using parsed = parseModule(api, 'row.ts', source);
    return closedUnsettled(parsed.sourceFile);
  }

  /** Whether each read of `defaults` in `statement`, of a module of `imported`, is written, in order. */
  function readsIn(
    statement: string,
    imported = '{ defaults }',
    name = 'lab.tsx',
  ): readonly boolean[] {
    const source = `import ${imported} from './defaults';\nexport async function Lab({ first }) { ${statement} }`;
    using parsed = parseModule(api, name, source);
    const found: boolean[] = [];
    const visit = (node: Node): void => {
      if (isIdentifier(node) && node.text === 'defaults') {
        found.push(closedIsWrittenAt(node));
      }
      node.forEachChild(visit);
    };
    for (const each of parsed.sourceFile.statements) {
      if (!isImportDeclaration(each)) {
        visit(each);
      }
    }

    expect(found).not.toHaveLength(0);

    return found;
  }

  it.each(FOUND)('finds %s', (_what, source, reason) => {
    expect(answerOf(source)).toBe(reason);
  });

  it.each(REWORDED)('finds, in words of its own, %s', (_what, source, reason) => {
    expect(answerOf(source)).toBe(reason);
  });

  it.each(STRICTER)('finds, where the analyses took it, %s', (_what, source, reason) => {
    expect(answerOf(source)).toBe(reason);
  });

  it.each(TAKEN)('takes %s', (_what, source) => {
    expect(answerOf(source)).toBeUndefined();
  });

  it.each(LOOSER)('takes, where the analyses found it, %s', (_what, source) => {
    expect(answerOf(source)).toBeUndefined();
  });

  it.each(
    STATEMENTS.flatMap(([written, statements]) =>
      statements.map((statement) => ({ statement, written })),
    ),
  )('reads whether `$statement` writes the import', ({ statement, written }) => {
    expect(readsIn(statement).some(Boolean)).toBe(written);
  });

  it('tells the read that is written from one beside it', () => {
    expect(readsIn('defaults.total = defaults.value;')).toStrictEqual([true, false]);
  });

  it('reads a write of the import past an assertion in angle brackets', () => {
    const [read] = readsIn('(<any>defaults.value) = first;', '{ defaults }', 'lab.ts');

    expect(read).toBe(true);
  });

  it.each(WRITERS)('reads `%s` called on a member of the import as a write of it', (name) => {
    expect(readsIn(`defaults.target.${name}(first);`)).toStrictEqual([true]);
  });

  it.each(WRITING)('reads `%s` given a member of the import first as a write of it', (name) => {
    expect(readsIn(`${name}(defaults.target, 0, 1);`)).toStrictEqual([true]);
  });

  it('reads a chain of names of the top level, each given the last, to a doubt', () => {
    const chain = Array.from(
      { length: 4000 },
      (_, at) => `const Q${String(at + 1)} = Q${String(at)};`,
    );
    const source = `const Q0 = new URLSearchParams();\n${chain.join('\n')}\nexport const add = (s: string) => { Q4000.append(s, s); };`;
    using parsed = parseModule(api, 'row.ts', source);

    expect(closedUnsettled(parsed.sourceFile)).toBeUndefined();
  });

  it('reads a chain of patterns, each made of the last, to its end', () => {
    const chain = Array.from(
      { length: 10_000 },
      (_, at) => `const R${String(at + 1)} = new RegExp(R${String(at)});`,
    );
    const source = `const R0 = /a/g;\n${chain.join('\n')}\nexport const has = (s: string) => R10000.test(s);`;
    using parsed = parseModule(api, 'row.ts', source);

    expect(closedUnsettled(parsed.sourceFile)).toBe(keeps('R10000'));
  });

  it(
    'reads an object of thousands of methods, each called, in time that grows as it does',
    { timeout: GROWTH.timeout },
    () => {
      const methods = Array.from(
        { length: GROWTH.methods },
        (_, at) => `  m${String(at)}() { return this.k + ${String(at)}; }`,
      );
      const callers = Array.from(
        { length: GROWTH.methods },
        (_, at) => `export const f${String(at)} = () => O.m${String(at)}();`,
      );
      const source = `const O = {\n  k: 1,\n${methods.join(',\n')}\n};\n${callers.join('\n')}`;
      using parsed = parseModule(api, 'row.ts', source);

      expect(closedUnsettled(parsed.sourceFile)).toBeUndefined();
    },
  );

  it(
    'reads a line of thousands of classes, each extending the last, in time that grows as it does',
    { timeout: GROWTH.timeout },
    () => {
      const classes = Array.from(
        { length: GROWTH.classes - 1 },
        (_, at) =>
          `class C${String(at + 1)} extends C${String(at)} { m${String(at + 1)}() { return ${String(at + 1)}; } }`,
      );
      const callers = Array.from(
        { length: GROWTH.classes },
        (_, at) =>
          `export const f${String(at)} = () => x.m${String((at % (GROWTH.classes - 1)) + 1)}();`,
      );
      const last = `C${String(GROWTH.classes - 1)}`;
      const source = `class C0 { n = 0; bump() { this.n += 1; return this.n; } }\n${classes.join('\n')}\nconst x = new ${last}();\n${callers.join('\n')}\nexport const g = () => x.bump();`;
      using parsed = parseModule(api, 'row.ts', source);

      expect(closedUnsettled(parsed.sourceFile)).toBe(keeps('x'));
    },
  );

  it('keeps of thousands of classes of one line, an instance of each asked, what grows as they do', () => {
    const classes = Array.from({ length: GROWTH.classes }, (_, at) => {
      const extended = at === 0 ? '' : ` extends C${String(at - 1)}`;
      return `class C${String(at)}${extended} { m${String(at)}() { return ${String(at)}; } }\nconst x${String(at)} = new C${String(at)}();`;
    });
    const callers = Array.from(
      { length: GROWTH.classes },
      (_, at) => `export const f${String(at)} = () => x${String(at)}.m${String(at)}();`,
    );
    const source = `${classes.join('\n')}\n${callers.join('\n')}`;
    using parsed = parseModule(api, 'row.ts', source);
    collectGarbage();
    const before = process.memoryUsage().heapUsed;
    const answer = closedUnsettled(parsed.sourceFile);
    collectGarbage();
    const kept = process.memoryUsage().heapUsed - before;

    expect(answer).toBeUndefined();
    expect(kept).toBeLessThan(GROWTH.kept);
  });

  it.each([
    ['itself', 'class A extends A { bump() { this.n += 1; } }\nconst x = new A();'],
    [
      'a class that extends it',
      'class A extends B { m() { return 0; } }\nclass B extends A { bump() { this.n += 1; } }\nconst x = new A();',
    ],
    [
      'a line that returns to itself',
      'class A extends B {}\nclass B extends C {}\nclass C extends A { bump() { this.n += 1; } }\nclass D extends A {}\nclass E extends D {}\nconst x = new E();',
    ],
  ])('reads each class of one that extends %s, to an end', (_what, held) => {
    using parsed = parseModule(api, 'row.ts', `${held}\nexport const f = () => x.bump();`);
    using other = parseModule(api, 'row.ts', `${held}\nexport const f = () => x.none();`);

    expect(closedUnsettled(parsed.sourceFile)).toBe(keeps('x'));
    expect(closedUnsettled(other.sourceFile)).toBeUndefined();
  });

  it('reads each of many members of the import a pattern gives, in no time', () => {
    const targets = Array.from({ length: 600 }, (_, at) => `defaults.k${String(at)}`);
    const found = readsIn(`[${targets.join(', ')}] = first;`);

    expect(found.filter(Boolean)).toHaveLength(600);
  });

  it('takes a call of a function of a module imported whole, whatever its name', () => {
    const called = readsIn(
      'defaults.add(first); defaults.next(); defaults.setTime(first); Object.freeze(defaults); defaults.rows.push(first); defaults.at.setTime(first);',
      '* as defaults',
    );

    // But a freeze of the whole, which the rule of what a module keeps reads as a write of what it is handed.
    expect(called).toStrictEqual([false, false, false, true, true, true]);
  });
});
