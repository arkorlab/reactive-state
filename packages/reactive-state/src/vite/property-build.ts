import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Plugin, ResolvedConfig } from 'vite';

import { sha256 } from '../next/compile-digest-record.ts';
import { PENDING, rewritten, writtenBack } from '../no-authority/build-id.ts';
import { runtimeFileRefusal, sourceDigestOf } from '../no-authority/bundled-modules.ts';
import type { NoAuthorityProjectCompile } from '../no-authority/compile-project.ts';
import { inert } from '../no-authority/inert.ts';
import { type HookContext, unwatched, type Watcher, watchAll } from './watched-hooks.ts';

export { PENDING } from '../no-authority/build-id.ts';
export { inert } from '../no-authority/inert.ts';
import { slashed } from './watched.ts';

/**
 * Vite's plugin's selection of props of a build that runs no authority: what the compile proved each root's clients read holds of the bundle only where the
 * bundle loads the files the compile read as it read them, and resolves each of their imports as
 * it resolved them. No reading of Vite's plugins tells that, so the plugin watches the build do it:
 * each other plugin's `load` and `transform` of a file the compile read, of every environment, and
 * how each environment resolves each import the compile followed. The runtime's reading of the
 * build (`property-build.ts`) is written a stand-in of a build's length that no build is
 * (`PENDING`), and once every environment's last build wrote its bundle — before a
 * framework's own steps after it render of it, as Waku renders its static pages — the server's bundle is given
 * the build's id in its place only where nothing the plugin watched refused it: a stand-in that
 * stays hands each client its props whole. Of a production build of Vite's builder alone, which builds every
 * environment the application runs in: a build of one environment leaves the browser's bundle
 * unwatched, and `vite dev` and a build that watches select nothing, as Next.js's adapter defines
 * nothing in development.
 */

type Properties = NonNullable<NoAuthorityProjectCompile['properties']>;

/** An import, of `request`, in the module `from`. */
interface Import {
  readonly from: string;
  readonly request: string;
}

/** The runtime's reading of the build, which the plugin hands its server's bundle. */
const RUNTIME_FILE = fileURLToPath(new URL('../next/property-build.ts', import.meta.url));

/** That module by its real path, as Vite names it. */
// eslint-disable-next-line security/detect-non-literal-fs-filename -- The package's own module.
const RUNTIME_REAL = realpathSync(RUNTIME_FILE);

/** That module as Vite's id of it. */
const RUNTIME = slashed(RUNTIME_REAL);

