import path from 'node:path';

import { readPropertyBuild } from '../compiler/property-build-record.ts';
import type { LoaderOptions } from '../next/config.ts';
import { PROPERTY_BUILD_DEFINE } from '../next/property-build.ts';
import { PENDING, rewritten } from '../no-authority/build-id.ts';
import {
  bytesDigestOf,
  fileBytesDigestOf,
  isOwnSource,
  sourceDigestOf,
} from '../no-authority/bundled-modules.ts';
import type {
  NoAuthorityProjectCompile,
  NoAuthorityProjectOptions,
} from '../no-authority/compile-project.ts';
import {
  type BuiltDependency,
  type BuiltinPlugin,
  type BuiltModule,
  builtinRefusal,
  fileOfResource,
  type ModuleReading,
  moduleRefusal,
  realOf,
  resolutionRefusals,
  rulesRefusal,
  type Resolution,
  type Resolved,
  type RuleTables,
} from './watched-build.ts';

/**
 * Rspack's rule's selection of props of a production build of rshono's: of the browser's compiler and the server's, each given the rule by rshono's
 * `rspack` hook, which says which it is (`isServer`) and that it builds (`isDev: false`). The
 * server's bundle holds the runtime, the rule's `externals` keeping it in, and its reading of the
 * build is defined a stand-in of a build's length that no build is (`PENDING`). Each compiler
 * compiles as its loader does, and checks Rspack's plugins and options and, of each module of a
 * file the compile read and of the runtime's own, the loaders that ran on it and how its imports
 * resolved (`watched-build.ts`), and that each file holds what the compile read; once both are
 * done — whichever ends last — the server's bundle is given the build's id in place of the stand-in
 * where nothing refused it, before rshono imports the bundle. Where anything did, the stand-in
 * stays, each root hands its props whole, and the build says why in one line. A build that watches
 * selects nothing, as the adapter defines nothing in development.
 */

type Properties = NonNullable<NoAuthorityProjectCompile['properties']>;

/** A compiler of rshono's build, as its hook names it. */
export type Side = 'client' | 'server';

/** What the selection saw of one compiler's run. */
interface Run {
  properties?: Properties | undefined;
  /** Each file the compile read that the compiler loaded, by its real path. */
  readonly loaded: Set<string>;
  /** Each file the compiler wrote, of the server's, and the digest of the bytes it wrote. */
  readonly files: Map<string, string>;
  readonly refusals: string[];
  done: boolean;
}

/** The selection of one build of rshono's: of its browser's compiler and its server's. */
export interface RspackSelection {
  /**
   * What refuses it whatever the build does: a server's compiler of no browser's, or a browser's
   * of two.
   */
  readonly fixed: string[];
  /** Each compiler the rule was given, by its side. */
  readonly configured: Set<Side>;
  readonly runs: Map<Side, Run>;
  /** Whether the last run of the build was checked: a run after it is another's. */
  finished: boolean;
}

/** A selection of a build anew, refused of `fixed` whatever the build does. */
export function selectionOf(fixed: readonly string[] = []): RspackSelection {
  return { configured: new Set(), finished: false, fixed: [...fixed], runs: new Map() };
}

/** A hook of Rspack's, as the plugin taps it: by its name, or of a stage of its own. */
interface Hook<Args extends unknown[]> {
  tap(
    options: string | { readonly name: string; readonly stage: number },
    handler: (...args: Args) => void,
  ): void;
}

/** An asynchronous hook of Rspack's, as the plugin taps it. */
interface AsyncHook<Args extends unknown[]> {
  tapPromise(name: string, handler: (...args: Args) => Promise<void>): void;
}

/** A compilation of Rspack's, as the plugin reads it. */
interface Compilation {
  readonly hooks: {
    readonly finishModules: Hook<[Iterable<unknown>]>;
    readonly childCompiler: Hook<[unknown, string, number]>;
  };
  readonly moduleGraph: { getResolvedModule(dependency: BuiltDependency): unknown };
  readonly needAdditionalPass?: boolean | undefined;
  readonly outputOptions: { readonly path?: string | undefined };
  getAssets(): readonly { readonly name: string; readonly source: { buffer(): Uint8Array } }[];
}

