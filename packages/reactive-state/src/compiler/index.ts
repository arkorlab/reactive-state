import path from 'node:path';

import type { API } from 'typescript/sync';

import { appRouteOf, routeCollisions } from './app-route.ts';
import { propertyImportsAllowed } from './browser-build.ts';
import { type ClientPlan, clientPlan, packageReactOf } from './client-plan.ts';
import {
  buildIdOf,
  type Compiled,
  type CompileOptions,
  namedFiles,
  readsOf,
  realDirectory,
  refusedBuild,
  sourcesOf,
} from './compile-files.ts';
import { compileComponent, regionRuntimeFor } from './compile.ts';
import { databaseOption } from './database-option.ts';
import {
  type AppInput,
  type CompiledComponent,
  DURABLE_OBJECT_MODULE,
  emitElements,
  emitDurableObject,
  emitRegistry,
  emitRoute,
  manifestOf,
} from './emit-app.ts';
import { emitAuthority } from './emit-authority.ts';
import { type BoundaryBuild, emitClients } from './emit-clients.ts';
import { emitHookFile } from './emit-hooks.ts';
import { type HostOptions, SHARING_OFF } from './emit-host.ts';
import { emitLiveHostEntries, sharesAny } from './emit-live-host.ts';
import { emitRoot } from './emit-root.ts';
import { emitRoutesModule, middlewareOutputs, ROUTES_MODULE } from './emit-routes.ts';
import { ReactiveCompileError } from './errors.ts';
import { type HookModule, HookModules } from './hooks.ts';
import { emitStubs, hostOf, rootPrefetch, rootRemote } from './host.ts';
import type { ChildJudgement } from './manifest.ts';
import { Modules } from './modules.ts';
import { compileNoAuthority } from './no-authority-compile.ts';
import { NO_ROUTING } from './no-routing.ts';
import { checkNodeArguments } from './node-arguments.ts';
import { operationModules } from './operation-modules.ts';
import { containsDirectory, directoryMatcher } from './operation-output-paths.ts';
import { occupiedPaths } from './output-paths.ts';
import { outputsOf, outputSink } from './output-sink.ts';
import { standaloneJsxConfig } from './project-jsx.ts';
import { emitProjectedHooks, type HookProjections } from './projected-hooks.ts';
import { propertyConsumers } from './property-consumers.ts';
import type { Facts } from './reach-facts.ts';
import { Reach } from './reach.ts';
import { rememberStateImports } from './react-state-exports.ts';
import { registeredRoots } from './registered-roots.ts';
import { scanApp } from './route-scan.ts';
import { filesRun, scanRouting } from './routes.ts';
import { childJudgements } from './shareability.ts';
import { typeNames } from './type-names.ts';
import { openTypeScript } from './typescript.ts';
import { rememberViewFiles } from './view-files.ts';

export type { Compiled, CompileOptions } from './compile-files.ts';
export { ReactiveCompileError } from './errors.ts';
export type { Manifest } from './manifest.ts';
export { COMPONENT_SUFFIX } from './module-names.ts';
export { openTypeScript } from './typescript.ts';
export { type Output, writeOutputs, type WriteOptions } from './write-outputs.ts';

/**
 * The compiler of an application's `.reactive.tsx` components — the documented subset, and nothing
 * it cannot carry over whole (packages/reactive-state/README.md). Every component under the source
 * directory is compiled, with the custom hooks, the `'use server'` modules and the shared modules it
 * reaches — and each `'use server'` module there named `*.operations.ts`, which nothing need import
 * — into one build:
 *
 * - `<id>.authority.mts`, the authority's program of each component: its server part, as the
 *   application wrote it, its JSX rendered as data, and for one with state, its client part;
 * - `<id>.client.tsx`, the Client Component of each component with state, which holds nothing of
 *   the server's;
 * - `<id>.view.tsx`, a synchronous host component for the static JSX around an extracted client;
 * - `<id>.root.tsx`, what a page renders when it imports the component;
 * - a copy of each module of custom hooks, a stub of each `'use server'` module, the elements the
 *   host renders with, the Server Functions a page writes and has its dynamic sites rendered with,
 *   the authority's registry, the route a page follows its roots by, and the build's manifest.
 *
 * A build that runs no authority (`authority: false`) writes roots and clients using React state.
 * Each root includes its view, if any, and runs its server part in the application's framework
 * (`no-authority-compile.ts`).
 *
 * It runs on TypeScript 7.1's API, reading syntax alone: no program, no checker. What it writes of
 * the application's code it writes as the source holds it, comments and all (`splice.ts`).
 */

