import type { Findings } from './installed-packages.ts';
import type { Reading } from './known-readings.ts';

/**
 * What `radix-ui` was read as, the barrel itself: its `Slot` is `@radix-ui/react-slot` whole,
 * `import * as Slot`, whose modules are read there (`known-readings.ts`). The list names an export
 * and not a member of it, so the claim is of each member (`react-slot/dist/index.mjs`): `Slot` and
 * `Root`, one component; `Slottable` (72), which answers its children or, given a `child`, what its
 * children, a function, answer of it (66) — a render prop, the application's own function called of
 * what the application hands beside it, as the part renders, and read where it is written as any
 * code of its module is; and `createSlot` and `createSlottable` (10-71), which answer a new component
 * at each call, hold nothing of a call, and write that component alone.
 */
export const RADIX_UI: Reading = {
  loads: {
    'Server Components': 'radix-ui/dist/index.mjs',
    'the authority in Node': 'radix-ui/dist/index.mjs',
    'the authority in a Durable Object': 'radix-ui/dist/index.mjs',
    'the browser': 'radix-ui/dist/index.mjs',
    'the server’s render': 'radix-ui/dist/index.mjs',
  },
  modules: {
    'radix-ui/dist/index.js': {
      digest: '66d788c76436b93f',
      keeps: ['__create (made)', 'index_exports (handed)', '__toESM (handed)'],
      reads: ['module', 'require'],
      writes: ['module'],
    },
    'radix-ui/dist/index.mjs': { digest: '769be43d16c4b1d4' },
  },
  outside: ['react', 'react/jsx-runtime', 'react-dom'],
};

/** What a package that is a barrel of others loads beside what one export of it reaches. */
interface Beside {
  /** Each package, with its version, and the start of a digest of its modules read. */
  readonly packages: Readonly<Record<string, string>>;
  /**
   * What the rules find in its modules, past the names of a CommonJS wrapper: what each reads as it
   * loads that nothing tracks, and what it writes, as it loads or later.
   */
  readonly modules: Readonly<Record<string, Partial<Pick<Findings, 'reads' | 'writes'>>>>;
}

/**
 * What `radix-ui` loads beside its `Slot`. The package is a barrel
 * of every primitive of Radix's, `import * as Slot from '@radix-ui/react-slot'` one of thirty-five,
 * which Next.js asks for whole, as its `optimizePackageImports` names no `radix-ui`. A bundler may
 * leave what is not used out of a production build, as each of Radix's packages says it has no
 * effect as it loads; nothing here rests on it. No listed export calls these modules, so what is
 * read of them is what they do as they load, and whether one writes what `Slot` reads.
 *
 * Read by hand, of each module, was its top level, and each function it calls there. What they do,
 * beside naming their functions, is to make constants: texts, lists and objects of them; a component
 * of `forwardRef` or `memo`, or of `createSlot` and `createSlottable`, which make a new one at each
 * call; a context of React's, and `createContextScope`'s and `createCollection`'s functions over new
 * ones; a `Map`, a `Set`, a `WeakMap` or a counter that code of the browser fills later
 * (`react-dismissable-layer`, `react-focus-guards`, `@radix-ui/utils/aria-hidden`, `get-nonce`,
 * `use-sidecar`); and a hook chosen by whether there is a `document`. None writes into what it
 * imports, nor into `Slot`. What of them writes a global:
 *
 * - `tslib.js`, which Node's `require` loads for `react-remove-scroll` and what that depends on:
 *   each of its helpers, a function that holds nothing, into the global object as it loads, beside
 *   its exports (`tslib.js:48-70`; `GLOBALS_IN_NODE`). The rules miss it, as it writes by a name a
 *   function is handed, and the suite's run in Node finds it. A bundle of the conditions Next.js
 *   and a Durable Object's build resolve by takes `tslib.es6.mjs`, which writes none.
 * - The `umd.js` files, one of their names where a script tag loads them: Node's `require` and a
 *   bundle take their first branch, `exports`.
 * - `@radix-ui/react-primitive`, one by a symbol, `window[Symbol.for('radix-ui')] = true`, each time
 *   a primitive renders where there is a `window` (34-36), the same value always. The others write
 *   into `document`, in effects and handlers.
 * - `react-remove-scroll`'s `aggresiveCapture` adds a listener to `window` and takes it away, where
 *   there is one.
 *
 * `radix-ui` and Radix's own packages name each other by exact versions, but `react-remove-scroll`
 * (`^2.7.2`) and `@floating-ui/react-dom` (`^2.0.0`) by a range, and so do those what they depend
 * on: an application may load another than was read here.
 */
