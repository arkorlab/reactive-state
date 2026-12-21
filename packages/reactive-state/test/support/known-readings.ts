import type { Findings, Layer } from './installed-packages.ts';

/**
 * What each package the list of known exports names (`src/compiler/known-exports.ts`) was read as, at
 * the version installed, for the suite that reads it again (`known-exports-installed.test.tsx`): the
 * file each layer loads, and every module read, with a digest of its bytes and what the closed rules
 * find in it.
 *
 * Of the names a module holds by what a call answers, the rules name the first alone (`made`); and
 * they refuse forms a published module is written in, and a memo, which they cannot tell from state.
 * So each module was read by hand too — the icons of `lucide-react` by the one shape they are all
 * written in (`ICON`), and the table of classes of `tailwind-merge` by what it names and calls — and
 * the comments here say what it does past what the rules find, with the file's lines, and why the
 * entry's claim holds of it. The digest is of what was read by hand: where one moves, the module is
 * to be read again, and its comment with it.
 */

/** A module's digest, what the rules find in it, and nothing where they find nothing. */
interface Read extends Partial<Findings> {
  readonly digest: string;
}

/** What a package was read as. */
export interface Reading {
  /** The file an `import` loads in each layer. */
  readonly loads: Readonly<Record<Layer, string>>;
  /** Every module read, the entry's and those they reach; the icons of `lucide-react` apart. */
  readonly modules: Readonly<Record<string, Read>>;
  /** What the modules read past the packages read here. */
  readonly outside: readonly string[];
}

/** The names of a module compiled to CommonJS that are its wrapper's: what it exports and loads by. */
const WRAPPER = { exports: ['exports'], module: ['module'], requiring: ['module', 'require'] };

/** One file, loaded in every layer. */
function everywhere(file: string): Readonly<Record<Layer, string>> {
  return {
    'Server Components': file,
    'the authority in Node': file,
    'the authority in a Durable Object': file,
    'the browser': file,
    'the server’s render': file,
  };
}

const CLSX: Readonly<Record<string, Read>> = {
  // Two functions of no name outside them but `Array.isArray`. `clsx.mjs:1`: `r(e)` joins a string
  // or a number as it is, the elements of a list, and of an object each key of a member that is
  // true (`for … in`); it writes its own `n` alone, calls nothing but itself, and answers text.
  'clsx/dist/clsx.js': {
    digest: 'a2ba9f4c5fe36617',
    reads: WRAPPER.module,
    writes: WRAPPER.module,
  },
  'clsx/dist/clsx.mjs': { digest: 'd949e5cdbfebc76a' },
};

/**
 * What `cn`'s tables keep: typed arrays and a list, each filled as the module loads of the texts
 * written there (`tables.js:72-95`), exported in one object, and read alone by `createEngine`.
 */
const CN_TABLES = [
  'edgeStart (made)',
  'U (handed)',
  'poolOffsets (given)',
  'litAnchor (given)',
  'litGroup (given)',
  'litPool (given)',
  'customValidatorNames (handed)',
] as const;

const MERGE_KEEPS = [
  // `Object.defineProperty({ … }, Symbol.toStringTag, …)` (607), the module's table of its own
  // validators, which nothing here writes, and whose export is not listed. The rule names this one
  // alone of what a call answers; by hand, the others are `twMerge` (below), and no more: every
  // other name of the module's top level is a function, a text, a pattern of no flag `g` or `y`
  // (so one that remembers no place, 525-537), or one of the three lists below.
  'validators (made)',
  // Three empty lists. `getConflictingClassGroupIds` answers one to `mergeClassList` (59, 61,
  // 441-445), which reads its length and elements alone. The other two may leave the module, though
  // of `twMerge` neither does: a theme's getter answers `fallbackThemeArr` where its theme lacks the
  // key (518-524), to `processClassesRecursively` (124-130, 148), and to whoever calls the exported
  // `fromTheme('x')({})`, and `twMerge`'s default theme has every key its getters name;
  // `EMPTY_MODIFIERS` stands for the modifiers of a class without the configuration's prefix
  // (299-310), which the configuration's `experimentalParseClassName` is handed, and `twMerge`'s has
  // neither. An upgrade reads both conditions again.
  'EMPTY_CONFLICTS (handed)',
  'EMPTY_MODIFIERS (handed)',
  'fallbackThemeArr (handed)',
  // A function, handed to `createTailwindMerge`, which calls it at the first merge (499).
  'getDefaultConfig (handed)',
] as const;

