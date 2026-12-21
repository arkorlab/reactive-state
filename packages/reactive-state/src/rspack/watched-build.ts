import { realpathSync } from 'node:fs';
import path from 'node:path';

import { LOADER } from '../next/config.ts';
import { PROPERTY_BUILD_DEFINE } from '../next/property-build.ts';
import { PENDING } from '../no-authority/build-id.ts';
import {
  OWN_PACKAGE,
  packageNamed,
  packageOf,
  runtimeFileRefusal,
} from '../no-authority/bundled-modules.ts';
import { inert } from '../no-authority/inert.ts';

/**
 * What Rspack's rule checks of a production build of rshono's before its roots select their
 * clients' props: Rspack's own plugins and options that change
 * what a module holds — a define that reads a module, a module provided or replaced, a store of
 * virtual modules, a reader of files of a plugin's — and, of each module of a file the compile read
 * and of the runtime's own, the loaders that ran on it, each of a list that keeps what a client
 * reads, and how its imports resolved: each the compile followed to the file it read, and each
 * request of the runtime to its own package, in the bundle.
 */

/** A loader as a module Rspack built lists it: its path, then its options' ident or query. */
interface LoaderItem {
  readonly loader: string;
}

/** An import of a module Rspack built, of the request the code names. */
export interface BuiltDependency {
  readonly request?: string | undefined;
}

/** A block of a module's imports: its own, and those of each block inside it (`import()`). */
interface BuiltBlock {
  readonly dependencies: readonly BuiltDependency[];
  readonly blocks: readonly BuiltBlock[];
}

/** A module Rspack built, as the rule reads it. */
export interface BuiltModule extends BuiltBlock {
  /** Its whole request, of the loaders that run on it, as `module.noParse` reads it. */
  readonly request?: string | undefined;
  readonly resource?: string | undefined;
  readonly type?: string | undefined;
  readonly matchResource?: string | undefined;
  readonly loaders?: readonly LoaderItem[] | undefined;
  /** Of an external module, the request it stands for. */
  readonly userRequest?: string | undefined;
}

/** The options of each loader of a configuration's rules, by its ident, as Rspack keeps them. */
export interface RuleTables {
  readonly references?: ReadonlyMap<string, unknown> | undefined;
  readonly builtinReferences?: ReadonlyMap<string, unknown> | undefined;
}

/** A plugin of Rspack's own, as a compiler holds it once applied: by whomever it was applied. */
export interface BuiltinPlugin {
  readonly name: string;
  readonly options?: unknown;
}

/** What a module check is told of the compiler that built it. */
export interface ModuleReading {
  /** Whether `module` is a module of a file of Rspack's (`NormalModule`). */
  readonly isNormal: (module: unknown) => module is BuiltModule;
  readonly tables: RuleTables;
  /** Whether Rspack parses no import of `module` (`module.noParse`). */
  readonly unparsed: (module: BuiltModule) => boolean;
  /** `file` as a refusal names it. */
  readonly named: (file: string) => string;
}

/** Rspack's plugins that change what a module holds, which no check can follow. */
const CHANGING_PLUGINS: ReadonlyMap<string, string> = new Map([
  ['ContextReplacementPlugin', 'Rspack replaces a context of modules (`ContextReplacementPlugin`)'],
  [
    'NormalModuleReplacementPlugin',
    'Rspack replaces a module of another (`NormalModuleReplacementPlugin`)',
  ],
  ['ProvidePlugin', 'Rspack provides a module to each module that names it (`ProvidePlugin`)'],
]);

/** What a refusal says of SWC's options that change what a module reads. */
interface Kept {
  readonly [key: string]: Kept | true;
}

/**
 * The options of Rspack's SWC loader that keep what a module reads, as TypeScript's, JSX's and the
 * syntax's lowering do, and React's Server Components, which make a client a reference to it — and
 * the normal form Rspack gives them (`disableAllLints`). Any other, a plugin of SWC's, an optimizer,
 * paths of its own or an import rewritten, changes it.
 */
