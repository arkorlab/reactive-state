import { type CallExpression, isNumericLiteral, SyntaxKind } from 'typescript/ast';

import { insideOf } from './uses.ts';

/**
 * The lists the closed rule of what a module keeps between calls reads the code by
 * (`closed-kept-declared.ts`): the methods of the language's, by what each answers of what it is
 * called on, those that change it, and those that hand a function each element, and where; the
 * functions and the classes of the language's and the platform's that only read what they are
 * handed; React's hooks, by what each answers of what it is handed; the functions of libraries whose
 * answer holds no data of the application's; and the methods of Drizzle's builders that change the
 * value they are called on. A method named as a list's, a `Map`'s, a `Set`'s, text's, a number's, a
 * date's or a pattern's is read as the language's on any value, as the checks here read one (the
 * package's notes, "How the checks read code"). What no list names keeps what it is handed, or is
 * called on. A name that does what no other does — `concat`, `Object.assign`, a promise's `then` —
 * is named where it is read (`closed-part-methods.ts`, `closed-part-calls.ts`); of what a value
 * carries (`closed-kept-carried.ts`), the operators that answer an operand, and what a promise's
 * methods and the language's functions of promises hand and answer, are here too.
 */

/** The methods of a list, a `Map`, a `Set`, a `WeakMap` and a `WeakSet` that change what they are called on. */
export const CHANGING: ReadonlySet<string> = new Set([
  'add',
  'clear',
  'copyWithin',
  'delete',
  'fill',
  'pop',
  'push',
  'reverse',
  'set',
  'shift',
  'sort',
  'splice',
  'unshift',
]);

/**
 * What a method answers of what it is called on: an element of it, or a value it holds by a key
 * (`element`); itself (`same`); a list of its elements, or of its keys (`copy`); a list of its
 * elements as many levels down as the call says (`unnested`, `flat`); what the function it is handed
 * answers, each in a list (`mapped`) or each list's elements (`flattened`); what a reduction answers
 * (`reduced`); none of it, but text, a number, a date or a truth (`none`).
 */
type Answer =
  | 'copy'
  | 'element'
  | 'flattened'
  | 'mapped'
  | 'none'
  | 'reduced'
  | 'same'
  | 'unnested';

/** The methods of the language's, by what each answers of what it is called on: each once. */
const ANSWERING: Readonly<Record<Answer, readonly string[]>> = {
  copy: [
    'concat',
    'entries',
    'filter',
    'keys',
    'slice',
    'splice',
    'toReversed',
    'toSorted',
    'toSpliced',
    'values',
    'with',
  ],
  element: ['at', 'find', 'findLast', 'get', 'pop', 'shift'],
  flattened: ['flatMap'],
  mapped: ['map'],
  none: [
    'charAt',
    'charCodeAt',
    'clear',
    'codePointAt',
    'delete',
    'endsWith',
    'every',
    'findIndex',
    'findLastIndex',
    'forEach',
    'getDate',
    'getDay',
    'getFullYear',
    'getHours',
    'getMilliseconds',
    'getMinutes',
    'getMonth',
    'getSeconds',
    'getTime',
    'getTimezoneOffset',
    'getUTCDate',
    'getUTCDay',
    'getUTCFullYear',
    'getUTCHours',
    'getUTCMilliseconds',
    'getUTCMinutes',
    'getUTCMonth',
    'getUTCSeconds',
    'has',
    'hasOwnProperty',
    'includes',
    'indexOf',
    'isPrototypeOf',
    'isWellFormed',
    'join',
    'lastIndexOf',
    'localeCompare',
    'match',
    'matchAll',
    'normalize',
    'padEnd',
    'padStart',
    'propertyIsEnumerable',
    'push',
    'repeat',
    'replace',
    'replaceAll',
    'search',
    'some',
    'split',
    'startsWith',
    'substring',
    'toDateString',
    'toExponential',
    'toFixed',
    'toISOString',
    'toJSON',
    'toLocaleDateString',
    'toLocaleLowerCase',
    'toLocaleString',
    'toLocaleTimeString',
    'toLocaleUpperCase',
    'toLowerCase',
    'toPrecision',
    'toString',
    'toTimeString',
    'toUpperCase',
    'toUTCString',
    'toWellFormed',
    'trim',
    'trimEnd',
    'trimStart',
    'unshift',
  ],
  reduced: ['reduce', 'reduceRight'],
  same: ['add', 'copyWithin', 'fill', 'reverse', 'set', 'sort', 'valueOf'],
  unnested: ['flat'],
};

/**
 * How many levels down `flat` takes the elements of what it is called on, as `call` writes it: one
 * of none written, the number a literal writes, and every level of any other — `Infinity`, a value
 * the code does not show.
 */
