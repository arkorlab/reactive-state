/**
 * What a module drawn at random is made of (`drawn-modules.ts`): the constants a module holds, the
 * ways code carries a value on, names it, holds it in another constant, goes over a list, changes a
 * value in place, hands it on and reads it, each a text with a place for what it is of — `@` the
 * value, `%` a name or a member's, `$` a value written anew, `#` what is done of each, `&` another
 * value of the same kind — and what each answers is, as far as what may be read of it (`Shape`).
 */

/**
 * What a value is, as far as what may be read of it: `text` of anything code changes nothing in, and
 * `method` of a function that changes the object it is called of.
 */
export type Shape =
  | { readonly is: 'list' | 'map' | 'pair' | 'set'; readonly of: Shape }
  | { readonly is: 'date' | 'method' | 'text' }
  | { readonly is: 'object'; readonly members: Readonly<Record<string, Shape>> };

/** What code makes of a value, `@`, by what the value holds: what that is. */
type Template = readonly [code: string, answers: (of: Shape) => Shape];

const TEXT: Shape = { is: 'text' };

const METHOD: Shape = { is: 'method' };

export function objectOf(members: Readonly<Record<string, Shape>>): Shape {
  return { is: 'object', members };
}

function listOf(of: Shape): Shape {
  return { is: 'list', of };
}

function mapOf(of: Shape): Shape {
  return { is: 'map', of };
}

function pairOf(of: Shape): Shape {
  return { is: 'pair', of };
}

function setOf(of: Shape): Shape {
  return { is: 'set', of };
}

/** `codes`, each of which answers what `answers` says. */
function each(codes: readonly string[], answers: (of: Shape) => Shape): readonly Template[] {
  return codes.map((code): Template => [code, answers]);
}

const ENTRY = objectOf({ label: TEXT, list: listOf(TEXT), n: TEXT });
const ITEM = objectOf({ id: TEXT, n: TEXT, tags: listOf(TEXT) });

/** A constant: its name, how its module declares it, and fills it as it loads, and what it is then. */
type Constant = readonly [name: string, declared: string, shape: Shape];

/** The constants drawn of, whose uses the rule follows. */
export const CONSTANTS: readonly Constant[] = [
  ['ALL', 'const ALL = []; ALL.push({ id: "a", n: 0, tags: ["x"] });', listOf(ITEM)],
  [
    'BY',
    'const BY = new Map([["a", { label: "A", list: [1], n: 0 }], ["b", { label: "B", list: [2], n: 0 }]]);',
    mapOf(ENTRY),
  ],
  [
    'CATALOG',
    'const CATALOG = { items: ["a"], n: 0 }; CATALOG.search = function (each) { this.items.push(each); };',
    objectOf({ items: listOf(TEXT), n: TEXT, search: METHOD }),
  ],
  [
    'COPIED',
    'const COPIED = Object.assign({}, { a: { label: "A", list: [1], n: 0 } }, { b: { label: "B", list: [2], n: 0 } });',
    objectOf({ a: ENTRY, b: ENTRY }),
  ],
  [
    'DEFAULTS',
    'const DEFAULTS = { n: 10, tags: ["open"] };',
    objectOf({ n: TEXT, tags: listOf(TEXT) }),
  ],
  ['GRID', 'const GRID = [[1, 2], [3, 4]];', listOf(listOf(TEXT))],
  [
    'INDEX',
    'const INDEX = {}; for (const key of ["a", "b"]) { INDEX[key] = { label: key, list: [1], n: 0 }; }',
    objectOf({ a: ENTRY, b: ENTRY }),
  ],
  [
    'ITEMS',
    'const ITEMS = [{ id: "a", n: 0, tags: ["x"] }, { id: "b", n: 1, tags: ["y"] }];',
    listOf(ITEM),
  ],
  [
    'LABELS',
    'const { LABELS } = { LABELS: { a: "Open", b: "Done" } };',
    objectOf({ a: TEXT, b: TEXT }),
  ],
  ['NAMES', 'const [NAMES] = [["b", "a"]];', listOf(TEXT)],
  // What the language's own functions make there, as the module loads.
  ['AT', 'const AT = new Date("2026-01-01");', { is: 'date' }],
  ['KEYS', 'const KEYS = Object.keys({ a: 1, b: 2 }).sort();', listOf(TEXT)],
  ['SEEN', 'const SEEN = new Set("a,b".split(","));', setOf(TEXT)],
  ['ROLES', 'const ROLES = new Set(["a", "b"]);', setOf(TEXT)],
  [
    'TABLE',
    'const TABLE = { a: { label: "A", list: [1], n: 0 }, b: { label: "B", list: [2], n: 0 } };',
    objectOf({ a: ENTRY, b: ENTRY }),
  ],
];