/** The global the runtime reads, where the code reads it, and not where a text names it. */
const GLOBAL = /(?<![\w$'"`])__REACTIVE_STATE_PROPERTY_BUILD__(?![\w$'"`])/gu;

/**
 * Each plugin that may change a file the compile read, and why that keeps what its clients read: a
 * change of any other's hands every root's props whole.
 */
export const KEEPS_READS: ReadonlyMap<string, string> = new Map([
  ['reactive-state', 'the package itself: a component’s source answered with its root'],
  ['rsc:use-client', 'a client module of the server’s environment, made a reference to it'],
  ['rsc:use-server', 'a server function, made a reference to it'],
  ['vite:define', 'the configuration’s defines, each of a value that reads nothing (`inert`)'],
  ['vite:oxc', 'TypeScript and JSX, of no code injected (`jsxInject`)'],
  ['vite:react-compiler', 'JSX, and the React Compiler’s memoization of what the code reads'],
  [
    'waku:vite-plugins:allow-server',
    'a client module of the server’s environment, made its exports alone, which `rsc:use-client` makes a reference to — of a server’s environment alone (`SERVER_KEEPS_READS`)',
  ],
]);

/** Each plugin of `KEEPS_READS` that keeps what clients read of a server's environment alone. */
const SERVER_KEEPS_READS: ReadonlySet<string> = new Set(['waku:vite-plugins:allow-server']);

/** Whether the plugin `name`'s change, of `context`'s environment, keeps what clients read. */
function keepsReads(name: string, context: HookContext | undefined): boolean {
  if (!KEEPS_READS.has(name)) return false;
  return !SERVER_KEEPS_READS.has(name) || context?.environment?.config.consumer === 'server';
}

/** What `buildEnd` is called with as `this`, which resolves as the environment does. */
interface ResolvingContext extends HookContext {
  resolve(
    source: string,
    importer?: string,
  ): Promise<{ readonly id: string; readonly external?: unknown } | null>;
}

/** The selection of one build, which the plugin tells of what it compiled and watched. */
export interface Selection {
  /** Tells it what the compile answers a plugin, of the build's last compile. */
  compiled(properties: Properties | undefined): void;
  /** Tells it of a module `context`'s environment loads, as the plugin's own transform is handed it. */
  reached(context: HookContext, id: string): void;
  /** The plugin's own transform, after the others': the runtime's reading of the build, the stand-in. */
  transform(code: string, id: string): string | undefined;
  /** Checks, of an environment once built, each import the compile followed of what it loaded. */
  built(context: ResolvingContext): Promise<void>;
  /**
   * Watches the plugins of another configuration of the build: an environment's own, of a builder
   * that shares neither its configuration nor its plugins, whose plugins are made anew.
   */
  watched(config: ResolvedConfig): void;
  /** Tells it of each file of code `context`'s environment wrote, wherever its output wrote it. */
  wrote(context: HookContext, files: readonly string[]): void;
  /**
   * Once every environment is built, gives the server's bundle the build's id where nothing refused
   * it: of a build whose roots could read less than whole props, what refused it, if anything did.
   */
  finish(): string | undefined;
  /**
   * Whether every environment of the build was built, its last build having written its bundle:
   * the moment it can be finished, before a framework's own steps render of what it wrote — but
   * not while one built beside another runs yet, nor of one that failed.
   */
  complete(): boolean;
  /** Stops watching, of a build that is over: each hook it wrapped tells it of nothing more. */
  close(): void;
  /**
   * Tells it of an environment's build that starts, which Rolldown was handed `bundled`, the plugins
   * it runs: what it saw of the environment's last build is forgotten, as only the last is what it
   * wrote. Each plugin of the environment's whose `load` or `transform` it did not wrap, as a plugin
   * set it once it was wrapped, and each plugin Rolldown runs that is none of the environment's,
   * refuses it. Of an environment built once the build was checked, whose build would go
   * unchecked: takes the build's id back from each place it was written at, the stand-in in its
   * place, and from no root that reads it — and throws where a file it was written in changed
   * since, as its place is not known.
   */
  started(context: HookContext, bundled: readonly unknown[]): void;
}

/** `file` by its real path, as Vite names a module, or as it is where it is not there. */
function real(file: string): string {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file the compile read.
    return slashed(realpathSync(file));
  } catch {
    return slashed(file);
  }
}

/** A module's id as a file of the compile's, or none of a query or of a virtual module. */
function fileOf(id: string): string | undefined {
  return id.includes('?') || id.startsWith('\0') ? undefined : slashed(id);
}

/** Whether `context` is of a build that writes its bundle: a scan of plugin-rsc's writes none. */
function writes(context: HookContext | undefined): boolean {
  return context?.environment?.config.build.write !== false;
}

/**
 * The options of Oxc's transform of each module (`oxc`, `build.rolldownOptions.transform`) that
 * keep what a module reads, as TypeScript's, JSX's and the syntax's lowering do, and those of what
 * modules Vite hands it: `define`, `jsxInject` and `typescript` are each checked apart.
 */
const KEPT_TRANSFORM: ReadonlySet<string> = new Set([
  'assumptions',
  'decorator',
  'define',
  'exclude',
  'helpers',
  'include',
  'jsx',
  'jsxInject',
  'jsxRefreshExclude',
  'jsxRefreshInclude',
  'sourcemap',
  'target',
  'typescript',
]);

/** What of `options`, of Oxc's transform of each module, as `of` names them, refuses the selection. */
function transformed(options: unknown, of: string): string | undefined {
  if (options === null || typeof options !== 'object') return undefined;
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && !KEPT_TRANSFORM.has(key)) {
      return `Vite transforms each module of \`${of}.${key}\``;
    }
  }
  const { define, jsxInject, typescript } = options as {
    readonly define?: Readonly<Record<string, unknown>>;
    readonly jsxInject?: unknown;
    readonly typescript?: { readonly rewriteImportExtensions?: unknown };
  };
  if (jsxInject !== undefined) return `Vite injects code into each module (\`${of}.jsxInject\`)`;
  if (define !== undefined) {
    const entries = Object.entries(define);
    for (const [key, value] of entries) {
      if (!inert(value)) {
        return `the define of \`${key}\` reads what a module holds (\`${of}.define\`)`;
      }
    }
  }
  const rewrite = typescript?.rewriteImportExtensions;
  if (rewrite !== undefined && rewrite !== false) {
    return `Vite rewrites each import's extension (\`${of}.typescript.rewriteImportExtensions\`)`;
  }
  return undefined;
}