export const BESIDE_SLOT: Beside = {
  modules: {
    '@floating-ui/core/dist/floating-ui.core.umd.js': {
      reads: ['define', 'globalThis', 'self'],
      writes: ['FloatingUICore'],
    },
    '@floating-ui/dom/dist/floating-ui.dom.umd.js': {
      reads: ['define', 'globalThis', 'self'],
      writes: ['FloatingUIDOM'],
    },
    '@floating-ui/react-dom/dist/floating-ui.react-dom.esm.js': { reads: ['document'] },
    '@floating-ui/react-dom/dist/floating-ui.react-dom.mjs': { reads: ['document'] },
    '@floating-ui/react-dom/dist/floating-ui.react-dom.umd.js': {
      reads: ['define', 'globalThis', 'self'],
      writes: ['FloatingUIReactDOM'],
    },
    '@radix-ui/react-dismissable-layer/dist/index.js': { writes: ['document'] },
    '@radix-ui/react-dismissable-layer/dist/index.mjs': { writes: ['document'] },
    '@radix-ui/react-hover-card/dist/index.js': { writes: ['document'] },
    '@radix-ui/react-hover-card/dist/index.mjs': { writes: ['document'] },
    '@radix-ui/react-primitive/dist/index.js': { writes: ['every global'] },
    '@radix-ui/react-primitive/dist/index.mjs': { writes: ['every global'] },
    '@radix-ui/react-scroll-area/dist/index.js': { writes: ['document'] },
    '@radix-ui/react-scroll-area/dist/index.mjs': { writes: ['document'] },
    '@radix-ui/react-use-layout-effect/dist/index.js': { reads: ['globalThis'] },
    '@radix-ui/react-use-layout-effect/dist/index.mjs': { reads: ['globalThis'] },
    '@radix-ui/utils/dist/can-use-dom.js': { reads: ['window'] },
    '@radix-ui/utils/dist/can-use-dom.mjs': { reads: ['window'] },
    'detect-node-es/es5/node.js': { reads: ['process'] },
    'detect-node-es/esm/node.js': { reads: ['process'] },
    'react-remove-scroll/dist/es2015/aggresiveCapture.js': { reads: ['window'] },
    'react-remove-scroll/dist/es2015/SideEffect.js': { writes: ['document'] },
    'react-remove-scroll/dist/es5/aggresiveCapture.js': { reads: ['window'] },
    'react-remove-scroll/dist/es5/SideEffect.js': { writes: ['document'] },
    'tslib/tslib.es6.mjs': { reads: ['SuppressedError'] },
    'tslib/tslib.js': { reads: ['global', 'self', 'define'] },
    'use-callback-ref/dist/es2015/useMergeRef.js': { reads: ['window'] },
    'use-callback-ref/dist/es5/useMergeRef.js': { reads: ['window'] },
  },
  packages: {
    '@floating-ui/core@1.8.0': 'f207d1adc001e944',
    '@floating-ui/dom@1.8.0': 'd16c5290c0835bdd',
    '@floating-ui/react-dom@2.1.9': '7eeb7cb1c93f69ea',
    '@floating-ui/utils@0.2.12': '69e9997147848d83',
    '@radix-ui/react-accessible-icon@1.2.3': 'ab148c9a48b4a784',
    '@radix-ui/react-accordion@1.3.4': '4b7b457bdd72205a',
    '@radix-ui/react-alert-dialog@1.2.4': '1ea1f6d3806541b0',
    '@radix-ui/react-arrow@1.1.20': 'ae82f033b2b2d753',
    '@radix-ui/react-aspect-ratio@1.2.3': 'cbb7d2d560f790ea',
    '@radix-ui/react-avatar@1.3.4': '4cd210558f2c8d34',
    '@radix-ui/react-checkbox@1.4.4': '7f1dd460bb141d71',
    '@radix-ui/react-collapsible@1.2.4': '1eb51756e40a7847',
    '@radix-ui/react-collection@1.2.3': '4b3ce2ffad2f9bad',
    '@radix-ui/react-context-menu@2.4.4': '26f39e3ab86ff832',
    '@radix-ui/react-context@1.3.2': '015db4192fb786f0',
    '@radix-ui/react-dialog@1.3.4': 'ea2eb08525289883',
    '@radix-ui/react-direction@1.2.2': 'a8e65fa5169752f6',
    '@radix-ui/react-dismissable-layer@1.2.4': '35fbacb391046263',
    '@radix-ui/react-dropdown-menu@2.2.4': 'ab7e866fb6f230dc',
    '@radix-ui/react-focus-guards@1.2.2': 'eb893b2455cd5dd1',
    '@radix-ui/react-focus-scope@1.3.4': 'dce8bb6794f3077b',
    '@radix-ui/react-form@0.3.3': '26f51bcddd680ba0',
    '@radix-ui/react-hover-card@1.2.4': '215c33e91200cc4a',
    '@radix-ui/react-id@1.1.6': 'a0ac8f907d04facd',
    '@radix-ui/react-label@2.1.20': '4e0b85f009162c58',
    '@radix-ui/react-menu@2.2.4': 'cde79721bbf4994c',
    '@radix-ui/react-menubar@1.2.4': '1c83a1f92e09bfce',
    '@radix-ui/react-navigation-menu@1.4.4': '2ba6fc743e91f837',
    // eslint-disable-next-line sonarjs/no-hardcoded-passwords -- The digest of a package so named.
    '@radix-ui/react-one-time-password-field@0.2.4': '803b2dcfc26e8e08',
    // eslint-disable-next-line sonarjs/no-hardcoded-passwords -- The digest of a package so named.
    '@radix-ui/react-password-toggle-field@0.2.4': '911fc4d71cdfb3b3',
    '@radix-ui/react-popover@1.3.4': '943d1360eac9b5f6',
    '@radix-ui/react-popper@1.4.3': '0d879eaf4bf48425',
    '@radix-ui/react-portal@1.2.3': '4d5ec447ff6673e7',
    '@radix-ui/react-presence@1.1.13': '2293de56e697b8b2',
    '@radix-ui/react-primitive@2.2.3': '149dfaf153226969',
    '@radix-ui/react-progress@1.2.4': '0c1f111182bea0a6',
    '@radix-ui/react-radio-group@1.5.4': 'cfa11aa65ae5076a',
    '@radix-ui/react-roving-focus@1.2.4': '0dee54ce31959742',
    '@radix-ui/react-scroll-area@1.4.3': 'acad5aa30fb58fe8',
    '@radix-ui/react-select@2.4.4': '58b5f71ccf16c887',
    '@radix-ui/react-separator@1.2.3': '4b9952ca70e8a323',
    '@radix-ui/react-slider@1.6.4': '93059d4cfbf46e9d',
    '@radix-ui/react-switch@1.4.4': 'c43d46135016cf90',
    '@radix-ui/react-tabs@1.2.4': '6c3197cceb910a64',
    '@radix-ui/react-toast@1.3.4': '7fbbbf08eebf07cb',
    '@radix-ui/react-toggle-group@1.2.4': 'fa57b4d6bccdb3cc',
    '@radix-ui/react-toggle@1.2.4': '4898bf460ab10a21',
    '@radix-ui/react-toolbar@1.2.4': 'b7349a37d95e3d05',
    '@radix-ui/react-tooltip@1.4.4': '0edb4a320ff7aa56',
    '@radix-ui/react-use-callback-ref@1.1.7': '69f1821d9c57e1ce',
    '@radix-ui/react-use-controllable-state@1.3.3': '7bd8f93550b61586',
    '@radix-ui/react-use-effect-event@0.0.7': '4432d4afdfb06e38',
    '@radix-ui/react-use-is-hydrated@0.1.5': 'df562da73fdb5824',
    '@radix-ui/react-use-layout-effect@1.1.6': '9c61348d07c0a166',
    '@radix-ui/react-use-previous@1.1.6': '35b1e3c52123a599',
    '@radix-ui/react-use-size@1.1.7': '55c5427920bbbdf8',
    '@radix-ui/react-visually-hidden@1.2.16': 'ed63fcaa6aa2807e',
    '@radix-ui/utils@0.0.5': '57c3d3e399fc4997',
    'detect-node-es@1.1.0': '7c10fc4afd362060',
    'get-nonce@1.0.1': 'de17a99b755b8257',
    'react-remove-scroll-bar@2.3.9': '3352095758206f9d',
    'react-remove-scroll@2.7.2': '60c3daf4bc8a43a4',
    'react-style-singleton@2.2.3': '64724b6a89e61b98',
    'tslib@2.8.1': '136e7c9beab1d287',
    'use-callback-ref@1.3.3': '156b13e6dabcd8be',
    'use-sidecar@1.1.3': 'b0ad200ab40aa69e',
  },
};

/** The globals `tslib.js` writes as Node loads `radix-ui`, each a function of its own. */
export const GLOBALS_IN_NODE = [
  '__addDisposableResource',
  '__assign',
  '__asyncDelegator',
  '__asyncGenerator',
  '__asyncValues',
  '__await',
  '__awaiter',
  '__classPrivateFieldGet',
  '__classPrivateFieldIn',
  '__classPrivateFieldSet',
  '__createBinding',
  '__decorate',
  '__disposeResources',
  '__esDecorate',
  '__exportStar',
  '__extends',
  '__generator',
  '__importDefault',
  '__importStar',
  '__makeTemplateObject',
  '__metadata',
  '__param',
  '__propKey',
  '__read',
  '__rest',
  '__rewriteRelativeImportExtension',
  '__runInitializers',
  '__setFunctionName',
  '__spread',
  '__spreadArray',
  '__spreadArrays',
  '__values',
] as const;