/**
 * Those that are state as their module declares them, drawn now and then: of another module's
 * function that changes the object it is called of, at `^` (`WAYS`); a function and a class that
 * hold values by their members, given them as the module loads, by its own code or by a function of
 * its own it is handed to — within a loop, another name of its each too, or a function written in
 * place that the language calls then or once after, of each of a list, of what a promise settles to
 * or of a promise's executor, or handed through what a function of its own answers, of a parameter's
 * default too — and a class whose static method keeps a value by `this`.
 */
export const STORES: readonly Constant[] = [
  [
    'CART',
    'const CART = { items: ["a"], n: 0, ^ };',
    objectOf({ add: METHOD, items: listOf(TEXT), n: TEXT }),
  ],
  [
    'KEEPS',
    'function KEEPS() {} KEEPS.a = { label: "A", list: [1], n: 0 }; KEEPS.b = { label: "B", list: [2], n: 0 };',
    objectOf({ a: ENTRY, b: ENTRY }),
  ],
  [
    'Store',
    'class Store {} Object.assign(Store, { items: [{ id: "a", n: 0, tags: ["x"] }], n: 0 });',
    objectOf({ items: listOf(ITEM), n: TEXT }),
  ],
  [
    'GIVEN',
    'function GIVEN() {} function giveTo(target) { target.a = { label: "A", list: [1], n: 0 }; target.b = { label: "B", list: [2], n: 0 }; } giveTo(GIVEN);',
    objectOf({ a: ENTRY, b: ENTRY }),
  ],
  [
    'Registry',
    'class Registry { static remember(each) { (this.seen ??= []).push(each); } }',
    objectOf({ remember: METHOD }),
  ],
  [
    'LISTED',
    'function LISTED() {} function giveEach(fns) { for (const fn of fns) { fn.a = { label: "A", list: [1], n: 0 }; } } giveEach([LISTED]);',
    objectOf({ a: ENTRY }),
  ],
  [
    'ITERATED',
    'function ITERATED() {} function giveOne(fn) { fn.b = { label: "B", list: [2], n: 0 }; } const ALL_ITERATED = [ITERATED]; ALL_ITERATED.forEach(giveOne);',
    objectOf({ b: ENTRY }),
  ],
  [
    'TABLED',
    'const TABLED = { a: () => 0 }; function giveAll(fn) { Object.assign(fn, { label: "A", list: [1], n: 0 }); } Object.values(TABLED).forEach(giveAll);',
    objectOf({ a: ENTRY }),
  ],
  [
    'LOOPED',
    'function LOOPED() {} for (const fn of [LOOPED]) { fn.a = { label: "A", list: [1], n: 0 }; }',
    objectOf({ a: ENTRY }),
  ],
  [
    'CALLED',
    'function CALLED() {} new Set([CALLED]).forEach((fn) => { fn.b = { label: "B", list: [2], n: 0 }; });',
    objectOf({ b: ENTRY }),
  ],
  [
    'HANDED',
    'function HANDED() {} function giveA(fn) { fn.a = { label: "A", list: [1], n: 0 }; } const ALL_HANDED = [HANDED]; ALL_HANDED.forEach((fn) => giveA(fn));',
    objectOf({ a: ENTRY }),
  ],
  [
    'SETTLES',
    'function SETTLES() {} Promise.resolve(SETTLES).then((fn) => { fn.b = { label: "B", list: [2], n: 0 }; }).catch(() => undefined);',
    objectOf({ b: ENTRY }),
  ],
  [
    'PASSED',
    'function PASSED() {} function pass(fn) { return fn; } function giveP(fn) { fn.a = { label: "A", list: [1], n: 0 }; } giveP(pass(PASSED));',
    objectOf({ a: ENTRY }),
  ],
  [
    'MAPPED',
    'function MAPPED() {} function sameOf(fn) { return fn; } function giveEachOf(fns) { for (const fn of fns) { fn.b = { label: "B", list: [2], n: 0 }; } } giveEachOf([MAPPED].map(sameOf));',
    objectOf({ b: ENTRY }),
  ],
  [
    'READIED',
    'function READIED() {} function onReady(make) { make().a = { label: "A", list: [1], n: 0 }; } onReady(() => READIED);',
    objectOf({ a: ENTRY }),
  ],
  [
    'DEFAULTED',
    'function DEFAULTED() {} function pickD(fn = DEFAULTED) { return fn; } function giveD(fn) { fn.b = { label: "B", list: [2], n: 0 }; } giveD(pickD());',
    objectOf({ b: ENTRY }),
  ],
  [
    'EXECUTED',
    'function EXECUTED() {} function giveE(fn) { fn.a = { label: "A", list: [1], n: 0 }; } new Promise((resolve) => { giveE(EXECUTED); resolve(); });',
    objectOf({ a: ENTRY }),
  ],
  [
    'ALIASED',
    'function ALIASED() {} for (const fn of [ALIASED]) { const each = fn; each.b = { label: "B", list: [2], n: 0 }; }',
    objectOf({ b: ENTRY }),
  ],
];