export function compileApp(
  options: CompileOptions,
  jsxConfig = standaloneJsxConfig(options),
): Compiled {
  if (options.api !== undefined) {
    return compileWith(options.api, options, jsxConfig);
  }
  using api = openTypeScript();
  return compileWith(api, options, jsxConfig);
}

function compileWith(api: API, options: CompileOptions, jsxConfig: string): Compiled {
  const srcDir = realDirectory(options.srcDir);
  const outDir = path.resolve(options.outDir);
  const realOutDir = realDirectory(outDir);
  // A configuration that cannot be built is refused before a source is read or an output drafted:
  // nothing is written of a build its host misnamed the session source, or the prefetch's lifetime,
  // of, nor of one whose output directory is the source directory or holds it.
  let host: HostOptions;
  try {
    host = hostOf(options);
    refuseUnrouted(options, host);
    if (containsDirectory(directoryMatcher(realOutDir), srcDir)) {
      throw new ReactiveCompileError(
        'The source and output directories overlap because the output contains the source. Choose a dedicated output directory, such as `.reactive` next to the source directory.',
        { fileName: '--out', position: { character: 0, line: 0 } },
      );
    }
  } catch (error) {
    if (error instanceof ReactiveCompileError) {
      return refusedBuild([error]);
    }
    throw error;
  }
  using modules = new Modules(api, srcDir, outDir);
  rememberStateImports(modules);
  const hooks = new HookModules(modules);
  const refusals: ReactiveCompileError[] = [];
  const attempt = <T>(run: () => T): T | undefined => {
    try {
      return run();
    } catch (error) {
      if (error instanceof ReactiveCompileError) {
        if (refusals.every((refusal) => refusal.message !== error.message)) {
          refusals.push(error);
        }
        return undefined;
      }
      throw error;
    }
  };
  // Skip the physical output directory: each stub of a named operation is a `'use server'` module
  // of the same name.
  const named = namedFiles(srcDir, realOutDir);
  // Register all component roots before the first type query in either build.
  // parse caches the lease. Each component still reports its own syntax errors.
  for (const file of named.components) modules.parse(file, false);
  const reactJsx = named.components.length > 0 && modules.usesReactJsx(jsxConfig);
  if (host.authority === false) {
    const directories = { appDir: appDirOf(options), outDir, srcDir };
    const read = { attempt, hooks, modules, named, reactJsx, refusals };
    return compileNoAuthority(read, { ...directories, config: jsxConfig, options });
  }
  // Given: a build of the authority of none was refused before anything was read (`refuseUnrouted`).
  const appDir = routeDirectory(options);
  const {
    exported,
    imported,
    named: database,
    refusal: databaseRefused,
  } = databaseOption(options.database, modules, outDir);
  const regionRuntime = regionRuntimeFor(options, modules, jsxConfig);
  const context = { authority: true, database: exported, hooks, modules, reactJsx, regionRuntime };
  const components = named.components.flatMap((file) => {
    const compiled = attempt(() => compileComponent(file, context));
    return compiled === undefined ? [] : [compiled];
  });
  checkNodeArguments(components, attempt);
  // A module nothing imports is imported by its path from the outputs, each by its real path: a
  // link in `outDir` or in `srcDir`, as it was given, leads where Node loads the module from.
  const operations = operationModules(
    {
      components,
      hooks: hooks.all(),
      named: named.operations,
      srcDir: path.resolve(options.srcDir),
    },
    modules,
    attempt,
  );
  // What the build's outputs import by a name the build was given runs as the application does, of
  // a build that shares alone: one that shares nothing judges no route, and neither resolves nor
  // reads a module for it.
  const registered =
    host.share === false
      ? []
      : registeredRoots({ database: exported, host, modules, operations, outDir, srcDir });
  // The pages, the layouts and the route middleware it reads are the build's as much as a
  // component is: each is read through `modules`, whose sources the build's id hashes.
  const layout = scanApp(appDir, outDir);
  const judged = new Map<string, Facts>();
  // Which components every viewer's rendering of is alike for their props, of what the application
  // runs, its route middleware's too: shared children — what a shell's tree renders inside a
  // `<Suspense>` of them is every visitor's, judged before the routes are. Of a build that shares
  // nothing (`share: false`), none is judged — none is shared, and every child renders for its own
  // session — and no page is read for the files it runs.
  const childrenOf = (
    roots: readonly string[],
    over: Reach,
  ): ReturnType<typeof childJudgements> => {
    return host.share === false
      ? unsharedChildren(components)
      : childJudgements(components, { judged, modules, reach: over, roots });
  };
  const routing = scanRouting({
    appDir,
    attempt,
    childrenOf,
    components,
    database: exported,
    judged,
    layout,
    modules,
    outDir,
    ownSessions: host.session !== undefined,
    registered,
    unshared: host.share === false,
    unshelled: options.shells === false,
  });
  // Of routes the compile refused, a `Reach` of the files the application runs, given before it
  // judges any, judges the children, as the routes' does (`scanRouting`).
  const judgedOver = (): ReturnType<typeof childJudgements> => {
    const splits = routing.middleware.map(({ split }) => split);
    const ran = filesRun(layout, { appDir, components, modules, registered }, splits);
    return childrenOf(ran, new Reach(modules, exported, ran));
  };
  const children =
    routing.children ?? (host.share === false ? unsharedChildren(components) : judgedOver());
  // Nothing of the application's is written over, nor served beside the compile's route.
  for (const { file, reason } of routeCollisions(appDir, outDir)) {
    attempt(() => {
      throw new ReactiveCompileError(reason, {
        fileName: modules.nameOf(file),
        position: { character: 0, line: 0 },
      });
    });
  }
  if (database === undefined || databaseRefused !== undefined || refusals.length > 0) {
    if (databaseRefused !== undefined) {
      refusals.push(databaseRefused);
    }
    return refusedBuild(refusals, readsOf(modules));
  }
  // The database is the authority's whatever imports it: its declaration — its tables and the
  // follows they are read through — is in the build's id as much as a component's code is, read
  // from where the registry the compile writes imports it. An application of no database module
  // runs of no tables, and the registry imports none.
  if (exported !== undefined) {
    modules.kindOf(exported.file);
  }
  const plan = clientPlan(components, modules, { config: jsxConfig, options, outDir, srcDir });
  const { projections } = plan;
  const reads = propertyReadsOf(
    plan,
    { hooks, modules, reactJsx },
    { appDir, config: jsxConfig, options, outDir },
  );
  const app = (buildId: string): AppInput => {
    return {
      buildId,
      children,
      classes: classesOf(components, hooks.all()),
      components: plan.components,
      propertyConsumers: reads,
      ...(imported && { database }),
      hooks: hooks.all(),
      host,
      operations,
      routing,
    };
  };
  const packageReact = packageReactOf(modules, jsxConfig, reactJsx);
  const build: BoundaryBuild = {
    database: exported,
    reactJsx,
    regionRuntime,
    untracked: (node) => modules.readings.boundaries.untrackedAt(node),
    views: plan.views,
  };
  const written = (buildId: string, previous?: ReadonlyMap<string, string>): Map<string, string> =>
    emitAll({ app: app(buildId), appDir, build, outDir, packageReact, previous, projections });
  // The build's id says which code the browser and the authority run, so it hashes what the
  // compile writes as well as what it read: a compiler that writes something else from the same
  // application makes another build.
  const sources = sourcesOf(modules, srcDir);
  const drafted = attempt(() => written(''));
  if (drafted === undefined) {
    return refusedBuild(refusals, readsOf(modules));
  }
  const buildId = buildIdOf(sources, outDir, drafted);
  const compiled: Compiled = {
    buildId,
    manifest: manifestOf(app(buildId), outDir, drafted),
    outputs: rememberViewFiles(written(buildId, drafted), {
      ...plan.views,
      ...projections.occupied,
    }),
    reads: readsOf(modules),
    refusals,
  };
  return compiled;
}