/**
 * Rolldown's transform of each module of `config`, a configuration's or an environment's, as Vite
 * resolves it: none of a configuration of no build's options.
 */
function transformOf(config: unknown): unknown {
  const { build } = config as {
    readonly build?: { readonly rolldownOptions?: { readonly transform?: unknown } };
  };
  return build?.rolldownOptions?.transform;
}

/** What of `config` refuses the selection whatever the build does, if anything does. */
function configured(config: ResolvedConfig): string | undefined {
  const transforms: (readonly [unknown, string])[] = [
    [(config as { readonly oxc?: unknown }).oxc, 'oxc'],
    [transformOf(config), 'build.rolldownOptions.transform'],
  ];
  for (const [name, each] of Object.entries(config.environments)) {
    transforms.push([transformOf(each), `environments.${name}.build.rolldownOptions.transform`]);
  }
  for (const [options, of] of transforms) {
    const refusal = transformed(options, of);
    if (refusal !== undefined) return refusal;
  }
  const defines = [config.define, ...Object.values(config.environments).map((each) => each.define)];
  for (const define of defines) {
    if (define === undefined) continue;
    const entries = Object.entries(define);
    for (const [key, value] of entries) {
      if (!inert(value)) return `the define of \`${key}\` reads what a module holds`;
    }
  }
  return undefined;
}

/** What `context` resolves `request` of `from` to: none where it resolves nothing, or throws. */
async function resolvedBy(
  context: ResolvingContext,
  request: string,
  from: string,
): Promise<{ readonly id: string; readonly external?: unknown } | null> {
  try {
    return await context.resolve(request, from);
  } catch {
    return null;
  }
}

/** Each import of `resolutions` from a module of `loaded` that `context` resolves otherwise. */
async function resolvedOtherwise(
  context: ResolvingContext,
  resolutions: Properties['resolutions'],
  loaded: ReadonlySet<string>,
): Promise<Import[]> {
  const otherwise: Import[] = [];
  for (const { file, from, request } of resolutions) {
    if (!loaded.has(from)) continue;
    const resolved = await resolvedBy(context, request, from);
    const answered = resolved === null ? undefined : fileOf(resolved.id);
    if (answered !== file || resolved?.external === true) otherwise.push({ from, request });
  }
  return otherwise;
}

/**
 * What `resolved`, of a request of the runtime's, `request`, refuses, if anything: none of an
 * external of its own name, else a module of another package or of another copy of this one
 * (`runtimeFileRefusal`), or of none.
 */
function runtimeWhy(
  resolved: { readonly id: string; readonly external?: unknown } | null,
  request: string,
): string | undefined {
  if (resolved?.external === true && resolved.id === request) return undefined;
  const file = resolved === null ? undefined : fileOf(resolved.id);
  return file === undefined ? 'resolves to another package' : runtimeFileRefusal(file, request);
}

