import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closedHeld } from '../src/compiler/closed-held.ts';
import { isMade } from '../src/compiler/closed-makers.ts';
import { stateIn } from '../src/compiler/module-state.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { ClosedRules, type Sources } from './support/closed-rules.ts';

/**
 * What the closed rules take of a library's calls (`closed-makers.ts`), of one module beside those
 * it imports: the makers the rules are written with, React's and Next.js's, and the exports of the
 * list of known exports (`known-exports.ts`), installed as they were read but to a module of a name
 * that starts with `unread`. Of each row: the name the route's rule of what a module keeps keeps
 * (`closedKept`), and the name a shared child and a shell take for the module's state by its
 * declarations alone (`module-state.ts`); none where neither holds one.
 */

/** What a row says, its module, the name it keeps, and the name it holds state by to a child. */
type Row = readonly [string, string, string | undefined, string | undefined];

/** The modules the rows import, beside their own. */
const MODULES: Sources = {
  'again.ts': "export { make } from './make';\nexport * from './stars';",
  'helper.ts':
    "import { twMerge } from 'tailwind-merge';\nexport function cn(...inputs: any[]) { return twMerge(inputs); }",
  'make.ts': "import { cva } from 'class-variance-authority';\nexport { cva as make };",
  'own.ts':
    'export function cva(base: string) { const seen: string[] = []; return () => { seen.push(base); return seen; }; }',
  'sizes.ts': "export const SIZES = { lg: 'text-lg', sm: 'text-sm' };",
  'stars.ts': "export * from 'class-variance-authority';",
  'turn.ts': "export { make } from './turned';",
  'turned.ts': "export { make } from './turn';",
  'unread.ts': "export { cva } from 'class-variance-authority';",
};

const CVA = "import { cva } from 'class-variance-authority';\n";
const BADGE = `${CVA}export const badge: any = cva('badge', { variants: { tone: { on: 'on' } } });\n`;
const BASE = "const BASE = ['badge', { on: true }];\n";