/** A function that changes the object it is called of, as another module writes it. */
const ADDS = '(each) { this.items.push(each); }';

/** How a module takes a function of another: by its import, as a member of an object, of which modules. */
interface Way {
  readonly imports: string;
  readonly member: string;
  readonly modules: Readonly<Record<string, string>>;
}

/**
 * The ways a module takes a function of another that changes the object it is called of, whatever way
 * that one exports it: what `CART` holds at `^`.
 */
export const WAYS: readonly Way[] = [
  {
    imports: "import { add } from './add';",
    member: 'add',
    modules: { 'add.ts': `export function add${ADDS}` },
  },
  {
    imports: "import { add } from './barrel';",
    member: 'add',
    modules: {
      'add.ts': `export const add = function ${ADDS};`,
      'barrel.ts': "export * from './add';",
    },
  },
  {
    imports: "import add from './add';",
    member: 'add',
    modules: { 'add.ts': `export default function add${ADDS}` },
  },
  {
    imports: "import add from './add';",
    member: 'add',
    modules: { 'add.ts': `export default function ${ADDS}` },
  },
  {
    imports: "import add from './add';",
    member: 'add',
    modules: { 'add.ts': `export default (function ${ADDS});` },
  },
  {
    imports: "import * as methods from './add';",
    member: 'add: methods.add',
    modules: { 'add.ts': `export function add${ADDS}` },
  },
  {
    imports: "import * as methods from './add';",
    member: '...methods',
    modules: { 'add.ts': `export function add${ADDS}` },
  },
  {
    imports: "import { methods } from './barrel';",
    member: '...methods',
    modules: {
      'add.ts': `export function add${ADDS}`,
      'barrel.ts': "export * as methods from './add';",
    },
  },
  {
    imports: "import { Cart } from './add';",
    member: 'add: Cart.prototype.add',
    modules: { 'add.ts': `export class Cart { add${ADDS} }` },
  },
];

/** What those ways take, as a module that runs holds it, whichever is drawn. */
export const TAKEN = `function add${ADDS}\nconst methods = { add };\nclass Cart { add${ADDS} }\n`;

/** What answers the value itself, by another way. */
export const SAME: readonly string[] = [
  '@.valueOf()',
  '({ current: @ }).current',
  '[@][0]',
  '(on ? @ : @)',
  '(none ?? @)',
  '(none || @)',
  '(@ ?? none)',
  '(@ || none)',
  '(on && @)',
  '(0, @)',
  '(() => @)()',
  '((given = @) => given)()',
  '[[@]].flat()[0]',
  '[0].map(() => @)[0]',
  '[1].reduce((all) => all, @)',
  'new Map([["k", @]]).get("k")',
  '[...new Set([@])][0]',
  'Object.values({ one: @ })[0]',
  'Object.entries({ one: @ })[0][1]',
  'Object.assign({}, { one: @ }).one',
  '({ ...{ one: @ } }).one',
  'Object.freeze([@])[0]',
  'useRef(@).current',
  'useState(@)[0]',
  'useState(() => @)[0]',
  'useReducer(none, @)[0]',
  'useMemo(() => @, [])',
  'useDeferredValue(@)',
  'useSyncExternalStore(none, () => @)',
];