/** Each package the list names, by the specifier an import names it by. */
export const READ: Readonly<Record<string, Reading>> = {
  '@radix-ui/react-slot': {
    loads: everywhere('@radix-ui/react-slot/dist/index.mjs'),
    // Each module opens with esbuild's `__name`, which gives a function of the module's own its
    // `name` as it loads (`Object.defineProperty`, 1-2): each `handed` is of one, but what a
    // CommonJS module exports (`index_exports`, `react_exports`, `type_checking_exports`) and
    // `__toESM`, by which it loads React's (`index.js:1-43`), the rest of it the same code.
    //
    // `Slot` (`index.mjs:10-62`) is a component `forwardRef` makes as the module loads. It reads its
    // props, unwraps a lazy child by React's `use`, and answers `cloneElement` of its one child with
    // the props of both: `mergeProps` (80-105) writes the copy it makes, and joins the two handlers
    // of an event into one, called on the event and not as it renders; `concatAriaDescribedby`
    // (125-134) fills a `Set` of its own. What it writes of what it is handed is a `ref`, as React
    // commits (`setRef`, `react-compose-refs/dist/index.mjs:6-12`), in the browser. It calls a
    // function it is handed in one place (76): the `children` of a `Slottable` of a `child`, an
    // export that is not listed. `SLOTTABLE_IDENTIFIER` and `REACT_LAZY_TYPE` are symbols of the
    // global registry, `Symbol.for`, which hold nothing.
    modules: {
      '@radix-ui/react-compose-refs/dist/index.js': {
        digest: '1852eaec18dce998',
        keeps: [
          '__create (made)',
          'index_exports (handed)',
          '__toESM (handed)',
          'setRef (handed)',
          'composeRefs (handed)',
          'useComposedRefs (handed)',
        ],
        reads: WRAPPER.requiring,
        writes: WRAPPER.module,
      },
      '@radix-ui/react-compose-refs/dist/index.mjs': {
        digest: 'b2d325c2cb3f9423',
        keeps: [
          '__defProp (made)',
          'setRef (handed)',
          'composeRefs (handed)',
          'useComposedRefs (handed)',
        ],
      },
      '@radix-ui/react-slot/dist/index.js': {
        digest: 'a38fe42ee681127d',
        keeps: [
          '__create (made)',
          'index_exports (handed)',
          '__toESM (handed)',
          'createSlot (handed)',
          'createSlottable (handed)',
          '__name (handed)',
          'mergeProps (handed)',
          'getElementRef (handed)',
          'isSlottable (handed)',
          'concatAriaDescribedby (handed)',
        ],
        reads: WRAPPER.requiring,
        writes: WRAPPER.module,
      },
      '@radix-ui/react-slot/dist/index.mjs': {
        digest: '965e9d435b7b468f',
        keeps: [
          '__defProp (made)',
          'createSlot (handed)',
          'createSlottable (handed)',
          '__name (handed)',
          'mergeProps (handed)',
          'getElementRef (handed)',
          'isSlottable (handed)',
          'concatAriaDescribedby (handed)',
        ],
      },
      '@radix-ui/utils/dist/react.js': {
        digest: 'd3ba03a8ce4347fd',
        keeps: [
          '__create (made)',
          'react_exports (handed)',
          '__toESM (handed)',
          'isLazyComponent (handed)',
          'useUnwrappedLazy (handed)',
        ],
        reads: WRAPPER.requiring,
        writes: WRAPPER.module,
      },
      '@radix-ui/utils/dist/react.mjs': {
        digest: 'b407cbed955389b2',
        keeps: ['__defProp (made)', 'isLazyComponent (handed)', 'useUnwrappedLazy (handed)'],
      },
      '@radix-ui/utils/dist/type-checking.js': {
        digest: '2ed954deacfd257f',
        keeps: [
          '__defProp (made)',
          'type_checking_exports (handed)',
          'isFunction (handed)',
          'isPromiseLike (handed)',
        ],
        reads: WRAPPER.module,
        writes: WRAPPER.module,
      },
      '@radix-ui/utils/dist/type-checking.mjs': {
        digest: '5763559b91abed83',
        keeps: ['__defProp (made)', 'isFunction (handed)', 'isPromiseLike (handed)'],
      },
    },
    outside: ['react'],
  },
  'class-variance-authority': {
    loads: everywhere('class-variance-authority/dist/index.mjs'),
    // `cx` is `clsx` itself (`index.mjs:17`). `cva(base, config)` (18-55) answers a function that
    // holds the two and, each time it is called, reads them and its props into lists and an object
    // of its own, `acc` (29-36), and joins them by `cx`: it writes neither, and keeps nothing.
    modules: {
      ...CLSX,
      'class-variance-authority/dist/index.js': {
        digest: '791247ee43648f73',
        // `require('clsx')`, and the function SWC writes the exports by (`index.js:19-32`).
        keeps: ['_clsx (made)', '_export (handed)'],
        reads: ['exports', 'require'],
        writes: WRAPPER.exports,
      },
      'class-variance-authority/dist/index.mjs': { digest: '3e9deb8098962350' },
    },
    outside: [],
  },
  'client-only': {
    // `index.js` is empty, and `error.js` throws as it loads: a Server Component that imports the
    // package fails the build. Next.js loads its own copies of both, which are the same.
    loads: { ...everywhere('client-only/index.js'), 'Server Components': 'client-only/error.js' },
    modules: {
      'client-only/error.js': { digest: '7d211552731db17e' },
      'client-only/index.js': { digest: 'e3b0c44298fc1c14' },
    },
    outside: [],
  },
  clsx: { loads: everywhere('clsx/dist/clsx.mjs'), modules: CLSX, outside: [] },
  cn: {
    loads: everywhere('cn/dist/index.js'),
    // `cn` answers a text of the texts it joins of its arguments, as `clsx` does (`engine.js`,
    // `resolveValue` and `joinArgs`, 739-779), and of the tables of Tailwind's classes it was
    // published with (`tables.js`), which it only reads. It is handed nothing else: no `cn` of a
    // prefix, of tables or of validators of the application's is this one, but what `createEngine`
    // and `cn/engine` make, which are not listed; and `cn build`, of `cn/next` and `cn/vite`, writes
    // such tables into the application and no file of the package's.
    //
    // It keeps memos, of which each holds what would be answered anew, by the whole of what it is
    // asked by:
    // - of a text merged, `cache` and `cacheMap` (646-716), by the text; `door`, a table of the
    //   texts' hashes, says only whether to keep one.
    // - of a class (`memoStr` and beside it, 269-290, 425-444), by the class, compared letter by
    //   letter past its hash: its group, its modifiers' number and whether it has a postfix. The
    //   numbers of modifiers and of a property in brackets (`ctxByHash`, `ctxByCanon`, `dynByHash`,
    //   209-268) are given in the order they are met, and compared with one another alone, within
    //   one merge; where there are 4,096 of either the table is made anew, and the memo of classes
    //   with it, before a merge and not in one (380-390).
    // - of the arguments of a call, the texts of each (`argCache`, `lastHit`, `churnKey`, 792-961),
    //   compared whole: the answer of them joined.
    // The rest of what it keeps (`tok…`, `keep`, `ckpt…`, `claim…`, 291-339) each merge writes before
    // it reads it, or tells by its `epoch` from another's. `IS_JSC` (2), the engine it runs in, says
    // which of two memos of a text it keeps, a `Map` or an object of no prototype.
    //
    // That is of a call that ends. One cut short by a stack that overflows as the numbers are made
    // anew (380-390) or the room for classes grows (301-314) leaves what later calls answer wrong:
    // classes lost of the caller's own text, never another's. React's render was given such an
    // overflow some thousands of times and answered right: a known limit. And `cn/tables` exports
    // the tables themselves, which are not listed: code that wrote them would change what `cn`
    // answers.
    modules: {
      'cn/dist/engine.cjs': {
        digest: '9fbe203d2bd5f618',
        reads: WRAPPER.exports,
        writes: WRAPPER.exports,
      },
      'cn/dist/engine.js': { digest: '5733f4d762fb79b2' },
      'cn/dist/index.cjs': {
        digest: '7aa57fa30823797f',
        keeps: ['require_tables (made)', 'require_tables (handed)', 'instance (handed)'],
        reads: ['exports', 'require'],
        writes: WRAPPER.exports,
      },
      'cn/dist/index.js': {
        digest: '7f6b0ec6ac5e5a56',
        // The tables, and the engine made of them, each handed to the package's own function.
        keeps: ['instance (made)', 'tables_generated_default (handed)', 'instance (handed)'],
      },
      'cn/dist/tables.cjs': {
        digest: 'ef3f7ca775ea46fe',
        keeps: CN_TABLES,
        reads: WRAPPER.module,
        writes: WRAPPER.module,
      },
      'cn/dist/tables.js': { digest: 'b3471603bc2ca171', keeps: CN_TABLES },
    },
    outside: [],
  },
  'lucide-react': {
    // Node takes the first condition it holds, `node`: the whole package in one module.
    loads: {
      ...everywhere('lucide-react/dist/esm/lucide-react.mjs'),
      'the authority in Node': 'lucide-react/dist/cjs/lucide-react.js',
    },
    // An icon is a component `createLucideIcon` makes of its name and its nodes as the module loads
    // (`createLucideIcon.mjs:6-20`), which renders `Icon`, a Client Component, of them and its
    // props. `Icon` (`Icon.mjs:16-67`) reads its props and `LucideContext`, React's
    // (`context.mjs:5, 28`), and answers the `svg` of both: `buildLucideIconNode` (7-58) reads the
    // icon's nodes and `defaultAttributes`, writes the object it makes of them alone (22-25), and
    // hands each node's attributes to `createElement`, which copies them. `mergeClasses` (1-10)
    // fills a `Set` of its own. Nothing calls back, reads a clock, or writes past its own values but
    // the component's `displayName`, as it is made. `LucideContext`'s default is one `{}`, which
    // the exported `useLucideContext` answers (`context.mjs:5, 28`): the package writes none of it,
    // and an application that does writes what a hook answers, a known limit (`AGENTS.md`, "A
    // component that writes into a value it is handed").
    modules: {
      // The same code in one module: each icon's nodes (`__iconData$…`, which the suite leaves out
      // of what it keeps) and its component a constant of it, and all of them in one frozen object.
      'lucide-react/dist/cjs/lucide-react.js': {
        digest: '9ea222ae151a548f',
        keeps: ['react (made)', 'react (handed)'],
        reads: ['require', 'exports'],
        writes: WRAPPER.exports,
      },
      'lucide-react/dist/esm/Icon.mjs': { digest: 'd945b5b991f538e3' },
      'lucide-react/dist/esm/context.mjs': { digest: '8213d2b580921e41' },
      'lucide-react/dist/esm/createLucideIcon.mjs': { digest: '0887b16fa8f61d33' },
      // The whole of the icons by their names, which the package exports as `icons`.
      'lucide-react/dist/esm/icons/index.mjs': { digest: '3d1a1b6be961b024' },
      'lucide-react/dist/esm/lucide-react.mjs': { digest: '65c0903c9bd13576' },
      'lucide-react/dist/esm/shared/src/build/buildLucideIconForReact.mjs': {
        digest: '5fac91c35249ec7e',
      },
      'lucide-react/dist/esm/shared/src/build/buildLucideIconNode.mjs': {
        digest: '4a5967d7d9408ccc',
      },
      'lucide-react/dist/esm/shared/src/build/defaultAttributes.mjs': {
        digest: '649c7a3e22fd8e24',
      },
      'lucide-react/dist/esm/shared/src/utils/hasA11yProp.mjs': { digest: 'cbf5f5d591bc8b29' },
      'lucide-react/dist/esm/shared/src/utils/mergeClasses.mjs': { digest: '87f1f05c6c150a3e' },
      'lucide-react/dist/esm/shared/src/utils/toCamelCase.mjs': { digest: 'bb8d01fe75dfd181' },
      'lucide-react/dist/esm/shared/src/utils/toKebabCase.mjs': { digest: 'eb63ef7fd5f08930' },
      'lucide-react/dist/esm/shared/src/utils/toLucideIconData.mjs': { digest: '6fbc77c4a96fc0e2' },
      'lucide-react/dist/esm/shared/src/utils/toPascalCase.mjs': { digest: '0e0ede2036575d98' },
    },
    outside: ['react'],
  },
  'tailwind-merge': {
    loads: everywhere('tailwind-merge/dist/bundle-mjs.mjs'),
    // One module. Its table of classes, `getDefaultConfig` (639-3415), answers an object it makes
    // anew at each call, of texts, lists, the module's validators and the getters of its theme.
    //
    // `twJoin` (461-492) joins its arguments, texts and lists of them, into a text of its own.
    //
    // `twMerge` (3471) is the function `createTailwindMerge(getDefaultConfig)` answers (493-517),
    // which keeps what it makes at its first call: the configuration's lookup tables, written as they
    // are made alone (`createClassMap`, 108-180), and a memo, `createLruCache(500)` (184-222), by the
    // text asked, of the text it answered. `mergeClassList` (374-449) makes that text of the text
    // asked and the tables, and of nothing else: the memo holds its own pure answers, and an answer
    // of it is what a call that finds none makes. A text is all that leaves.
    modules: {
      'tailwind-merge/dist/bundle-cjs.js': {
        digest: '1cbe7fd4e2efa104',
        keeps: MERGE_KEEPS,
        reads: WRAPPER.exports,
        writes: WRAPPER.exports,
      },
      'tailwind-merge/dist/bundle-mjs.mjs': { digest: '32ca2580bd04de5b', keeps: MERGE_KEEPS },
    },
    outside: [],
  },
};

/** How each icon's module is written: its nodes, and the component made of them, its one default. */
export const ICON =
  /^import createLucideIcon from '\.\.\/createLucideIcon\.mjs';\n\nconst __iconData = \{\n[\s\S]*\n\};\n__iconData\.node;\nconst (?<name>\w+) = createLucideIcon\(__iconData\);\n\nexport \{ __iconData, \k<name> as default \};\n\/\/# sourceMappingURL=[\w.-]+\n?$/u;

/** How many icons `lucide-react` 1.91.0 has, beside the other names of each. */
export const ICONS = 2184;