export function flatLevels(call: CallExpression): number {
  const [given] = call.arguments;
  if (given === undefined) {
    return 1;
  }
  const value = insideOf(given);
  const levels = isNumericLiteral(value) ? Math.trunc(Number(value.text)) : Infinity;
  return Number.isNaN(levels) ? Infinity : levels;
}

/** What each method of the language's answers of what it is called on, by name (`ANSWERING`). */
export const ANSWERS: ReadonlyMap<string, Answer> = new Map(
  Object.entries(ANSWERING).flatMap(([answer, names]) =>
    names.map((name): [string, Answer] => [name, answer as Answer]),
  ),
);

/** Of those, the ones every object has, `Object.prototype`'s: an object written answers no other. */
export const OBJECT_METHODS: ReadonlySet<string> = new Set([
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'toString',
  'valueOf',
]);

/**
 * Where a method that hands a function what a list holds hands it each element, and the list itself:
 * a list's methods that call it of each element, the place third, the list fourth of `reduce`'s,
 * whose first is what it answers so far; a comparison's two elements; and `forEach`, a list's, a
 * `Map`'s and a `Set`'s alike, of a value first, then its index, its key or the value again.
 */
interface Handing {
  /** The places of the function's parameters that take an element. */
  readonly elements: readonly number[];
  /** The place of the parameter that takes the list itself, where one does. */
  readonly list?: number;
  /** Whether the first parameter takes what the call answers so far, of its second argument. */
  readonly accumulates?: true;
}

/** The places `Handing` names past the first two. */
const PLACES = { listed: 2, reduced: 3 } as const;

/** Of a list's element. */
const EACH: Handing = { elements: [0], list: PLACES.listed };

/** Of what a reduction answers so far, and of an element. */
const REDUCED: Handing = { accumulates: true, elements: [1], list: PLACES.reduced };

/** Of two elements compared. */
const COMPARED: Handing = { elements: [0, 1] };

/**
 * Of `forEach`'s value and what it hands second, which the method's name does not tell apart: a
 * `Map`'s key, a `Set`'s value again, a list's index — a number, read as an element too.
 */
const KEYED: Handing = { elements: [0, 1], list: PLACES.listed };

/** The methods that hand a function each element of what they are called on, by name. */
export const ITERATING: ReadonlyMap<string, Handing> = new Map([
  ['every', EACH],
  ['filter', EACH],
  ['find', EACH],
  ['findIndex', EACH],
  ['findLast', EACH],
  ['findLastIndex', EACH],
  ['flatMap', EACH],
  ['forEach', KEYED],
  ['map', EACH],
  ['reduce', REDUCED],
  ['reduceRight', REDUCED],
  ['some', EACH],
  ['sort', COMPARED],
  ['toSorted', COMPARED],
]);

/**
 * The language's functions that write the value they are given first: what they define, assign or
 * delete on it, or its prototype.
 */
export const WRITING_FUNCTIONS: ReadonlySet<string> = new Set([
  'Object.assign',
  'Object.defineProperties',
  'Object.defineProperty',
  'Object.freeze',
  'Object.preventExtensions',
  'Object.seal',
  'Object.setPrototypeOf',
  'Reflect.defineProperty',
  'Reflect.deleteProperty',
  'Reflect.preventExtensions',
  'Reflect.set',
  'Reflect.setPrototypeOf',
]);

/** Of those, the ones that answer the value they write, `Object`'s: `Reflect`'s answer whether they wrote it. */
export const ANSWERING_WRITES: ReadonlySet<string> = new Set(
  [...WRITING_FUNCTIONS].filter((name) => name.startsWith('Object.')),
);

/** Of those, the ones that write one member of it, of the key they are given second. */
export const KEYED_WRITES: ReadonlySet<string> = new Set([
  'Object.defineProperty',
  'Reflect.defineProperty',
  'Reflect.deleteProperty',
  'Reflect.set',
]);

/**
 * The language's and the platform's functions that only read what they are handed, and answer none of
 * it, by their name: called, or handed by it to a list's method, `filter(Boolean)`.
 */
export const READERS: ReadonlySet<string> = new Set([
  'Array.isArray',
  'BigInt',
  'Boolean',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'fetch',
  'JSON.stringify',
  'Number',
  'Object.getOwnPropertyNames',
  'Object.hasOwn',
  'Object.is',
  'Object.keys',
  'parseFloat',
  'parseInt',
  'Response.json',
  'String',
  'structuredClone',
  'Symbol',
]);

/** Of those, the ones that answer a list of text made anew. */
export const LISTS: ReadonlySet<string> = new Set(['Object.getOwnPropertyNames', 'Object.keys']);