/** What answers the value itself once a promise of it settles, where the function may wait. */
export const SETTLED: readonly string[] = [
  '(await @)',
  '(await Promise.resolve(@))',
  '(await Promise.resolve(@).then())',
  '(await Promise.resolve(@).then((each) => each))',
  '(await Promise.resolve().then(() => @))',
  '(await Promise.reject(none).catch(() => @))',
  '(await Promise.all([@]))[0]',
  '(await Promise.race([@]))',
  '(await Promise.any([@]))',
  '(await Promise.reject(@).catch((each) => each))',
  '(await Promise.reject(@).then(undefined, (each) => each))',
  '(await Promise.resolve(@).then((each) => each).then((each) => each))',
  '(await (async () => @)())',
];

/** What code answers of a value by what it is, an object's apart (`OF_OBJECT`). */
export const OF: Readonly<Record<Exclude<Shape['is'], 'object'>, readonly Template[]>> = {
  list: [
    ...each(
      [
        '@[0]',
        '@.at(-1)',
        '@.find(() => on)',
        '@.reduce((all) => all)',
        '[...@].pop()',
        '(([one]) => one)(@)',
        '(@[0] ??= $)',
        '([...@][0] ||= $)',
      ],
      (of: Shape): Shape => of,
    ),
    ...each(
      [
        '[...@]',
        '@.slice()',
        '@.filter(Boolean)',
        '@.filter((each) => each !== none)',
        '@.map((each) => each)',
        '@.map(same)',
        '@.map((_, at, all) => all[at])',
        '@.flatMap((each) => [each])',
        '[...@].sort(() => 0)',
        '[...@].reverse()',
        '@.toSorted(() => 0)',
        '@.toReversed()',
        '@.toSpliced(0, 0)',
        '@.with(0, @[0])',
        '@.concat([])',
        '[].concat(@)',
        '@.concat(@)',
        'Array.from(@)',
        'Array.from(@, (each) => each)',
        '[...@.values()]',
        '@.reduce((all, each) => [...all, each], [])',
        'Object.groupBy(@, () => "a").a',
        'Map.groupBy(@, () => "a").get("a")',
        '(([, ...rest]) => rest)([none, ...@])',
        '@.map((each) => ({ ...each }))',
      ],
      listOf,
    ),
    ['@.map((each) => ({ one: each }))', (of: Shape): Shape => listOf(objectOf({ one: of }))],
    ['@.map(textOf)', (): Shape => listOf(TEXT)],
    ['[...@.entries()]', (of: Shape): Shape => listOf(pairOf(of))],
    [
      'Object.fromEntries(@.map((each, at) => ["ab"[at], each]))',
      (of: Shape): Shape => objectOf({ a: of, b: of }),
    ],
    ['new Map(@.map((each, at) => ["ab"[at], each]))', mapOf],
    ['new Set(@)', setOf],
    ...each(['@.flat()', '@.flatMap((each) => each)', '[].concat(...@)', '[].concat(@[0])'], (of) =>
      of.is === 'list' ? of : listOf(of),
    ),
  ],
  date: each(['@.getTime()', '@.toISOString()', 'new Date(@).getTime()'], (): Shape => TEXT),
  method: [['@', (of: Shape): Shape => of]],
  map: [
    ...each(['@.get("a")', '@.get(key)'], (of: Shape): Shape => of),
    ...each(['[...@.values()]', 'Array.from(@.values())'], listOf),
    ...each(['[...@]', '[...@.entries()]'], (of: Shape): Shape => listOf(pairOf(of))),
    ...each(['new Map(@)', 'new Map(@).set("z", none)'], mapOf),
    ['Object.fromEntries(@)', (of: Shape): Shape => objectOf({ a: of, b: of })],
  ],
  pair: each(['@[1]', '@.at(1)', '(([, one]) => one)(@)'], (of: Shape): Shape => of),
  set: [
    ...each(['[...@]', '[...@.values()]'], listOf),
    ...each(['new Set(@)', 'new Set(@).add(none)'], setOf),
  ],
  text: [['@', (of: Shape): Shape => of]],
};

/**
 * What answers a copy of an object, its member `%` given anew now and then; its member `%`, and what
 * a logical assignment leaves there; and, where its members are alike, any of them.
 */