/** What a module's top level gives a name of what a listed maker answers. */
const LISTED: readonly Row[] = [
  ['`cva` of text and a configuration written there', BADGE, undefined, undefined],
  ['`cva` of text alone', `${CVA}const badge = cva('badge');`, undefined, undefined],
  [
    '`cva` of a list of text',
    `${CVA}const badge = cva(['badge', 'on'], {});`,
    undefined,
    undefined,
  ],
  [
    '`cva` by another name',
    "import { cva as make } from 'class-variance-authority';\nexport const badge = make('badge');",
    undefined,
    undefined,
  ],
  [
    '`cva` a module of the application’s exports again by another name',
    "import { make } from './make';\nexport const badge = make('badge');",
    undefined,
    undefined,
  ],
  [
    'the same, through two modules',
    "import { make } from './again';\nexport const badge = make('badge');",
    undefined,
    undefined,
  ],
  [
    '`cva`, exported by default',
    `${CVA}export default cva('badge', { variants: {} });`,
    undefined,
    undefined,
  ],
  [
    'names of the module’s own functions and primitives within its configuration',
    `${CVA}const ON = 'on';\nfunction off() { return 'off'; }\nconst badge = cva(ON, { variants: { tone: { off, on: ON } } });`,
    undefined,
    undefined,
  ],
  // To a child, what the maker is handed by a name is state by that name.
  ['a constant handed to `cva`', `${CVA}${BASE}const badge = cva(BASE);`, undefined, 'BASE'],
  [
    'another module’s constant within its configuration',
    `${CVA}import { SIZES } from './sizes';\nconst badge = cva('badge', { variants: { size: { ...SIZES, xl: SIZES.lg } } });`,
    undefined,
    undefined,
  ],
  // None of these is the maker read.
  [
    '`cva` of the whole of its module',
    "import * as variants from 'class-variance-authority';\nexport const badge = variants.cva('badge');",
    'badge',
    'badge',
  ],
  [
    '`cva` a module exports again of everything',
    "import { cva } from './stars';\nexport const badge = cva('badge');",
    'badge',
    'badge',
  ],
  [
    '`cva` of the application’s own',
    "import { cva } from './own';\nexport const badge = cva('badge');",
    'badge',
    'badge',
  ],
  [
    '`cva` exported again by a module whose package is none read',
    "import { cva } from './unread';\nexport const badge = cva('badge');",
    'badge',
    'badge',
  ],
  [
    'a name two modules export again of each other',
    "import { make } from './turn';\nexport const badge = make('badge');",
    'badge',
    'badge',
  ],
  [
    'a maker of a package the list does not name',
    "import { tv } from 'tailwind-variants';\nexport const badge = tv({ base: 'badge' });",
    'badge',
    'badge',
  ],
  [
    'what a listed export that is no maker answers',
    "import { cx } from 'class-variance-authority';\nexport const badge = cx('badge', 'on');",
    'badge',
    'badge',
  ],
  [
    'a component of the list, called',
    "import { Slot } from '@radix-ui/react-slot';\nexport const made = (Slot as any)({});",
    'made',
    'made',
  ],
  [
    'a constant of another name of it',
    `${CVA}const make = cva;\nconst badge = make('b');`,
    'badge',
    'make',
  ],
  // What the maker is handed may hold anything.
  [
    '`cva` of what a function of the application’s answers',
    `${CVA}import { config } from './config';\nexport const badge = cva('badge', config());`,
    'badge',
    'badge',
  ],
  [
    'the same, within its configuration',
    `${CVA}import { config } from './config';\nexport const badge = cva('badge', { variants: config() });`,
    'badge',
    'badge',
  ],
  [
    '`cva` of a list spread',
    `${CVA}const GIVEN: any = ['badge', {}];\nexport const badge = (cva as any)(...GIVEN);`,
    'badge',
    'GIVEN',
  ],
  ['a `let` of it', `${CVA}export let badge = cva('badge');`, 'badge', 'badge'],
];

