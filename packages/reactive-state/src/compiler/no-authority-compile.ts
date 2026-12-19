import path from 'node:path';

import { appRouteOf, isGeneratedFile } from './app-route.ts';
import { propertyImportsAllowed } from './browser-build.ts';
import { type ClientPlan, clientPlan, packageReactOf } from './client-plan.ts';
import {
  buildIdOf,
  type Compiled,
  type CompileOptions,
  type NamedFiles,
  readsOf,
  refusedBuild,
  sourcesOf,
} from './compile-files.ts';
import { compileComponent, regionRuntimeFor } from './compile.ts';
import { checkNoAuthorityHooks } from './compiled-hook-imports.ts';
import type { CompiledComponent } from './emit-app.ts';
import { type BoundaryBuild, clientPlans } from './emit-clients.ts';
import type { ViewText } from './emit-view.ts';
import { ReactiveCompileError } from './errors.ts';
import type { HookModules } from './hooks.ts';
import type { Modules } from './modules.ts';
import {
  asWritten,
  emitNoAuthorityRoot,
  refuseAuthorityImports,
  rootViewNames,
} from './no-authority-root.ts';
import { NO_AUTHORITY_CLIENT } from './no-authority-runtime.ts';
import { checkNodeArguments } from './node-arguments.ts';
import { occupiedPaths } from './output-paths.ts';
import { outputSink } from './output-sink.ts';
import { printBoundaryParts } from './print-boundary.ts';
import { PROPERTY_BUILD_FILE, propertyBuildText } from './property-build-record.ts';
import { type RootPropertyConsumers, rootPropertyConsumers } from './root-property-consumers.ts';
import { scanApp } from './route-scan.ts';
import { rememberViewFiles } from './view-files.ts';

/**
 * With `authority: false` or `--no-authority`, the application's framework renders each
 * root as a Server Component and handles `'use server'` modules itself. The root includes
 * its client's server view when the plan calls for one. Clients import React state and
 * native custom hooks from their original modules.
 *
 * Reject imports of `useReactiveState` before planning clients, including through custom
 * hooks. Dynamic sites and authority request helpers also require an authority. For an
 * App Router project, check for unguarded middleware and stale generated routes too.
 */

/** What the compile has read of the application, which this build compiles. */
export interface NoAuthorityRead {
  readonly attempt: <T>(run: () => T) => T | undefined;
  readonly hooks: HookModules;
  readonly modules: Modules;
  readonly named: NamedFiles;
  readonly reactJsx: boolean;
  readonly refusals: ReactiveCompileError[];
}

/** Where the build reads and writes, and what the compile was given. */
export interface NoAuthorityPlace {
  /** The application's `app` directory; none of a framework of no App Router. */
  readonly appDir: string | undefined;
  readonly outDir: string;
  readonly srcDir: string;
  /** The configuration the JSX is compiled by. */
  readonly config: string;
  /** The options the compile was given, as they were given. */
  readonly options: CompileOptions;
}

/** What a build that runs no authority says it is. */
const NO_AUTHORITY = 'a build that runs no authority (`--no-authority`)';

/** A dynamic site would need the authority to render it on each update. */
function refuseAuthorityParts({ component, sides }: CompiledComponent): void {
  const [site] = sides.sites;
  if (site !== undefined) {
    component.fail(
      `This reactive component is rendered of the page's own states, which the authority renders it of each time they change, and ${NO_AUTHORITY} renders none. Render it of what the server part has, outside what the page's states decide, or build with the authority.`,
      site.element,
    );
  }
}

/** A refusal of `file`, of the application's, as the compile names it. */
function refusalOf(file: string, modules: Modules, reason: string): ReactiveCompileError {
  return new ReactiveCompileError(reason, {
    fileName: modules.nameOf(file),
    position: { character: 0, line: 0 },
  });
}

/**
 * Refuses the application's files only the authority reads: each route middleware, which runs
 * around its routes in the authority's build alone — a route would be served unguarded — and the
 * route a build of the authority wrote, which this build leaves where it was. Of no `app`
 * directory, none: neither is anywhere else. Each is read before it is refused, so that the refusal
 * says it read the file its repair deletes, which a plugin watches.
 */
function refuseAuthorityFiles(place: NoAuthorityPlace, read: NoAuthorityRead): void {
  const { appDir, outDir } = place;
  if (appDir === undefined) {
    return;
  }
  const { attempt, modules } = read;
  const layout = scanApp(appDir, outDir);
  const refuseMiddleware = (file: string): void => {
    attempt(() => {
      modules.parse(file, false);
      throw refusalOf(
        file,
        modules,
        `A route middleware runs around its routes in the authority alone, and ${NO_AUTHORITY} runs none: its routes would be served unguarded. Check the request in the page or in Next.js's Proxy (\`proxy.ts\`), or build with the authority.`,
      );
    });
  };
  for (const file of layout.middleware.values()) {
    refuseMiddleware(file);
  }
  for (const file of layout.misnamed) {
    refuseMiddleware(file);
  }
  const route = appRouteOf(appDir);
  if (isGeneratedFile(route)) {
    attempt(() => {
      modules.parse(route, false);
      throw refusalOf(
        route,
        modules,
        `\`${path.relative(appDir, route)}\` is the route a build of the authority wrote, which ${NO_AUTHORITY} serves none of: Next.js would build it of outputs this build does not write. Delete it, and any directory it leaves empty: the App Router reads an \`app\` directory of nothing as it reads one of pages.`,
      );
    });
  }
}