export const OF_OBJECT = {
  alike: [
    ...each(['@[key]'], (of: Shape): Shape => of),
    ...each(['Object.values(@)', 'Object.keys(@).map((each) => @[each])'], listOf),
    ...each(['Object.entries(@)'], (of: Shape): Shape => listOf(pairOf(of))),
  ],
  copy: [
    '({ ...@ })',
    '({ ...@, extra: 1 })',
    '({ ...@, %: $ })',
    '({ %: $, ...@ })',
    '({ ...@, ["%"]: $ })',
    '(({ ...rest }) => rest)(@)',
    'Object.assign({}, @)',
    'Object.fromEntries(Object.entries(@))',
    'structuredClone(@)',
    'JSON.parse(JSON.stringify(@))',
  ],
  member: [
    '@.%',
    '@["%"]',
    '@?.%',
    '(({ %: one }) => one)(@)',
    '(@.% ??= $)',
    '(({ ...@ }).% ??= $)',
    '(({ ...@ })["%"] ||= $)',
    '(Object.assign({}, @).% ??= $)',
  ],
  rest: ['(({ %: _, ...rest }) => rest)(@)'],
} as const;

/** What gives a value the name `%`. */
export const NAMED: readonly string[] = [
  'const % = @;',
  'let %; % = @;',
  'let % = null; if (on) { % = @; }',
  'let %; % ??= @;',
  'let %; % ||= @;',
  'let % = 1; % &&= @;',
  'let % = @; % ??= none;',
  'const copy% = { one: @ }; const % = (copy%.one ??= none);',
  'let %; ({ % = @ } = {});',
  'let %; ({ zz: % = @ } = {});',
  'let %; [% = @] = [];',
  'const [%] = [@];',
  'const { zz: % } = { zz: @ };',
  'const { zz: { % } } = { zz: { %: @ } };',
  'if (none === undefined) { var % = @; }',
  'for (var % of [@]) { break; }',
  'const box% = {}; box%.one = @; const % = box%.one;',
  'const box% = []; box%.push(@); const % = box%[0];',
];

/**
 * What holds a value as a constant of a module, `%`, and what that is: in a literal, which
 * TypeScript's `as const` says no code changes, or by a pattern that takes one apart.
 */
export const HOLDERS: readonly Template[] = [
  ...each(
    [
      'const % = @;',
      'const { zz: % } = { zz: @ };',
      'const [%] = [@];',
      'const { zz: % = @ } = none ?? {};',
    ],
    (shape: Shape): Shape => shape,
  ),
  ...each(
    [
      'const % = { one: @ };',
      'const % = { one: @ } as const;',
      'const % = Object.freeze({ one: @ });',
    ],
    (shape: Shape): Shape => objectOf({ one: shape }),
  ),
  [
    'const % = { ...@, one: @ };',
    (shape: Shape): Shape => objectOf({ ...(shape.is === 'object' && shape.members), one: shape }),
  ],
  ['const % = [@];', listOf],
  ['const % = new Map([["a", @]]);', mapOf],
];

/** What holds a value so that its module holds state by it, as it declares it, drawn now and then. */
export const HOLDING_STORES: readonly Template[] = each(
  [
    'const { zz: _%, ...% } = { one: @, zz: 1 };',
    'function %() {} %.one = @;',
    'class % {} Object.assign(%, { one: @ });',
  ],
  (shape: Shape): Shape => objectOf({ one: shape }),
);

/** A constant that holds two values of one kind, each at its place. */
export const PAIRED: readonly Template[] = [
  ['const % = [@, &];', listOf],
  ['const % = { a: @, b: & };', (shape: Shape): Shape => objectOf({ a: shape, b: shape })],
];

/**
 * What does `#` for each of a list, by the name `%`: each round a `tick`, as a list that is added to
 * as it is gone over has no end of them.
 */
export const LOOPS: readonly string[] = [
  'for (const % of @) { tick(); # }',
  'for (const [, %] of @.entries()) { tick(); # }',
  'for (let at = 0; at < @.length; at += 1) { tick(); const % = @[at]; # }',
  '@.forEach((%) => { tick(); # });',
  '@.forEach(function (%) { tick(); # });',
  '@.map((%) => { tick(); # return 1; });',
  '@.some((%) => { tick(); # return false; });',
  '@.every((_, at, all) => { tick(); const % = all[at]; # return true; });',
];

/**
 * What changes a value in place, by what it is: the member `%` of an object; and `$`, a value anew
 * of what it holds there.
 */