/** The `app` directory `options` gives, by its absolute path; none where it gives none. */
function appDirOf(options: CompileOptions): string | undefined {
  return options.appDir === undefined ? undefined : path.resolve(options.appDir);
}

/**
 * The `app` directory a build of the authority writes its route into, by its absolute path: refused
 * where none is given, as a build that runs no authority needs none.
 */
function routeDirectory(options: CompileOptions): string {
  const appDir = appDirOf(options);
  if (appDir === undefined) {
    throw new ReactiveCompileError(
      "A build of the authority writes its route into the application's `app` directory, which it was not given. Give it (`--app`), or build with no authority (`--no-authority`).",
      { fileName: '--app', position: { character: 0, line: 0 } },
    );
  }
  return appDir;
}

/** Refuses a build of the authority that names no `app` directory, before anything is read. */
function refuseUnrouted(options: CompileOptions, host: HostOptions): void {
  if (host.authority !== false) {
    routeDirectory(options);
  }
}

/**
 * What each client of the authority's build reads of its props, where the build proves it may hand
 * less than whole props (`propertyConsumers`): none where it compiles no React JSX, or where its
 * browser imports may not name what that needs (`propertyImportsAllowed`).
 */
function propertyReadsOf(
  plan: ClientPlan,
  read: { readonly hooks: HookModules; readonly modules: Modules; readonly reactJsx: boolean },
  place: {
    readonly appDir: string;
    readonly config: string;
    readonly options: CompileOptions;
    readonly outDir: string;
  },
): ReturnType<typeof propertyConsumers> | undefined {
  const { hooks, modules, reactJsx } = read;
  const { appDir, config, options, outDir } = place;
  return reactJsx && propertyImportsAllowed(options)
    ? propertyConsumers({ components: plan.components, hooks: hooks.all() }, modules, {
        appDir,
        config,
        outDir,
      })
    : undefined;
}