const KEPT_SWC: Kept = {
  detectSyntax: true,
  env: true,
  isModule: true,
  jsc: {
    experimental: { disableAllLints: true, keepImportAttributes: true },
    externalHelpers: true,
    keepClassNames: true,
    loose: true,
    parser: true,
    target: true,
    transform: {
      decoratorMetadata: true,
      decoratorVersion: true,
      legacyDecorator: true,
      react: {
        development: true,
        importSource: true,
        pragma: true,
        pragmaFrag: true,
        runtime: true,
        throwIfNamespace: true,
        useBuiltins: true,
        useSpread: true,
      },
      useDefineForClassFields: true,
    },
  },
  // The kind of module it writes, and its interop: not `resolveFully` or `outFileExtension`, which
  // rewrite what an import names.
  module: {
    allowTopLevelThis: true,
    exportInteropAnnotation: true,
    ignoreDynamic: true,
    importInterop: true,
    lazy: true,
    noInterop: true,
    preserveImportMeta: true,
    strict: true,
    strictMode: true,
    type: true,
  },
  rspackExperiments: { reactServerComponents: true },
  sourceMap: true,
  sourceMaps: true,
};

/** The prelude rshono's `env-shadow-loader` writes: a `process` of the public environment alone. */
const RSHONO_PRELUDE =
  /^const process = Object\.assign\(Object\.create\(globalThis\.process \?\? Object\.prototype\), \{ env: (?<env>\{.*\}) \}\); $/su;

/**
 * The file of `resource`, a module's, by its real path: Rspack writes a `#` of its path after a
 * zero-width space (`\u200B#`), which a query's or a fragment's is not.
 */
export function fileOfResource(resource: string): string {
  return realOf(resource.replaceAll('\u{200B}#', '#'));
}

/** `file` by its real path, as Rspack names a module, or as it is where it is not there. */
export function realOf(file: string): string {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file the compile read, or Rspack built.
    return realpathSync(file);
  } catch {
    return file;
  }
}

/**
 * What of `definitions`, a define's, refuses the selection, if anything does: a value that reads
 * what a module holds, a function Rspack makes code of among them, or a value of the runtime's
 * global but the package's own stand-in.
 */
function definedRefusal(definitions: unknown, at: string): string | undefined {
  if (definitions === null || typeof definitions !== 'object') return undefined;
  for (const [key, value] of Object.entries(definitions)) {
    const name = at === '' ? key : `${at}.${key}`;
    if (name.endsWith(PROPERTY_BUILD_DEFINE) && value !== JSON.stringify(PENDING)) {
      return `a define gives \`${PROPERTY_BUILD_DEFINE}\` a value of its own`;
    }
    if (value !== null && typeof value === 'object') {
      const refusal = definedRefusal(value, name);
      if (refusal !== undefined) return refusal;
    } else if (typeof value === 'function' || !inert(value)) {
      // A function is code, which Rspack writes as its text (`(${String(value)})`).
      return `the define of \`${name}\` reads what a module holds`;
    }
  }
  return undefined;
}

/**
 * What of `plugins`, Rspack's own a compiler applied — by the configuration, or by a plugin as it
 * was applied, `optimization.nodeEnv`'s define among them — refuses the selection, if anything does.
 */
export function builtinRefusal(plugins: readonly BuiltinPlugin[] | undefined): string | undefined {
  if (plugins === undefined)
    return "Rspack's own plugins (`__internal__builtinPlugins`) cannot be read";
  for (const { name, options } of plugins) {
    const changing = CHANGING_PLUGINS.get(name);
    if (changing !== undefined) return changing;
    if (name === 'DefinePlugin') {
      const refusal = definedRefusal(options, '');
      if (refusal !== undefined) return refusal;
    }
  }
  return undefined;
}

/** A rule of a configuration's, as the rule reads it: its loaders, and the rules inside it. */
interface RuleShape {
  readonly loader?: unknown;
  readonly options?: unknown;
  readonly use?: unknown;
  readonly rules?: unknown;
  readonly oneOf?: unknown;
}