/** A compiler of Rspack's, as the plugin reads it. */
interface Compiler {
  readonly options: {
    readonly experiments?: { readonly useInputFileSystem?: unknown } | undefined;
    readonly module?:
      | { readonly noParse?: unknown; readonly rules?: unknown; readonly defaultRules?: unknown }
      | undefined;
  };
  readonly watchMode?: boolean | undefined;
  readonly hooks: {
    readonly beforeRun: Hook<[unknown]>;
    readonly watchRun: Hook<[unknown]>;
    readonly beforeCompile: AsyncHook<[unknown]>;
    readonly thisCompilation: Hook<[Compilation, unknown]>;
    readonly done: AsyncHook<[{ hasErrors(): boolean; readonly compilation: Compilation }]>;
  };
  readonly rspack: {
    readonly DefinePlugin: new (definitions: Record<string, string>) => {
      apply(compiler: unknown): void;
    };
    readonly NormalModule: (abstract new (...args: never[]) => unknown) & {
      getCompilationHooks(compilation: Compilation): { readonly readResource?: unknown };
    };
  };
  readonly __internal__builtinPlugins?: readonly BuiltinPlugin[] | undefined;
  readonly __internal__ruleSet?: RuleTables | undefined;
  readonly __internal__get_virtual_file_store?: (() => unknown) | undefined;
  getInfrastructureLogger(name: string): { info(message: string): void };
}

const NAME = 'reactive-state';

/** What a child compiler's run of the taps it takes of this compiler says. */
const CHILD_RUN = 'a plugin builds modules apart, of the run of a child compiler';

/** The run of `side` of `selection`: of the build anew, where its last run was checked. */
function started(selection: RspackSelection, side: Side): Run {
  if (selection.finished) {
    selection.runs.clear();
    selection.finished = false;
  }
  const run: Run = { done: false, files: new Map(), loaded: new Set(), refusals: [] };
  selection.runs.set(side, run);
  return run;
}

/** What `options`, the loader's, name of the project, as the compile takes them (`loader.cjs`). */
function projectOf(options: LoaderOptions): NoAuthorityProjectOptions {
  const { devApp, devSkip, out, root, src } = options;
  return {
    out,
    projectDir: root,
    src,
    ...(devApp !== undefined && { app: devApp }),
    ...(devSkip !== undefined && { skip: devSkip }),
  };
}

/** Whether `text` meets `condition`, one of `module.noParse`'s, as Rspack reads it. */
function meets(condition: unknown, text: string): boolean {
  if (condition === undefined) return false;
  if (condition instanceof RegExp) {
    // Anywhere in the text, as Rspack reads it, of a pattern of `g` or `y` too: of a copy of neither.
    const flags = condition.flags.replaceAll(/[gy]/gu, '');
    // eslint-disable-next-line security/detect-non-literal-regexp -- The configuration's own pattern, as Rspack compiles it.
    return new RegExp(condition.source, flags).test(text);
  }
  if (typeof condition === 'string') return text.startsWith(condition);
  if (typeof condition === 'function')
    return Boolean((condition as (text: string) => unknown)(text));
  return true;
}

/**
 * Whether a module is one Rspack parses no import of, of the configuration's `module.noParse`: of
 * its whole request, the loaders that run on it too, as Rspack reads the condition, or of its file.
 */
function unparsedOf(noParse: unknown): (module: BuiltModule) => boolean {
  const conditions: unknown[] = Array.isArray(noParse) ? noParse : [noParse];
  return ({ request, resource }) => {
    const texts = [request, resource].filter((text) => text !== undefined);
    return conditions.some((condition) => texts.some((text) => meets(condition, text)));
  };
}

/**
 * What of `compiler`, once its plugins are applied, refuses the selection whatever its modules
 * are: Rspack's own plugins (`builtinRefusal`), a file system of plugins' (`useInputFileSystem`),
 * a store of virtual modules, and a reader of modules' files of a plugin's (`readResource`).
 */
function compilerRefusal(compiler: Compiler, compilation: Compilation): string | undefined {
  const builtin = builtinRefusal(compiler.__internal__builtinPlugins);
  if (builtin !== undefined) return builtin;
  const { module } = compiler.options;
  const rules = rulesRefusal(module?.rules, module?.defaultRules);
  if (rules !== undefined) return rules;
  const files = compiler.options.experiments?.useInputFileSystem;
  if (files !== undefined && files !== false) {
    return 'Rspack reads files through a file system of plugins (`experiments.useInputFileSystem`)';
  }
  const store = compiler.__internal__get_virtual_file_store?.();
  if (store !== undefined && store !== null) {
    return 'Rspack keeps modules of no file (`VirtualModulesPlugin`)';
  }
  const hooks = compiler.rspack.NormalModule.getCompilationHooks(compilation);
  const readers = (
    hooks.readResource as { readonly _map?: ReadonlyMap<unknown, unknown> } | undefined
  )?._map;
  if (readers === undefined)
    return 'whether a plugin reads modules’ files (`readResource`) cannot be read';
  for (const hook of readers.values()) {
    const { taps } = hook as { readonly taps?: readonly unknown[] };
    if (taps !== undefined && taps.length > 0)
      return 'a plugin reads modules’ files itself (`readResource`)';
  }
  return undefined;
}