/** Each component's judgement of a build that shares nothing (`share: false`): no shared child. */
function unsharedChildren(
  components: readonly CompiledComponent[],
): ReadonlyMap<string, ChildJudgement> {
  return new Map(
    components.map((each) => [each.component.id, { reason: SHARING_OFF, shareable: false }]),
  );
}

/** What each module the components and the hooks import is to the compile, by specifier. */
function classesOf(
  components: readonly CompiledComponent[],
  hookModules: readonly HookModule[],
): ReadonlyMap<string, string> {
  const classes = new Map<string, string>();
  const modules = [
    ...components.flatMap(({ component }) => component.modules),
    ...hookModules.flatMap((module) => module.modules),
  ];
  for (const module of modules) {
    classes.set(module.specifier, module.target.kind);
  }
  return classes;
}

interface Emitting {
  readonly build: BoundaryBuild;
  readonly projections: HookProjections;
  readonly packageReact: (file: string, projectedHook?: string) => boolean;
  readonly app: AppInput;
  readonly outDir: string;
  readonly appDir: string;
  readonly previous: ReadonlyMap<string, string> | undefined;
}

/**
 * Every file of the build, by its path. No two are one file: not by their paths, nor by their
 * paths in lower case, which a file system that keeps no case (macOS, Windows) writes one over the
 * other — a module of the application's named as a file the compile names itself, `Elements.ts`
 * beside `elements.ts`, or two components whose ids differ in case alone — whichever the system the
 * compile runs on. The outputs of route middleware are held against the other outputs, not against
 * each other: each is written at the path of its route, and two routes that differ in case alone
 * are two directories of the application's own — one directory where no case is kept, so no two
 * files there. Which routes are one to a request is Next.js's to say and the adapter's to refuse
 * (`caseShadowsOf`), not the compile's.
 */