export const CHANGES: Readonly<Record<Shape['is'], readonly string[]>> = {
  list: [
    '@.push($);',
    '@.sort(() => -1);',
    '@.reverse();',
    '@.length = 0;',
    '@[0] = $;',
    '@.splice(0, 1);',
    '@.fill($);',
    '[].push.call(@, $);',
    'Array.prototype.push.call(@, $);',
    'Reflect.apply(Array.prototype.push, @, [$]);',
    '@.forEach(mark);',
  ],
  map: ['@.set("z", $);', '@.set("a", $);', '@.delete("a");', '@.clear();'],
  // Of an object's member, the member's name: it changes the object it is called of.
  date: ['@.setTime(0);', '@.setUTCFullYear(1999);'],
  method: ['@.%(7);', '@["%"](7);', '@?.%(7);'],
  object: [
    '@.% = $;',
    '@["%"] = $;',
    'delete @.%;',
    '@.% += 1;',
    '@.extra = $;',
    '({ a: @.% } = { a: $ });',
    '[@.%] = [$];',
    'Object.assign(@, { %: $ });',
    'Object.defineProperty(@, "%", { value: $ });',
    'Reflect.set(@, "%", $);',
  ],
  pair: ['@[1] = $;'],
  set: ['@.add($);', '@.delete("a");'],
  text: ['sink(@);'],
};

/**
 * A document a module loads as its function runs, by its name among the constants (`DOCUMENT.name`),
 * and what writes into it in place, of what the function is called with, `$`: an assignment, and
 * the language's functions that write what they are given first.
 */
export const DOCUMENT = {
  name: 'site.json',
  text: '{ "name": "Site", "owner": { "name": "Ada" }, "items": ["a"] }',
} as const;
export const DOCUMENT_WRITES: readonly string[] = [
  '(await import("./site.json")).default.name = $;',
  'Reflect.set((await import("./site.json")).default, "name", $);',
  'Reflect.set((await import("./site.json")).default.owner, "name", $);',
  'Object.defineProperty((await import("./site.json")).default, "name", { value: $ });',
  'Object.defineProperties((await import("./site.json")).default.owner, { name: { value: $ } });',
  'Reflect.defineProperty((await import("./site.json")).default, "name", { value: $ });',
  'Reflect.deleteProperty((await import("./site.json")).default, "name");',
  'Reflect.set({}, "name", $, (await import("./site.json")).default);',
  'Array.prototype.push.call((await import("./site.json")).default.items, $);',
  '[].push.call((await import("./site.json")).default.items, $);',
  'Reflect.apply(Array.prototype.push, (await import("./site.json")).default.items, [$]);',
  'const site = (await import("./site.json")).default; site.items.push.apply(site.items, [$]);',
];

/** What hands a value on to code that keeps it, what answers it, and what only reads it. */
export const HANDS: readonly string[] = [
  'sink(@);',
  'sink([@]);',
  'out.push(@);',
  'out.push({ one: @ });',
];
export const ANSWERS: readonly string[] = ['return @;', 'return [@];', 'return { one: @ };'];
export const READS: readonly string[] = [
  'out.push(String(@));',
  'out.push("" + @);',
  'out.push(JSON.stringify(@));',
  'out.push(typeof @);',
  'out.push([1].includes(@));',
  'if (@) { out.push(1); }',
  'out.push(Object.keys(@ ?? {}).length);',
];

/** `template`, with what `slots` says in the place of each `@`, `%`, `$`, `#` and `&`. */
export function filled(template: string, slots: Readonly<Record<string, string>>): string {
  return template.replaceAll(/[#$%&@]/gu, (slot) => slots[slot] ?? slot);
}

/** A value of `shape`, written anew. */
export function anew(shape: Shape): string {
  switch (shape.is) {
    case 'list': {
      return `[${anew(shape.of)}]`;
    }
    case 'map': {
      return `new Map([["a", ${anew(shape.of)}]])`;
    }
    case 'date': {
      return 'new Date(0)';
    }
    case 'method': {
      return '(() => 7)';
    }
    case 'object': {
      const members = Object.entries(shape.members).map(([name, of]) => `${name}: ${anew(of)}`);
      return `{ ${members.join(', ')} }`;
    }
    case 'pair': {
      return `["a", ${anew(shape.of)}]`;
    }
    case 'set': {
      return `new Set([${anew(shape.of)}])`;
    }
    case 'text': {
      return '7';
    }
  }
}

/** The functions a module drawn declares, which its code hands a list's methods by their names. */
export const HELPERS: readonly string[] = [
  'function same(each) { return each; }',
  'function mark(each) { if (typeof each === "object" && each !== null) { each.extra = 7; } }',
  'function textOf(each) { return String(each); }',
];