/** Of those, the ones that answer an object of their own; any other but `LISTS` answers a primitive. */
export const OBJECTS: ReadonlySet<string> = new Set(['fetch', 'Response.json', 'structuredClone']);

/** Of those, the ones that call or take what they are given second, where it is no list of keys. */
export const HOOKED_READERS: ReadonlySet<string> = new Set(['JSON.stringify', 'structuredClone']);

/** The namespaces of the language's and the platform's every function of which reads alone, and answers a primitive. */
export const READING_NAMESPACES: ReadonlySet<string> = new Set([
  'console',
  'Date',
  'Math',
  'Number',
  'String',
  'Symbol',
]);

/**
 * The language's functions handed a list of what they settle to, or to a list of — fail closed, both
 * — which `await` and a promise's methods hand on: `Promise.race([viewerName])`.
 */
export const BATCHING: ReadonlySet<string> = new Set([
  'Promise.all',
  'Promise.allSettled',
  'Promise.any',
  'Promise.race',
]);

/**
 * The language's functions that answer a promise of what they are handed first, which `await` and a
 * promise's methods hand on: `Promise.resolve(viewerName)`, and `Promise.reject(viewerName)`, whose
 * `catch` is handed it; and of what the list they are handed holds (`BATCHING`),
 * `Promise.all([viewerName])`.
 */
export const RESOLVING: ReadonlySet<string> = new Set([
  ...BATCHING,
  'Promise.reject',
  'Promise.resolve',
]);

/**
 * The language's collections made of a list they are handed, which hold each of it, of a `Map` each
 * entry's key and value: `new Set([viewerName])`, `new Map([['a', viewerName]])`.
 */
export const COLLECTING: ReadonlySet<string> = new Set(['Map', 'Set']);

/** The language's functions that answer a list of the members of what they are handed first. */
export const COPYING_FUNCTIONS: ReadonlySet<string> = new Set([
  'Array.from',
  'Object.entries',
  'Object.values',
]);

/** The globals that call a function written in place they are handed, once or more, after the module loads. */
export const TIMERS: ReadonlySet<string> = new Set([
  'queueMicrotask',
  'requestAnimationFrame',
  'requestIdleCallback',
  'setImmediate',
  'setInterval',
  'setTimeout',
]);

/** The methods of a promise that hand a function what it settles to, or why it fails, and answer a promise. */
export const SETTLING: ReadonlySet<string> = new Set(['catch', 'finally', 'then']);

/**
 * Of the timers, where the arguments they hand the function they are handed first begin:
 * `setTimeout(fn, delay, ...handed)`. The others hand it none of the caller's.
 */
export const TIMER_HANDS: ReadonlyMap<string, number> = new Map([
  ['setImmediate', 1],
  ['setInterval', 2],
  ['setTimeout', 2],
]);

/** The methods of a list that call the function they are handed first of what they are handed second, its `this`. */
export const THIS_TAKING: ReadonlySet<string> = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'map',
  'some',
]);

/**
 * The operators that answer either operand — `||`, `&&`, `??`, and the assignments of each,
 * `local ??= CACHE` — or the right one: `=` and `,`.
 */
export const ANSWERING_OPERAND: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.CommaToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** A place in a value: each of a list, each member of an object, or the second of a pair. */
type Place = 'each' | 'member' | 'second';

/** What a function of the language's answers of what it is handed first. */
export interface Answering {
  /** The places within it of what it answers of it, each within the last: of none, it itself. */
  readonly from: readonly Place[];
  /** The places it puts that at in what it answers, each within the last. */
  readonly to: readonly Place[];
  /** Whether it hands each of it to the function it is given second. */
  readonly hands?: true;
}

/** The language's functions that answer what they are handed first, itself or settled, or what it holds. */
export const ANSWERING_FUNCTIONS: ReadonlyMap<string, Answering> = new Map<string, Answering>([
  ['Array.from', { from: ['each'], hands: true, to: ['each'] }],
  ['Map.groupBy', { from: ['each'], hands: true, to: ['each', 'second', 'each'] }],
  ['Object.entries', { from: ['member'], to: ['each', 'second'] }],
  ['Object.freeze', { from: [], to: [] }],
  ['Object.fromEntries', { from: ['each', 'second'], to: ['member'] }],
  ['Object.groupBy', { from: ['each'], hands: true, to: ['member', 'each'] }],
  ['Object.values', { from: ['member'], to: ['each'] }],
  ['Promise.all', { from: [], to: [] }],
  ['Promise.resolve', { from: [], to: [] }],
]);

/** The platform's classes that only read what they are made of. */
export const READING_CLASSES: ReadonlySet<string> = new Set([
  'Date',
  'Headers',
  'RegExp',
  'Request',
  'Response',
  'URL',
  'URLSearchParams',
]);