/** The ident `item`, a use of a rule's, gives its options, if it gives one: its own, or theirs. */
function identOf(item: unknown): string | undefined {
  if (item === null || typeof item !== 'object') return undefined;
  const { ident, options } = item as { readonly ident?: unknown; readonly options?: unknown };
  if (typeof ident === 'string' && ident !== '') return ident;
  if (options === null || typeof options !== 'object') return undefined;
  const own = (options as { readonly ident?: unknown }).ident;
  return typeof own === 'string' && own !== '' ? own : undefined;
}

/** Whether `rule` names a loader of its own, as Rspack reads it: of any but none, `''` among it. */
function namesLoader({ loader }: RuleShape): boolean {
  return loader !== undefined && loader !== null && loader !== '' && loader !== false;
}

/** Each use of `rule`: of its `loader` and `options`, or of its `use`, one or a list. */
function usesOf(rule: RuleShape): readonly unknown[] {
  const { loader, options, use } = rule;
  if (namesLoader(rule)) return [{ loader, options }];
  return Array.isArray(use) ? use : [use];
}

/** What of `rule` refuses the selection, of the idents of the rules before it (`idents`). */
function ruleRefusal(rule: RuleShape, idents: Set<string>): string | undefined {
  if (!namesLoader(rule) && typeof rule.use === 'function') {
    return "a rule's `use` is a function, of whose loaders' options Rspack keeps one module's";
  }
  for (const item of usesOf(rule)) {
    const ident = identOf(item);
    if (ident === undefined) continue;
    // Rspack's own idents are of the place of a rule's use: given, it names another's options.
    if (ident.startsWith('ruleSet[')) {
      return `a loader's options are of an ident of Rspack's own form (\`${ident}\`)`;
    }
    if (idents.has(ident)) {
      return `two loaders' options are of one ident (\`${ident}\`), of which Rspack keeps one`;
    }
    idents.add(ident);
  }
  return undefined;
}

/**
 * What of `lists`, the rules of a configuration — its own and Rspack's defaults — refuses the
 * selection, of rules whose loaders' options the tables do not hold as each module was given
 * them: a `use` of a function, whose options of each module Rspack keeps by one ident, the last
 * module's; and an ident two loaders give, of which it keeps the last loader's options.
 */
export function rulesRefusal(...lists: readonly unknown[]): string | undefined {
  const idents = new Set<string>();
  const pending: unknown[] = [];
  for (const list of lists) {
    if (Array.isArray(list)) pending.push(...(list as unknown[]));
  }
  // Of every entry: an optional rule of none, which Rspack keeps in the list, ends no walk.
  while (pending.length > 0) {
    const rule = pending.pop();
    if (rule === null || typeof rule !== 'object') continue;
    const shape = rule as RuleShape;
    const refusal = ruleRefusal(shape, idents);
    if (refusal !== undefined) return refusal;
    if (Array.isArray(shape.rules)) pending.push(...(shape.rules as unknown[]));
    if (Array.isArray(shape.oneOf)) pending.push(...(shape.oneOf as unknown[]));
  }
  return undefined;
}

/**
 * What of `options`, the SWC loader's, as `kept` takes them, refuses the selection: the first
 * option of no kept key, by its path. A feature turned off (`false`) changes nothing.
 */
export function swcRefusal(options: unknown, kept: Kept = KEPT_SWC, at = ''): string | undefined {
  if (options === null || typeof options !== 'object') return undefined;
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined || value === false) continue;
    const name = at === '' ? key : `${at}.${key}`;
    const keeps = kept[key];
    if (keeps === undefined) return `the SWC loader's \`${name}\` changes what a module reads`;
    if (keeps !== true) {
      const refusal = swcRefusal(value, keeps, name);
      if (refusal !== undefined) return refusal;
    }
  }
  return undefined;
}