/** Each request of `runtime` that `context` resolves otherwise, of a module of `loaded`, and why. */
async function runtimeOtherwise(
  context: ResolvingContext,
  runtime: readonly string[],
  loaded: ReadonlySet<string>,
): Promise<(Import & { readonly why: string })[]> {
  const otherwise: (Import & { readonly why: string })[] = [];
  for (const from of loaded) {
    for (const request of runtime) {
      const why = runtimeWhy(await resolvedBy(context, request, from), request);
      if (why !== undefined) otherwise.push({ from, request, why });
    }
  }
  return otherwise;
}

/** What the selection saw of an environment's last build: only the last is what it wrote. */
interface Built {
  /** Whether it writes its bundle: a scan of plugin-rsc's writes none, and is checked of nothing. */
  readonly writes: boolean;
  /**
   * Whether it wrote its bundle (`writeBundle`), its hooks of what it built called: one that failed
   * has not, nor one built beside another that runs yet.
   */
  written: boolean;
  /** Each file the compile read that it loaded. */
  readonly loaded: Set<string>;
  /** Each file of code it wrote, of a server's environment. */
  readonly bundles: Set<string>;
  /** What of it refuses the selection. */
  readonly refusals: string[];
}

/** Whether an environment's last build, `build`, wrote its bundle: of none, it was never built. */
function wroteLast(build: Built | undefined): boolean {
  return build?.writes === true && build.written;
}

/** `resolution` of the files a compile read, by the real paths Vite names modules by. */
function realOf(resolution: Properties['resolutions'][number]): Properties['resolutions'][number] {
  const { file, from, request } = resolution;
  return { file: real(file), from: real(from), request };
}

/**
 * The selection of the build `config` resolves to, which watches its plugins from now: none of a
 * build that is no production build of Vite's builder, which selects nothing.
 */