/**
 * The classes whose instances hold nothing of the application's, whatever they are made of, and
 * whether code may change one in place: a pattern, as its flags say (`flagsOf`, `closed-whole.ts`).
 */
export const BARE_CLASSES: ReadonlyMap<string, boolean> = new Map([
  ['Date', true],
  ['RegExp', false],
  ['TextEncoder', false],
  ['URL', true],
]);

/** The classes of `Intl`'s whose instances nothing the language has changes, once they are made. */
export const FORMATS: ReadonlySet<string> = new Set([
  'Collator',
  'DateTimeFormat',
  'DisplayNames',
  'DurationFormat',
  'ListFormat',
  'NumberFormat',
  'PluralRules',
  'RelativeTimeFormat',
  'Segmenter',
]);

/** The methods of any value that only compare what they are handed, or read it as a language's form. */
export const SEEKING: ReadonlySet<string> = new Set([
  'has',
  'includes',
  'indexOf',
  'lastIndexOf',
  'localeCompare',
  'toLocaleDateString',
  'toLocaleString',
  'toLocaleTimeString',
]);

/** The methods of text that start the pattern they are handed anew, of the flag `g`. */
export const MATCHING: ReadonlySet<string> = new Set([
  'match',
  'matchAll',
  'replace',
  'replaceAll',
  'search',
  'split',
]);

/** What a hook of React's answers of what it is handed, or of what a function it is handed answers. */
interface Hook {
  /** The place of the argument it answers. */
  readonly handed?: number;
  /** The places of the functions whose answer it answers. */
  readonly answers?: readonly number[];
  /** The place of the function it hands that argument, to start of what it answers. */
  readonly hands?: number;
  /** Where what it answers holds it, `0` of `[state, setState]`; itself, where none is. */
  readonly at?: string;
}

/** React's hooks that answer what they are handed, by name. */
export const HOOKS: ReadonlyMap<string, Hook> = new Map<string, Hook>([
  ['use', { handed: 0 }],
  ['useActionState', { at: '0', handed: 1 }],
  ['useContext', { handed: 0 }],
  ['useDeferredValue', { handed: 0 }],
  ['useMemo', { answers: [0] }],
  ['useOptimistic', { at: '0', handed: 0 }],
  ['useReducer', { at: '0', handed: 1, hands: 2 }],
  ['useRef', { at: 'current', handed: 0 }],
  ['useState', { answers: [0], at: '0', handed: 0 }],
  ['useSyncExternalStore', { answers: [1, 2] }],
]);

/**
 * By the package's module, the exports whose call answers none of the application's data, but a
 * font's names, a component or a function that holds none: `every` of a module's.
 */
export const MAKERS: ReadonlyMap<string, ReadonlySet<string> | 'every'> = new Map<
  string,
  ReadonlySet<string> | 'every'
>([
  ['next/dynamic', new Set(['default'])],
  ['next/font/google', 'every'],
  ['next/font/local', new Set(['default'])],
  ['react', new Set(['cache', 'createContext', 'forwardRef', 'lazy', 'memo'])],
]);

/** Of those, by the package's module, the one that renders a component of what a function answers. */
export const LOADERS: ReadonlyMap<string, string> = new Map([
  ['next/dynamic', 'default'],
  ['react', 'lazy'],
]);

/**
 * The members of a font of `next/font` that are text or a number: its classes' names, and what its
 * `style` holds, `inter.style.fontFamily`; not `style` itself, an object.
 */
export const FONT_NAMES: ReadonlySet<string> = new Set([
  'className',
  'fontFamily',
  'fontStyle',
  'fontWeight',
  'variable',
]);

/** React's hooks handed a list of what their callback depends on, which they only compare, second. */
export const DEPENDING_HOOKS: ReadonlySet<string> = new Set([
  'useCallback',
  'useEffect',
  'useInsertionEffect',
  'useLayoutEffect',
  'useMemo',
]);

/** React's hook handed its list of what its callback depends on third. */
export const DEPENDING_THIRD: ReadonlySet<string> = new Set(['useImperativeHandle']);

/**
 * The methods of Drizzle's builders that change the value they are called on (`drizzle-orm`'s
 * `SQL`, its columns' builders): a fragment's decoder, chunks and inlining, a column's options.
 */
export const DRIZZLE_CHANGING: ReadonlySet<string> = new Set([
  '$default',
  '$defaultFn',
  '$onUpdate',
  '$onUpdateFn',
  'append',
  'default',
  'generatedAlwaysAs',
  'inlineParams',
  'mapWith',
  'notNull',
  'primaryKey',
  'references',
  'setName',
  'unique',
]);