/** The plugin of the compiler of `side` of `selection`, of the loader's options `options`. */
export function selectionPlugin(
  selection: RspackSelection,
  side: Side,
  options: LoaderOptions,
): { readonly name: string; apply(compiler: unknown): void } {
  const root = options.root;
  const named = (file: string): string => path.relative(root, file).split(path.sep).join('/');
  return {
    apply(given) {
      const compiler = given as Compiler;
      if (side === 'server') {
        new compiler.rspack.DefinePlugin({
          [PROPERTY_BUILD_DEFINE]: JSON.stringify(PENDING),
        }).apply(compiler);
      }
      const logger = compiler.getInfrastructureLogger(NAME);
      const runOf = (): Run => selection.runs.get(side) ?? started(selection, side);
      const watchedOf = (): Watched => ({ compiler, named, options, run: runOf(), side });
      // A child compiler runs these of the taps it takes of this one: of its run, the run of this
      // compiler goes on, and what refused it stays.
      compiler.hooks.beforeRun.tap(NAME, (running) => {
        if (running === compiler) started(selection, side);
        else runOf().refusals.push(CHILD_RUN);
      });
      compiler.hooks.watchRun.tap(NAME, (running) => {
        const run = running === compiler ? started(selection, side) : runOf();
        run.refusals.push('a build that watches selects nothing');
      });
      compiler.hooks.beforeCompile.tapPromise(NAME, async () => {
        const run = runOf();
        try {
          const { compileNoAuthorityProject } = await import('../no-authority/compile-project.ts');
          const compile = await compileNoAuthorityProject(projectOf(options), {
            projectDir: options.devProjectDir ?? root,
            tsconfigPath: options.devTsconfigPath,
          });
          run.properties = compile.properties;
        } catch {
          // The loader tells the refusal, as it compiles the same application.
          run.refusals.push('the compile refused the application');
        }
      });
      // Before any other plugin's, which may make a child compiler as the compilation starts.
      const first = { name: NAME, stage: Number.MIN_SAFE_INTEGER };
      compiler.hooks.thisCompilation.tap(first, (compilation) => {
        compilation.hooks.finishModules.tap(NAME, (modules) => {
          checked(watchedOf(), compilation, modules);
        });
        // A child compiler builds modules of its own, of loaders and plugins no check reads.
        compilation.hooks.childCompiler.tap(NAME, (_child, name) => {
          runOf().refusals.push(`a plugin builds modules apart, of a child compiler (\`${name}\`)`);
        });
      });
      compiler.hooks.done.tapPromise(NAME, async (stats) => {
        const watched = watchedOf();
        const { run } = watched;
        try {
          ended(watched, stats);
        } catch (error) {
          run.refusals.push(`the build could not be checked: ${String(error)}`);
        }
        run.done = true;
        finish(selection, logger);
        await Promise.resolve();
      });
    },
    name: NAME,
  };
}

/** `resolution`, the record's, of the real paths of its module and its file, as Rspack names them. */
function realResolution(resolution: Resolution): Resolution {
  return {
    file: realOf(resolution.file),
    from: realOf(resolution.from),
    request: resolution.request,
  };
}

/** What a check of one compiler's run is told: the compiler, its run, its side and its loader's options. */
interface Watched {
  readonly compiler: Compiler;
  readonly run: Run;
  readonly side: Side;
  readonly options: LoaderOptions;
  /** `file` as a refusal names it. */
  readonly named: (file: string) => string;
}