function emitAll(emitting: Emitting): Map<string, string> {
  const { app, appDir, outDir } = emitting;
  const { outputs, put } = outputSink(outDir);
  const copied = new Set(app.hooks.map((hook) => hook.file));
  const outputOf = outputsOf(outDir, { copied, stubs: true });
  const shares = sharesAny(app);
  // The roots of shell routes: each renders through the cached component of a shell.
  const shells = new Set(
    (app.routing?.routes ?? []).flatMap((route) => (route.shell === undefined ? [] : [route.root])),
  );
  const byId = new Map(app.components.map((compiled) => [compiled.component.id, compiled]));
  // Whether the deployment's cache keeps any root, whose entry imports the build's fence.
  let keeps = false;
  for (const compiled of app.components) {
    const { component, sides } = compiled;
    const base = path.join(outDir, component.id);
    put(
      `${base}.authority.mts`,
      emitAuthority({
        buildId: app.buildId,
        component,
        propTypes: typeNames(component.propsType),
        shareable: app.children.get(component.id)?.shareable === true,
        sides,
        updaters: compiled.updaters,
        writable: compiled.writable,
      }),
    );
    const file = `${base}.root.tsx`;
    const route = app.routing?.roots.get(component.id);
    const sharedRoute = app.routing?.routes.find((each) => each.route === route)?.shared;
    const prefetch = rootPrefetch(app.host, { route, sharedRoute });
    const shell = shells.has(component.id);
    const remote = rootRemote(app.host, { compiled, life: prefetch, route }, byId);
    keeps ||= remote?.kept === true;
    const root =
      emitting.previous?.get(file) ??
      emitRoot(compiled, {
        file,
        outDir,
        prefetch,
        remote,
        route,
        sharedRoute,
        shares,
        shell,
        projected: app.propertyConsumers !== undefined,
      });
    put(file, root);
  }
  for (const module of app.hooks) {
    const file = path.join(outDir, `${module.id}${path.extname(module.file)}`);
    put(file, emitHookFile(module, file, outputOf(file)));
  }
  const session = app.host?.session;
  emitStubs(app, outDir, put, outputs.keys());
  emitLiveHostEntries(app, outDir, { shares, keeps, shell: shells.size > 0 }, put);
  const registry = path.join(outDir, 'authority.mts');
  put(registry, emitRegistry(app, registry));
  put(path.join(outDir, DURABLE_OBJECT_MODULE), emitDurableObject());
  const routing = app.routing ?? NO_ROUTING;
  // Routes whose names differ only in case each keep their generated middleware.
  for (const [file, text] of middlewareOutputs(routing, outDir, app.buildId)) {
    put(file, text, false);
  }
  put(path.join(outDir, ROUTES_MODULE), emitRoutesModule(routing));
  const manifest = path.join(outDir, 'manifest.json');
  put(manifest, '');
  const route = appRouteOf(appDir);
  put(route, emitRoute(route, outDir, session !== undefined));
  const occupied = occupiedPaths(outputs.keys(), outDir);
  const projectedHooks = emitProjectedHooks(emitting, occupied, put, outputOf);
  const registered = emitClients(app.components, {
    build: emitting.build,
    occupied,
    projectedHooks,
    packageReact: emitting.packageReact,
    previous: emitting.previous,
    outDir,
    outputOf,
    put,
  });
  put(path.join(outDir, 'elements.ts'), emitElements(app, registered));
  outputs.set(manifest, `${JSON.stringify(manifestOf(app, outDir, outputs), null, 2)}\n`);
  return outputs;
}