/** What a module's top level gives a name of what React's and Next.js's makers answer. */
const WRITTEN_WITH: readonly Row[] = [
  [
    '`cache` of a function',
    "import { cache } from 'react';\nexport const label = cache((n: number) => String(n));",
    undefined,
    undefined,
  ],
  [
    '`cache` of a function of the module’s by its name',
    "import { cache } from 'react';\nasync function read(id: string) { return id; }\nexport const load = cache(read);",
    undefined,
    undefined,
  ],
  [
    '`cache` of what a function of the application’s answers',
    "import { cache } from 'react';\nimport { counter } from './counter';\nexport const next = cache(counter());",
    'next',
    'next',
  ],
  [
    '`memo`, `forwardRef`, one of the other, and by a member of React',
    "import * as React from 'react';\nimport { forwardRef, memo } from 'react';\nfunction Row() { return null; }\nexport const A = memo(Row);\nexport const B = forwardRef(() => null);\nexport const C = memo(forwardRef(() => null), () => true);\nexport const D = React.forwardRef(() => null);",
    undefined,
    undefined,
  ],
  [
    '`memo`, exported by default',
    "import { memo } from 'react';\nfunction Row() { return null; }\nexport default memo(Row);",
    undefined,
    undefined,
  ],
  [
    '`createContext` of nothing, text or a function',
    "import { createContext } from 'react';\nexport const A = createContext<unknown>(null);\nexport const B = createContext(undefined);\nexport const C = createContext('light');\nexport const D = createContext(() => null);",
    undefined,
    undefined,
  ],
  // React's makers give what they are handed on to who reads their answer, a context its default
  // value: an object written there is one the module holds.
  [
    '`createContext` of an object written there',
    "import { createContext } from 'react';\nexport const Theme = createContext({ dark: false });",
    undefined,
    'Theme',
  ],
  [
    '`createContext` of a constant',
    `import { createContext } from 'react';\n${BASE}export const Theme = createContext(BASE);`,
    undefined,
    'BASE',
  ],
  [
    'an object written there handed to another of React’s',
    "import { memo } from 'react';\nexport const Row = memo({ render() { return null; } } as any);",
    undefined,
    'Row',
  ],
  // What a loader's function answered first is kept for whoever renders it next.
  [
    '`lazy` and `next/dynamic` of a module `import()` loads',
    "import dynamic from 'next/dynamic';\nimport { lazy } from 'react';\nexport const A = lazy(() => import('./chart'));\nexport const B = lazy(async () => { const { Chart } = await import('./chart'); return { default: Chart }; });\nexport const C = dynamic(() => import('./chart').then((module) => module.Chart), { loading: () => null, ssr: false });",
    undefined,
    undefined,
  ],
  [
    '`lazy` of a module’s name taken by `then`, as the component or beside `default`, or awaited',
    "import { lazy } from 'react';\nexport const A = lazy(() => import('./charts').then((m) => m.Bars));\nexport const B = lazy(() => import('./charts').then((m) => ({ default: m.Bars })));\nexport const C = lazy(async () => { const { Bars } = await import('./charts'); return { default: Bars }; });",
    undefined,
    undefined,
  ],
  // Which reads a name of none but its own: what another holds, it would keep as it was first read.
  [
    '`lazy` of a function that reads the database, and calls nothing',
    "import { lazy } from 'react';\nimport { db } from './database';\nexport const Chart = lazy(async () => { const rows: any = db.todos; return { default: () => rows.length }; });",
    undefined,
    'Chart',
  ],
  [
    '`lazy` of a function that answers a component of the module’s',
    "import { lazy } from 'react';\nfunction Bars() { return null; }\nexport const Chart = lazy(async () => ({ default: Bars }));",
    undefined,
    'Chart',
  ],
  [
    '`next/dynamic` of a function that loads a module by a name the module holds',
    "import dynamic from 'next/dynamic';\nconst NAME = './chart';\nexport const Chart = dynamic(() => import(NAME));",
    undefined,
    'Chart',
  ],
  [
    '`lazy` of a function that calls something else',
    "import { lazy } from 'react';\nimport { rows } from './rows';\nexport const Chart = lazy(async () => { const read = await rows(); return { default: () => read.length }; });",
    undefined,
    'Chart',
  ],
  [
    '`next/dynamic` of a function by its name',
    "import dynamic from 'next/dynamic';\nconst load = () => import('./chart');\nexport const Chart = dynamic(load);",
    undefined,
    'Chart',
  ],
  [
    'a font',
    "import { Inter } from 'next/font/google';\nimport localFont from 'next/font/local';\nexport const inter = Inter({ subsets: ['latin'] });\nexport const mono = localFont({ src: './mono.woff2' });",
    undefined,
    undefined,
  ],
  [
    'another export of React’s',
    "import { createElement } from 'react';\nexport const made = createElement('p');",
    'made',
    'made',
  ],
];