export function selectionOf(config: ResolvedConfig): Selection | undefined {
  if (config.command !== 'build' || config.build.watch !== null || config.builder === undefined)
    return undefined;
  let properties: Properties | undefined;
  let files: ReadonlySet<string> = new Set();
  /** The digest of what the compile read of each file it read, by its real path. */
  let digests: ReadonlyMap<string, string> = new Map();
  let resolutions: Properties['resolutions'] = [];
  /** What refuses the selection whatever an environment's build does. */
  const refusals: string[] = [];
  /** What the selection saw of each environment's last build, by the environment's name. */
  const builds = new Map<string, Built>();
  /** Each offset the build's id was written at, by file, once the build was checked. */
  let given: ReadonlyMap<string, readonly number[]> = new Map();
  const named = (file: string): string =>
    path.relative(config.root, file).split(path.sep).join('/');
  const buildOf = (context: HookContext | undefined): Built | undefined => {
    const name = context?.environment?.name;
    return name === undefined ? undefined : builds.get(name);
  };
  /** Whether the compile answered which files it read: until it does, each file is watched. */
  let answered = false;
  /**
   * What the build's hooks told before the compile answered, as another plugin's `buildStart` may
   * load a module (`this.load`) while the package compiles: each told again once it has.
   */
  const early: (() => void)[] = [];
  const concerns = (id: string): boolean => {
    const file = fileOf(id);
    return file !== undefined && (!answered || files.has(file));
  };
  const watcher: Watcher = {
    changed: (context, id, name) => {
      if (!answered) {
        early.push(() => {
          watcher.changed(context, id, name);
        });
        return;
      }
      const build = buildOf(context);
      if (!concerns(id) || keepsReads(name, context) || build?.writes === false) return;
      // Of a hook called outside an environment's build, the change refuses every one.
      (build?.refusals ?? refusals).push(`\`${name}\` changed ${named(slashed(id))}`);
    },
    closed: false,
    concerns,
    loaded: (context, id, code, name) => {
      if (!answered) {
        early.push(() => {
          watcher.loaded(context, id, code, name);
        });
        return;
      }
      const file = fileOf(id);
      if (file === undefined || !concerns(id) || sha256(code) === digests.get(file)) return;
      watcher.changed(context, id, name);
    },
    refused: (refusal) => {
      refusals.push(refusal);
    },
    wrappers: new WeakSet(),
  };
  const reached = (context: HookContext, id: string): void => {
    if (!answered) {
      early.push(() => {
        reached(context, id);
      });
      return;
    }
    const file = fileOf(id);
    const build = buildOf(context);
    if (file !== undefined && files.has(file) && build?.writes === true) build.loaded.add(file);
  };
  const watchedPlugins = new WeakSet<Plugin>();
  const watched = (each: ResolvedConfig): void => {
    const refusal = configured(each);
    if (refusal !== undefined) refusals.push(refusal);
    watchAll(each.plugins as Plugin[], watcher, watchedPlugins);
  };
  watched(config);
  return {
    async built(context) {
      const build = buildOf(context);
      if (properties === undefined || build?.writes !== true) return;
      // What the bundler read of each file of no plugin's load: as it is once the environment built.
      for (const file of build.loaded) {
        if (sourceDigestOf(file) !== digests.get(file)) {
          build.refusals.push(`${named(file)} changed once the compile read it`);
        }
      }
      const otherwise = await resolvedOtherwise(context, resolutions, build.loaded);
      for (const { from, request } of otherwise) {
        build.refusals.push(
          `\`${request}\` of ${named(from)} resolves otherwise than the compile read`,
        );
      }
      const elsewhere = await runtimeOtherwise(context, properties.runtime, build.loaded);
      for (const { from, request, why } of elsewhere) {
        build.refusals.push(`\`${request}\` of ${named(from)} ${why}`);
      }
    },
    compiled(compile) {
      properties = compile;
      files = new Set((compile?.files ?? []).map((file) => real(file)));
      digests = new Map(
        Object.entries(compile?.digests ?? {}).map(([file, digest]) => [real(file), digest]),
      );
      resolutions = (compile?.resolutions ?? []).map((each) => realOf(each));
      answered = true;
      for (const told of early.splice(0)) told();
    },
    close() {
      watcher.closed = true;
    },
    finish() {
      // The build is over: a hook of a plugin of a build after it tells it of nothing.
      watcher.closed = true;
      if (properties === undefined) return;
      const each = [...builds].flatMap(([name, build]) => {
        if (build.writes) return build.refusals;
        return [`the last build of \`${name}\` wrote nothing, so it went unchecked`];
      });
      const [refusal] = [...refusals, ...each];
      if (refusal !== undefined) return refusal;
      const bundles = new Set([...builds.values()].flatMap((build) => [...build.bundles]));
      given = rewritten(bundles, PENDING, properties.buildId);
      return given.size > 0 ? undefined : 'no server bundle holds the runtime';
    },
    reached,
    complete: () => Object.keys(config.environments).every((name) => wroteLast(builds.get(name))),
    started(context, bundled) {
      if (properties !== undefined && given.size > 0) {
        const changed = writtenBack(given, properties.buildId, PENDING);
        if (changed !== undefined) {
          throw new Error(
            `${named(changed)} changed once the build was checked: the id it was given cannot be taken back`,
          );
        }
        given = new Map();
        refusals.push('an environment was built once the build was checked');
      }
      const { environment } = context;
      if (environment === undefined) return;
      const refusal = unwatched(environment.plugins ?? [], bundled, watcher.wrappers);
      builds.set(environment.name, {
        bundles: new Set(),
        loaded: new Set(),
        refusals: refusal === undefined ? [] : [refusal],
        writes: writes(context),
        written: false,
      });
    },
    watched,
    wrote(context, emitted) {
      const build = buildOf(context);
      if (build?.writes !== true) return;
      build.written = true;
      if (context.environment?.config.consumer !== 'server') return;
      for (const file of emitted) build.bundles.add(file);
    },
    transform: (code, id) =>
      fileOf(id) === RUNTIME ? code.replaceAll(GLOBAL, () => JSON.stringify(PENDING)) : undefined,
  };
}