/** Checks `modules`, of `compilation` of the compiler `watched` names: each of a file read or of the runtime. */
function checked(watched: Watched, compilation: Compilation, modules: Iterable<unknown>): void {
  const { compiler, named, run } = watched;
  if (compiler.watchMode === true) run.refusals.push('a build that watches selects nothing');
  const refusal = compilerRefusal(compiler, compilation);
  if (refusal !== undefined) run.refusals.push(refusal);
  const { properties } = run;
  if (properties === undefined) return;
  const files = new Set(properties.files.map((file) => realOf(file)));
  const resolutions = properties.resolutions.map((each) => realResolution(each));
  const reading: ModuleReading = {
    isNormal: (module): module is BuiltModule => module instanceof compiler.rspack.NormalModule,
    named,
    tables: compiler.__internal__ruleSet ?? {},
    unparsed: unparsedOf(compiler.options.module?.noParse),
  };
  const { moduleGraph } = compilation;
  const resolved: Resolved = (dependency) => moduleGraph.getResolvedModule(dependency);
  const check = { reading, resolutions, resolved, runtime: properties.runtime };
  for (const module of modules) {
    if (!reading.isNormal(module) || module.resource === undefined) continue;
    const file = fileOfResource(module.resource);
    const read = files.has(file);
    if (!read && !isOwnSource(file)) continue;
    if (read) run.loaded.add(file);
    const refused = moduleRefusal(module, file, reading);
    if (refused !== undefined) run.refusals.push(refused);
    run.refusals.push(...resolutionRefusals(module, file, check));
  }
}

/**
 * Checks, of `run` of `side` once its build is done (`stats`), that the build succeeded in one
 * pass, that the compile's build is the one the record names, and that each file it loaded holds
 * what the compile read; of the server's, takes each file it wrote.
 */
function ended(
  watched: Watched,
  stats: { hasErrors(): boolean; readonly compilation: Compilation },
): void {
  const { named, options, run, side } = watched;
  const { compilation } = stats;
  if (stats.hasErrors()) run.refusals.push('the build failed');
  if (compilation.needAdditionalPass === true) run.refusals.push('the build takes another pass');
  const { properties } = run;
  if (properties === undefined) return;
  const record = readPropertyBuild(path.resolve(options.root, options.out));
  if (record?.buildId !== properties.buildId) run.refusals.push("the build's id moved as it built");
  const digests = new Map(
    Object.entries(properties.digests).map(([file, digest]) => [realOf(file), digest]),
  );
  // A compiler that saw no file the compile read checked none: whatever names its modules
  // otherwise than the compile, the selection would be given unchecked.
  if (run.loaded.size === 0 && properties.files.length > 0) {
    run.refusals.push('the build loaded no file the compile read, as the compile names it');
  }
  for (const file of run.loaded) {
    if (sourceDigestOf(file) !== digests.get(file)) {
      run.refusals.push(`${named(file)} changed once the compile read it`);
    }
  }
  const output = compilation.outputOptions.path;
  if (side !== 'server' || output === undefined) return;
  for (const { name, source } of compilation.getAssets()) {
    run.files.set(path.join(output, name), bytesDigestOf(source.buffer()));
  }
}

/**
 * Once both compilers of the build are done, whichever ends last, gives the server's bundle the
 * build's id where nothing refused it, of a build whose roots could read less than whole props;
 * where anything did, says why in one line.
 */
function finish(selection: RspackSelection, logger: { info(message: string): void }): void {
  const client = selection.runs.get('client');
  const server = selection.runs.get('server');
  if (selection.finished || client?.done !== true || server?.done !== true) {
    // Of a server's compiler alone, which the fixed refusal names, once it is done.
    if (server?.done === true && !selection.configured.has('client'))
      finished(selection, logger, server);
    return;
  }
  finished(selection, logger, server, client);
}

/** Says `server`'s, and `client`'s, refusal, or gives the server's bundle the build's id. */
function finished(
  selection: RspackSelection,
  logger: { info(message: string): void },
  server: Run,
  client?: Run,
): void {
  selection.finished = true;
  const { properties } = server;
  if (properties === undefined) return;
  const refusals = [...selection.fixed, ...(client?.refusals ?? []), ...server.refusals];
  if (client !== undefined && client.properties?.buildId !== properties.buildId) {
    refusals.push("the browser's compile and the server's are of other builds");
  }
  // Each file the build wrote holds what it wrote: of one it did not write — `shouldEmit`, another
  // file system — the file on disk is an earlier build's.
  for (const [file, digest] of server.files) {
    if (fileBytesDigestOf(file) !== digest) {
      refusals.push(
        `\`${path.basename(file)}\` of the server's output is not what the build wrote`,
      );
      break;
    }
  }
  const [refusal] = refusals;
  const given =
    refusal === undefined
      ? rewritten(new Set(server.files.keys()), PENDING, properties.buildId)
      : new Map();
  const why = refusal ?? (given.size > 0 ? undefined : 'no server bundle holds the runtime');
  if (why !== undefined) logger.info(`each root hands its clients its props whole: ${why}.`);
}