/** What the route's rule keeps of what a module does with a maker's answer, or hands a listed export. */
const USED: readonly (readonly [string, string, string | undefined])[] = [
  [
    'a member of it written in a function',
    `${BADGE}export function f(id: string) { badge.x = id; }`,
    'badge',
  ],
  ['a member of it given a `Map` as the module loads', `${BADGE}badge.cache = new Map();`, 'badge'],
  [
    'a member of it given text as the module loads',
    `${BADGE}badge.displayName = 'Badge';`,
    undefined,
  ],
  [
    'it, handed to a function of the application’s as the module loads',
    `${BADGE}function withCache(fn: any) { fn.cache = new Map(); }\nwithCache(badge);`,
    'badge',
  ],
  [
    'a context handed so',
    "import { createContext } from 'react';\nfunction attach(target: any) { target.seen = []; }\nexport const Theme = createContext(null);\nattach(Theme);",
    'Theme',
  ],
  [
    'its `Provider`, which is the context, handed so',
    "import { createContext } from 'react';\nfunction attach(target: any) { target.seen = []; }\nexport const Theme = createContext(null);\nattach(Theme.Provider);",
    'Theme',
  ],
  [
    'a font’s name handed so',
    "import { Inter } from 'next/font/google';\nfunction register(_name: string) {}\nconst inter = Inter({ subsets: ['latin'] });\nregister(inter.variable);",
    undefined,
  ],
  [
    'its names, of a font by its name, of a table of fonts and by another name',
    "import { Inter } from 'next/font/google';\nfunction register(..._names: string[]) {}\nconst inter = Inter({ subsets: ['latin'] });\nconst FONTS = { sans: inter };\nconst variable = inter.variable;\nregister(inter.className, inter['variable'], FONTS.sans.variable, variable);",
    undefined,
  ],
  [
    'its name, of a table of fonts alone, of a table of tables and of a list',
    "import { Inter } from 'next/font/google';\nfunction register(..._names: string[]) {}\nconst inter = Inter({ subsets: ['latin'] });\nconst FONTS = { sans: inter };\nconst THEMES = { light: FONTS };\nconst LIST = [inter];\nregister(FONTS.sans.variable, THEMES.light.sans.style.fontFamily, LIST[0]!.className);\n{ const { sans } = THEMES.light; register(sans.style.fontFamily); }",
    undefined,
  ],
  [
    'its name, of a loop’s each of a list of fonts',
    "import { Inter } from 'next/font/google';\nfunction register(_name: string) {}\nconst inter = Inter({ subsets: ['latin'] });\nfor (const font of [inter]) register(font.className);",
    undefined,
  ],
  [
    'a whole font, of a loop’s each of a list of them',
    "import { Inter } from 'next/font/google';\nfunction attach(font: any) { font.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\nfor (const font of [inter]) attach(font);",
    'inter',
  ],
  [
    'a whole font objects of a list hold by the name of a font’s text, of a loop’s each',
    "import { Inter } from 'next/font/google';\nfunction attach(font: any) { font.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\nfor (const each of [{ variable: inter }]) attach(each.variable);\n",
    'each',
  ],
  [
    'a whole font a list of objects holds by the name of a font’s text, handed so',
    "import { Inter } from 'next/font/google';\nfunction attach(font: any) { font.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\nconst LIST = [{ variable: inter }];\nattach(LIST[0]!.variable);",
    'LIST',
  ],
  [
    'the text a font’s `style` holds, handed so in an object of an application’s configuration',
    "import { Inter } from 'next/font/google';\nfunction configure(_options: object) {}\nconst inter = Inter({ subsets: ['latin'] });\nconfigure({ fontFamily: inter.style.fontFamily, fontWeight: inter.style.fontWeight });",
    undefined,
  ],
  [
    'that text, read off another name of its `style`',
    "import { Inter } from 'next/font/google';\nfunction configure(_options: object) {}\nconst inter = Inter({ subsets: ['latin'] });\nconst style = inter.style;\nconfigure({ fontFamily: style.fontFamily });\n{ const own = inter.style; configure({ fontFamily: own.fontFamily }); }",
    undefined,
  ],
  [
    'another name of a font’s `style`, handed beside its text',
    "import { Inter } from 'next/font/google';\nfunction attach(_family: string, style: any) { style.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\n{ const own = inter.style; attach(own.fontFamily, own); }",
    'own',
  ],
  [
    'the same, ahead of its text',
    "import { Inter } from 'next/font/google';\nfunction attach(style: any, _family: string) { style.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\n{ const own = inter.style; attach(own, own.fontFamily); }",
    'own',
  ],
  [
    'the same, beside its text in one object',
    "import { Inter } from 'next/font/google';\nfunction attach(given: any) { given.style.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\n{ const own = inter.style; attach({ family: own.fontFamily, style: own }); }",
    'own',
  ],
  [
    'another name of a font’s `style`, handed so',
    "import { Inter } from 'next/font/google';\nfunction attach(style: any) { style.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\n{ const own = inter.style; attach(own); }",
    'own',
  ],
  [
    'a whole font an object holds by the name of a font’s text, handed so',
    "import { Inter } from 'next/font/google';\nimport { base } from './base';\nfunction attach(font: any) { font.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\nconst FONTS = { ...base, variable: inter };\nattach(FONTS.variable);",
    'FONTS',
  ],
  [
    'the same, through a name of an object within another',
    "import { Inter } from 'next/font/google';\nfunction attach(font: any) { font.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\nconst FONTS = { sans: { variable: inter } };\n{ const sans = FONTS.sans; attach(sans.variable); }",
    'sans',
  ],
  [
    'a maker’s call in an object handed to a function of no name, before a component’s',
    "import { createContext } from 'react';\nexport function Panel() { return null; }\n(({ theme, panel }: any) => { Object.assign(panel, { theme, seen: [] }); })({ theme: createContext(null), panel: Panel });",
    'createContext',
  ],
  [
    'a font’s `style`, an object, handed so',
    "import { Inter } from 'next/font/google';\nfunction attach(style: any) { style.seen = []; }\nexport const inter = Inter({ subsets: ['latin'] });\nattach(inter.style);",
    'inter',
  ],
  [
    'a member of a font by a key the code computes, handed so',
    "import { Inter } from 'next/font/google';\nimport { key } from './key';\nfunction attach(style: any) { style.seen = []; }\nexport const inter: any = Inter({ subsets: ['latin'] });\nattach(inter[key]);",
    'inter',
  ],
  // Named by what is within it, where a name of the module's is: else by the call it is handed to.
  [
    'a component handed within a maker’s call',
    "import { memo } from 'react';\nfunction register(_name: string, _part: unknown) {}\nexport function Card() { return null; }\nregister('card', memo(Card));",
    'Card',
  ],
  [
    'a loader’s call handed so',
    "import dynamic from 'next/dynamic';\nfunction register(_name: string, _part: unknown) {}\nregister('chart', dynamic(() => import('./chart')));",
    'register',
  ],
  [
    'a maker’s call that holds nothing of the module’s, handed so',
    "import { createContext } from 'react';\nfunction register(_name: string, _part: unknown) {}\nregister('theme', createContext(null));",
    'register',
  ],
  // What a listed export is handed, it only reads.
  [
    'a constant handed to `clsx`, each time a function is called and as the module loads',
    `import { clsx } from 'clsx';\n${BASE}void clsx(BASE);\nexport function f() { return clsx('a', BASE, ...BASE); }`,
    undefined,
  ],
  [
    'the same, to its default export and to `twMerge`',
    `import clsx from 'clsx';\nimport { twMerge } from 'tailwind-merge';\n${BASE}export function f() { return twMerge(clsx(BASE), BASE as any); }`,
    undefined,
  ],
  [
    'a constant handed to `cva` in a function',
    `${CVA}${BASE}export function f() { return cva(BASE)(); }`,
    undefined,
  ],
  [
    'a function and a component handed to `clsx` together as the module loads',
    "import { clsx } from 'clsx';\nfunction classOf() { return 'x'; }\nexport function Card() { return null; }\nvoid clsx(classOf as any, Card as any);",
    undefined,
  ],
  // But by no function of the application's, though it calls one of them.
  [
    'a constant handed to `cn` of the application’s',
    `import { cn } from './helper';\n${BASE}export function f() { return cn(BASE); }`,
    'BASE',
  ],
  [
    'a constant handed to a maker’s answer',
    `${BADGE}const PROPS = { tone: 'on' };\nexport function f() { return badge(PROPS); }`,
    'PROPS',
  ],
  [
    'a constant handed to an export the list does not name',
    `import { clsx } from 'clsx-like';\n${BASE}export function f() { return clsx(BASE); }`,
    'BASE',
  ],
  [
    'a constant handed to a component of the list, called',
    "import { Slot } from '@radix-ui/react-slot';\nconst PROPS = { style: { margin: 0 } };\nexport function f() { return (Slot as any)(PROPS); }",
    'PROPS',
  ],
  // As any element's props are read.
  [
    'a constant given to a component of the list, as an element’s props',
    "import { Slot } from '@radix-ui/react-slot';\nconst STYLE = { margin: 0 };\nconst PROPS = { title: 'x' };\nexport function F() { return <Slot style={STYLE} {...PROPS}><a>x</a></Slot>; }",
    undefined,
  ],
];