/** What stands for options of no loader the tables name. */
const UNKNOWN = Symbol('unknown options');

/** The options of `loader`, by its ident in `tables` or its query: none of a loader of neither. */
function optionsOf(loader: string, tables: RuleTables): unknown {
  const ident = loader.indexOf('??');
  if (ident !== -1) {
    const key = loader.slice(ident + 2);
    if (tables.builtinReferences?.has(key) === true) return tables.builtinReferences.get(key);
    return tables.references?.has(key) === true ? tables.references.get(key) : UNKNOWN;
  }
  const query = loader.indexOf('?');
  if (query === -1) return {};
  try {
    return JSON.parse(loader.slice(query + 1)) as unknown;
  } catch {
    return UNKNOWN;
  }
}

/** A loader's path, but its options' ident or query. */
function pathOf(loader: string): string {
  const query = loader.indexOf('?');
  return query === -1 ? loader : loader.slice(0, query);
}

/** Whether `file` is rshono's loader of the name `name`, of its own package. */
function isRshono(file: string, name: string): boolean {
  return (
    path.basename(file) === name &&
    path.basename(path.dirname(file)) === 'builder' &&
    packageOf(file) === '@rshono/core'
  );
}

/** Whether `prelude`, rshono's `env-shadow-loader`'s option, is the one rshono writes. */
function isRshonoPrelude(prelude: unknown): boolean {
  if (typeof prelude !== 'string') return false;
  const env = RSHONO_PRELUDE.exec(prelude)?.groups?.['env'];
  if (env === undefined) return false;
  try {
    JSON.parse(env);
    return true;
  } catch {
    return false;
  }
}

/**
 * What of `loader`, which ran on a module of a file the compile read or of the runtime, refuses
 * the selection, if anything does: each loader that keeps what a client reads, and why —
 *
 * - the package's own (`loader.cjs`), which answers a component's source with its root's;
 * - Rspack's SWC loader, of the options that keep what a module reads (`KEPT_SWC`);
 * - rshono's `env-shadow-loader`, which writes a module of the server's rendering of clients a
 *   `process` of the public environment alone, and `NODE_ENV` as text, of rshono's own prelude;
 * - rshono's `page-entry-loader`, which writes a page a directive (`'use server-entry'`).
 */
function loaderRefusal(loader: string, tables: RuleTables): string | undefined {
  const file = pathOf(loader);
  if (file === LOADER || isRshono(file, 'page-entry-loader.cjs')) return undefined;
  const options = optionsOf(loader, tables);
  if (options === UNKNOWN) return `the options of the loader \`${file}\` cannot be read`;
  if (file === 'builtin:swc-loader') return swcRefusal(options);
  if (isRshono(file, 'env-shadow-loader.cjs')) {
    const { prelude } = (options ?? {}) as { readonly prelude?: unknown };
    return isRshonoPrelude(prelude)
      ? undefined
      : "rshono's `env-shadow-loader` writes a prelude of its own";
  }
  return `the loader \`${file}\` runs on a module the compile read`;
}

/**
 * What of `module`, a module of a file the compile read or of the runtime, refuses the selection,
 * if anything does: a module of no file of Rspack's, of no JavaScript, matched as another resource,
 * whose imports Rspack does not parse, or a loader that may change what it reads.
 */
export function moduleRefusal(
  module: BuiltModule,
  file: string,
  reading: ModuleReading,
): string | undefined {
  const named = reading.named(file);
  if (module.type?.startsWith('javascript/') !== true) {
    return `${named} is read as \`${String(module.type)}\``;
  }
  if (module.matchResource !== undefined) return `${named} is matched as another resource`;
  if (reading.unparsed(module)) return `Rspack parses no import of ${named} (\`module.noParse\`)`;
  const { loaders } = module;
  if (loaders === undefined) return undefined;
  for (const { loader } of loaders) {
    const refusal = loaderRefusal(loader, reading.tables);
    if (refusal !== undefined) return `${refusal} (${named})`;
  }
  return undefined;
}