/** Where the build writes, and what it says of what its roots read, of the build `build`. */
interface Emitting extends NoAuthorityPlace {
  readonly packageReact: (file: string, projectedHook?: string) => boolean;
  readonly consumers: RootPropertyConsumers | undefined;
  /** What the build decides of each component's client boundary (`emit-clients.ts`). */
  readonly boundaries: BoundaryBuild;
}

/**
 * Every output of the build, by its path, of the build `build` — none of a draft, whose outputs the
 * build's id is a digest of — and the record of what its roots read, last, where any reads less than
 * whole props.
 */
function emitNoAuthority(plan: ClientPlan, place: Emitting, build: string): Map<string, string> {
  const { outDir, packageReact } = place;
  const { outputs, put } = outputSink(outDir);
  const occupied = occupiedPaths(outputs.keys(), outDir);
  const views = new Map<string, ViewText>();
  const plans = clientPlans(plan.components, {
    build: place.boundaries,
    occupied,
    outDir,
    // Neither hook copies nor server action stubs replace application imports in this build.
    outputOf: () => asWritten,
    packageReact,
    previous: undefined,
    put,
    runtimeModule: NO_AUTHORITY_CLIENT,
    statesModule: '.root.tsx',
  });
  for (const { plan: boundary, input, files } of plans) {
    const { component } = input;
    const printed = printBoundaryParts(boundary, input, rootViewNames(component));
    if (printed === undefined)
      throw new Error(`The printer printed none of ${component.id}'s plan.`);
    put(files.client, printed.client);
    if (printed.view !== undefined) views.set(component.id, printed.view);
  }
  const { consumers } = place;
  for (const compiled of plan.components) {
    const file = path.join(outDir, `${compiled.component.id}.root.tsx`);
    const view = views.get(compiled.component.id);
    const read = consumers?.reads.get(compiled.component.id);
    const reads = read === undefined ? undefined : { ...read, build };
    put(file, emitNoAuthorityRoot(compiled, { file, outDir, reads, view }));
  }
  if (consumers !== undefined) {
    const clients = [...consumers.reads]
      .filter(([, read]) => read.props !== undefined)
      .map(([id]) => {
        const view = views.get(id);
        return { id, resolves: view?.registration !== undefined, view: view !== undefined };
      });
    const record = propertyBuildText(consumers, {
      buildId: build,
      clients,
      config: place.config,
      outDir,
    });
    put(path.join(outDir, PROPERTY_BUILD_FILE), record);
  }
  return outputs;
}

/**
 * What each root's Client Components read, where the compile proves any of a build whose browser
 * imports may name what that needs (`propertyImportsAllowed`), named of the application's root: the
 * directory of the configuration the JSX is compiled by, as Next.js finds it there — wherever the
 * `app` directory is.
 */
function consumersOf(
  plan: ClientPlan,
  read: NoAuthorityRead,
  place: NoAuthorityPlace,
): RootPropertyConsumers | undefined {
  if (!read.reactJsx || !propertyImportsAllowed(place.options)) return undefined;
  return rootPropertyConsumers(plan.components, read.hooks.all(), read.modules, {
    config: place.config,
    outDir: place.outDir,
    root: path.dirname(place.config),
  });
}

/** The build of the application `read` holds, written as `place` says, that runs no authority. */
export function compileNoAuthority(read: NoAuthorityRead, place: NoAuthorityPlace): Compiled {
  const { attempt, hooks, modules, named, reactJsx, refusals } = read;
  const regionRuntime = regionRuntimeFor(place.options, modules, place.config);
  const components = named.components.flatMap((file) => {
    const compiled = attempt(() => {
      checkNoAuthorityHooks(file, modules);
      const each = compileComponent(file, {
        authority: false,
        database: undefined,
        hooks,
        modules,
        reactJsx,
        regionRuntime,
      });
      refuseAuthorityParts(each);
      return each;
    });
    return compiled === undefined ? [] : [compiled];
  });
  for (const compiled of components) {
    attempt(() => {
      refuseAuthorityImports(compiled);
    });
  }
  checkNodeArguments(components, attempt);
  refuseAuthorityFiles(place, read);
  if (refusals.length > 0) {
    return refusedBuild(refusals, readsOf(modules));
  }
  const plan = clientPlan(components, modules, place);
  // Before the sources are listed: what a client reads is read of the modules it imports too.
  const consumers = consumersOf(plan, read, place);
  const sources = sourcesOf(modules, place.srcDir);
  const packageReact = packageReactOf(modules, place.config, reactJsx);
  const boundaries: BoundaryBuild = {
    database: undefined,
    reactJsx,
    regionRuntime,
    untracked: (node) => modules.readings.boundaries.untrackedAt(node),
    views: plan.views,
  };
  const emitting = { ...place, boundaries, consumers, packageReact };
  const drafted = attempt(() => emitNoAuthority(plan, emitting, ''));
  if (drafted === undefined) {
    return refusedBuild(refusals, readsOf(modules));
  }
  // The id hashes what the compile writes, so a root that names it is written once it is known.
  const buildId = buildIdOf(sources, place.outDir, drafted);
  const outputs = consumers === undefined ? drafted : emitNoAuthority(plan, emitting, buildId);
  return {
    buildId,
    manifest: undefined,
    outputs: rememberViewFiles(outputs, { ...plan.views, ...plan.projections.occupied }),
    reads: readsOf(modules),
    refusals,
  };
}