/** The name a shell's module holds a value by that its code writes (`closed-held.ts`). */
const HELD: readonly (readonly [string, string, string | undefined])[] = [
  ['a maker’s answer', BADGE, undefined],
  ['its member given as the module loads', `${BADGE}badge.last = '';`, 'badge'],
  ['its member written in a function', `${BADGE}export function f() { badge.last = ''; }`, 'badge'],
  [
    'the name React’s tools name a component by',
    "import { forwardRef } from 'react';\nexport const Button = forwardRef(() => null);\nButton.displayName = 'Button';",
    undefined,
  ],
  [
    'a member of a member of that name',
    "import { forwardRef } from 'react';\nexport const Button: any = forwardRef(() => null);\nButton.displayName.last = '';",
    'Button',
  ],
  [
    'a member of a font',
    "import { Inter } from 'next/font/google';\nexport const inter: any = Inter({ subsets: ['latin'] });\ninter.style.fontWeight = 400;",
    'inter',
  ],
];

/** A module of a function that hands `SIZES` to `clsx`. */
const HANDING =
  "import { clsx } from 'clsx';\nimport { SIZES } from './sizes';\nexport function f() { return clsx(SIZES); }";

describe('the closed rules of what a library’s calls answer and read', () => {
  let api: API;

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /** What the rules find in the module `source`, beside those it imports. */
  function foundIn(source: string): {
    readonly kept: string | undefined;
    readonly state: string | undefined;
  } {
    using rules = new ClosedRules(api, { ...MODULES, 'module.tsx': source });
    const sourceFile = rules.sourceFile('module.tsx');
    const state = stateIn(sourceFile, {
      handles: new Set(),
      makes: (name) => isMade(sourceFile, name, rules.reading),
    });
    return { kept: rules.keptIn('module.tsx'), state };
  }

  it.each(LISTED)('reads of the list %s', (_what, source, kept, state) => {
    expect(foundIn(source)).toStrictEqual({ kept, state });
  });

  it.each(WRITTEN_WITH)('reads of React and Next.js %s', (_what, source, kept, state) => {
    expect(foundIn(source)).toStrictEqual({ kept, state });
  });

  it.each(USED)('follows %s', (_what, source, kept) => {
    expect(foundIn(source).kept).toBe(kept);
  });

  it.each(HELD)('holds to a shell %s', (_what, source, name) => {
    using rules = new ClosedRules(api, { ...MODULES, 'module.tsx': source });
    const held = closedHeld(rules.reading)(['/app/module.tsx'], () => [], true);

    expect(held?.name).toBe(name);
  });

  it('holds as state every maker’s answer where nothing tells one', () => {
    using rules = new ClosedRules(api, { ...MODULES, 'module.tsx': BADGE });

    expect(stateIn(rules.sourceFile('module.tsx'), { handles: new Set() })).toBe('badge');
  });

  it('takes a listed export for the one read in each module by what that module imports', () => {
    using rules = new ClosedRules(api, {
      'read.ts': HANDING,
      'sizes.ts': "export const SIZES = { lg: 'text-lg', sm: 'text-sm' };",
      'unread-writer.ts': HANDING,
    });

    // A module no route's judgement may reach hands it to a version that is none read.
    expect(rules.keptOfOthers).toStrictEqual(['sizes.ts#SIZES']);
    expect(rules.writes.firstIn(['/app/sizes.ts'])?.writer).toBe('/app/unread-writer.ts');
  });
});