/** Each import of `module`, of each block inside it too. */
function dependenciesOf(module: BuiltBlock): BuiltDependency[] {
  const found: BuiltDependency[] = [];
  const blocks: BuiltBlock[] = [module];
  while (blocks.length > 0) {
    const block = blocks.pop();
    if (block === undefined) continue;
    found.push(...block.dependencies);
    blocks.push(...block.blocks);
  }
  return found;
}

/** What an import of a module resolved to, as the rule reads the graph of Rspack's modules. */
export type Resolved = (dependency: BuiltDependency) => unknown;

/** An import the compile followed, of the module `from`, of `request`, to the file `file`. */
export interface Resolution {
  readonly from: string;
  readonly request: string;
  readonly file: string;
}

/** What `resolved`, a request of the runtime's `request`, refuses, if anything. */
function runtimeRefusal(
  request: string,
  resolved: unknown,
  reading: ModuleReading,
): string | undefined {
  const named = packageNamed(request);
  if (reading.isNormal(resolved) && resolved.resource !== undefined) {
    return runtimeFileRefusal(fileOfResource(resolved.resource), request);
  }
  const { identifier, userRequest } = (resolved ?? {}) as {
    readonly identifier?: unknown;
    readonly userRequest?: unknown;
  };
  // An external made of its own name is the package, but the runtime: the server's bundle holds
  // that. What it is made external as its identifier names (`external commonjs "react"`), not
  // `userRequest`, the import's.
  const target =
    typeof identifier === 'function' ? String(Reflect.apply(identifier, resolved, [])) : '';
  const own = userRequest === request && target.endsWith(` ${JSON.stringify(request)}`);
  if (own && named !== OWN_PACKAGE) return undefined;
  return 'is not in the bundle';
}

/** What a check of how a module resolved its imports is told. */
export interface ResolutionCheck {
  /** Each import the compile followed, by the real paths of its module and its file. */
  readonly resolutions: readonly Resolution[];
  /** Each request of the runtime the compile's outputs name. */
  readonly runtime: readonly string[];
  readonly resolved: Resolved;
  readonly reading: ModuleReading;
}

/** Each refusal of `dependencies`, of the module of `file`, of an import the compile followed. */
function followedRefusals(
  dependencies: readonly BuiltDependency[],
  file: string,
  { reading, resolutions, resolved }: ResolutionCheck,
): string[] {
  const refusals: string[] = [];
  for (const resolution of resolutions) {
    if (resolution.from !== file) continue;
    for (const dependency of dependencies) {
      if (dependency.request !== resolution.request) continue;
      const target = resolved(dependency);
      const to = reading.isNormal(target) ? target.resource : undefined;
      if (to === undefined || fileOfResource(to) !== resolution.file) {
        refusals.push(
          `\`${resolution.request}\` of ${reading.named(file)} resolves otherwise than the compile read`,
        );
      }
    }
  }
  return refusals;
}

/**
 * Each refusal of how `module`, of the file `file`, resolved its imports: of each the compile
 * followed (`resolutions`), to another than the file it read — a module of no file, an external,
 * or none, which a plugin made of it, among them; of each request of the runtime (`runtime`), to
 * another package, or out of the bundle. An import the module no longer names is none of it: a
 * client the server's components render as a reference to it, or an import of types alone.
 */
export function resolutionRefusals(
  module: BuiltModule,
  file: string,
  check: ResolutionCheck,
): string[] {
  const dependencies = dependenciesOf(module);
  const refusals = followedRefusals(dependencies, file, check);
  const { reading, resolved, runtime } = check;
  for (const dependency of dependencies) {
    const { request } = dependency;
    if (request === undefined || !runtime.includes(request)) continue;
    const refusal = runtimeRefusal(request, resolved(dependency), reading);
    if (refusal !== undefined) refusals.push(`\`${request}\` of ${reading.named(file)} ${refusal}`);
  }
  return refusals;
}
