import { realpathSync } from 'node:fs';
import path from 'node:path';

import type {
  MiddlewareRegistration,
  PlainRouteRegistration,
  RouteRegistration,
} from '../routing.ts';
import { appRouteOf, instrumentationOf, proxyOf } from './app-route.ts';
import { applicationUsesOf } from './application-modules.ts';
import { SHARING_OFF } from './emit-host.ts';
import { ReactiveCompileError } from './errors.ts';
import { instrumentationRoots } from './instrumentation-roots.ts';
import type { ChildJudgement } from './manifest.ts';
import { middlewareInitializationFiles } from './middleware-import-evaluation.ts';
import { checkUnderGuard } from './middleware-order.ts';
import { patternReads } from './middleware-reads.ts';
import { type MiddlewareSplit, readMiddleware } from './middleware.ts';
import type { Modules } from './modules.ts';
import { NO_ROUTING } from './no-routing.ts';
import { pagesEntriesOf } from './pages-routes.ts';
import { plainRoutesOf } from './plain-routes.ts';
import { type Facts, mergedFacts } from './reach-facts.ts';
import { Reach } from './reach.ts';
import { checkRoutes, type Registered } from './route-checks.ts';
import { paramsNotGiven, type RoutingContext, shapedPage } from './route-pages.ts';
import {
  actualPages,
  type AppLayout,
  boundariesOf,
  middlewareFilesOf,
  chainOf,
  type RouteFile,
  scanApp,
  unheldSegment,
  unnamedRoute,
  wrappersOf,
} from './route-scan.ts';
import { checkShadows } from './route-shadows.ts';
import { type JudgedMiddleware, type Judgement, judgeRoute, type Judging } from './shareability.ts';
import { judgeShell } from './shell-shape.ts';
import { byCodeUnits } from './splice.ts';
import { isScript } from './typescript.ts';

/**
 * The application's routes, as a compile learns them from its app directory: each page that renders
 * one reactive root of its route's params (`page-shape.ts`), registered with the route middleware
 * around it and whether its document may be shared (`shareability.ts`); each other page and route
 * handler under route middleware, registered with the middleware around it (`plain-routes.ts`);
 * and each route middleware, split into the guard the authority runs and the envelope the host runs
 * (`middleware.ts`). A root's entry names the route that renders it, so that its guards are run
 * wherever it renders: a root is rendered under one chain of route middleware, and a compile that
 * finds it under two refuses.
 */

/** A route middleware, as the compile writes it. */
export interface CompiledMiddleware extends JudgedMiddleware {
  readonly registration: MiddlewareRegistration;
  /** Where its outputs are written in the output directory, without their suffix. */
  readonly path: string;
}

export interface Routing {
  /** The registered routes, by route. */
  readonly routes: readonly RouteRegistration[];
  /** The routes under middleware of no reactive root, by route (`plain-routes.ts`). */
  readonly plain: readonly PlainRouteRegistration[];
  /** Every route middleware, by id. */
  readonly middleware: readonly CompiledMiddleware[];
  /** The route each registered root's entry names, by the root's id. */
  readonly roots: ReadonlyMap<string, string>;
  /**
   * Each component's judgement as a shared child, by id, of the files the application runs
   * (`RoutingContext.childrenOf`); none where the routes were refused before they were read.
   */
  readonly children?: ReadonlyMap<string, ChildJudgement>;
}

/**
 * Why no route of an application that reads its own sessions is a shell: a gate decides before the
 * application's code runs, of the demo's cookie alone, and would take a signed-in visitor for none.
 */
const OWN_SESSIONS =
  'the application reads its own sessions (`session`), which the edge’s gate cannot read';

/** Why a route under route middleware is no shell: its delivery route answers each request. */
const UNDER_MIDDLEWARE =
  'route middleware is around its page, and its delivery route answers each request of it';

/** Access fallback elements Next.js serializes with a route's normal Flight document. */
const ACCESS_FALLBACKS: ReadonlySet<string> = new Set(['forbidden', 'not-found', 'unauthorized']);

/** The directory a middleware's outputs are written under, in the output directory. */
const MIDDLEWARE_DIRECTORY = 'middleware';

/** What the app directory's own middleware's outputs are named: the app. */
const APP = 'app';

/** Where a middleware of `id` is written, without the suffix of each output. */
function middlewarePath(id: string): string {
  return id === '' ? `${MIDDLEWARE_DIRECTORY}/${APP}` : `${MIDDLEWARE_DIRECTORY}/${APP}/${id}`;
}

/**
 * What `split`'s guard reaches: the imports it reads at run time, and what its own code reads that
 * nothing tracks, or keeps between calls (`Reach.keptIn`): its statements, and the defaults and
 * computed keys of the context's pattern it binds, which run each time the guard does.
 */
function guardFacts(split: MiddlewareSplit, reach: Reach): Facts {
  const { guard, names } = split;
  if (guard === undefined) {
    return {};
  }
  const bindings = [...names.imports.values()].filter((binding) =>
    guard.values.has(binding.name.text),
  );
  const { untracked } = guard;
  const defaults = [...patternReads(guard.context, names).reads.keys()];
  const kept = reach.keptIn([...guard.statements, ...defaults]);
  return mergedFacts(reach.bindingFacts(bindings), {
    ...(untracked !== undefined && { untracked }),
    ...(kept !== undefined && { kept }),
  });
}

function compiledMiddleware(split: MiddlewareSplit, reach: Reach): CompiledMiddleware {
  const facts = guardFacts(split, reach);
  return {
    facts,
    path: middlewarePath(split.id),
    registration: {
      envelope: split.before !== undefined || split.after !== undefined,
      guard: split.guard !== undefined,
      id: split.id,
      identity: facts.identity !== undefined,
    },
    split,
  };
}

/** Refuses a middleware file of another extension than `.ts`, which no route would run. */
function refuseMisnamed(file: string, modules: Modules): never {
  throw new ReactiveCompileError(
    'A route middleware is written as `middleware.ts`: a middleware of another extension would be no route middleware — run around no route, its guard left out. Rename it, or the module, if it is no route middleware.',
    { fileName: modules.nameOf(file), position: { character: 0, line: 0 } },
  );
}

/**
 * Refuses a page or a route handler under a dynamic segment Next.js hands it no param of
 * (`unheldSegment`): it would be given nothing of its path, every path of its route alike.
 */
function refuseUnheld(entry: RouteFile, segment: string, modules: Modules): never {
  throw new ReactiveCompileError(
    `\`${entry.page}\` is under the dynamic segment \`${segment}\`, whose param Next.js hands it none of: it matches a path's params into an object by assignment, which makes \`__proto__\` the object's prototype rather than a param, and every path of the route alike. Name the segment otherwise.`,
    { fileName: modules.nameOf(entry.file), position: { character: 0, line: 0 } },
  );
}

/** Refuses each page and route handler of `layout` under a segment Next.js hands no param of. */
function refuseUnheldRoutes(
  layout: AppLayout,
  context: Pick<RoutingContext, 'attempt' | 'modules'>,
): void {
  for (const entries of [layout.pages, layout.handlers]) {
    for (const entry of entries) {
      const segment = unheldSegment(entry.directory);
      if (segment !== undefined) {
        context.attempt(() => refuseUnheld(entry, segment, context.modules));
      }
    }
  }
}

/**
 * What a route that is no shared view may be instead (`judgeShell`): a shell, where it was judged
 * one — as a shell's judgement reads code (`strict`). None under route middleware: the delivery
 * route answers every request of such a route, and asks no gate of it for a shell. None of an
 * application's own sessions (`OWN_SESSIONS`).
 */
function shelledOf(
  each: Registered,
  routeAround: Parameters<typeof judgeShell>[0],
  around: {
    readonly strict: Judging;
    readonly children: ReadonlyMap<string, ChildJudgement>;
    readonly ownSessions: boolean;
  },
): ReturnType<typeof judgeShell> {
  if (around.ownSessions) {
    return { reason: OWN_SESSIONS };
  }
  if (each.chain.length > 0) {
    return { reason: UNDER_MIDDLEWARE };
  }
  const given = { children: around.children, params: each.shaped.props };
  return judgeShell(routeAround, around.strict, given);
}

/** The registration of a page of a root. */
function registrationOf(
  each: Registered,
  layout: AppLayout,
  around: {
    readonly appDir: string;
    readonly judging: Judging;
    /** What a shell is judged by (`shelledOf`): `judging`'s, of a shell. */
    readonly strict: Judging;
    readonly middleware: ReadonlyMap<string, CompiledMiddleware>;
    /** The application's proxy, by its name, where it has one (`proxyOf`). */
    readonly proxy: string | undefined;
    readonly children: ReadonlyMap<string, ChildJudgement>;
    /** Whether the application turned sharing off (`share: false`): no shared view, and no shell. */
    readonly unshared: boolean;
    readonly unshelled: boolean;
    /** Whether the application reads its own sessions (`session`): no shell. */
    readonly ownSessions: boolean;
  },
): RouteRegistration {
  const { exact, name, page, root } = each.shaped;
  const wrappers = wrappersOf(page.directory, layout);
  const chain = each.chain.flatMap((id) => {
    const compiled = around.middleware.get(id);
    return compiled === undefined ? [] : [compiled];
  });
  const interceptor = [...layout.intercepted].find(
    ([, target]) => target === unnamedRoute(name.route),
  )?.[0];
  // A view every visitor shares is one of all the route's params, as the gate names it: a root
  // given fewer is rendered for each request, the page rendering the rest of them as it will.
  const ungiven = paramsNotGiven(each.shaped);
  let judged: Judgement;
  // What a route whose document no one artifact is may be instead: a shell, where it was judged —
  // none of a build that shares nothing.
  let shelled: ReturnType<typeof judgeShell> | undefined;
  if (around.unshared) {
    // Of a build that shares nothing, that is why, whatever else would have kept it private.
    judged = { reason: SHARING_OFF, shared: false };
  } else if ('reason' in exact) {
    judged = { reason: exact.reason, shared: false };
  } else if (ungiven.length > 0) {
    const named = ungiven.map((param) => `\`${param}\``).join(', ');
    judged = {
      reason: `\`${root}\` is not given every param of its route (${named})`,
      shared: false,
    };
  } else if (around.proxy !== undefined) {
    // A proxy runs ahead of every request, and may change any response: no document is every
    // visitor's, in the edge's gate nor in the delivery route's.
    judged = {
      reason: `the application has a proxy, \`${around.proxy}\`, which runs ahead of every request and may change any response`,
      shared: false,
    };
  } else if (interceptor === undefined) {
    const place = { beside: exact.beside, file: page.file };
    const fallbacks = boundariesOf(around.appDir, { ...layout, pages: [page] }).filter((file) =>
      ACCESS_FALLBACKS.has(path.basename(file, path.extname(file))),
    );
    const routeAround = { chain, fallbacks, page: place, root, wrappers };
    judged = judgeRoute(routeAround, around.judging);
    shelled = judged.shared || around.unshelled ? undefined : shelledOf(each, routeAround, around);
  } else {
    judged = {
      reason: `an intercepting route, \`${interceptor}\`, stands in for it on a navigation`,
      shared: false,
    };
  }
  const answers = chain.some((compiled) => (compiled.split.guard?.answers.size ?? 0) > 0);
  const guarded = chain.some((compiled) => compiled.registration.guard);
  return {
    ...(answers && { answers: true }),
    blocking: each.shaped.blocking && wrappers.every((wrapper) => wrapper.kind !== 'loading'),
    ...(guarded && { guarded: true }),
    middleware: each.chain,
    page: page.page,
    params: name.params,
    ...(!judged.shared && { private: judged.reason }),
    props: Object.fromEntries(
      Object.entries(each.shaped.props).toSorted(([a], [b]) => byCodeUnits(a, b)),
    ),
    root,
    route: name.route,
    shared: judged.shared,
    ...(shelled !== undefined &&
      ('shell' in shelled ? { shell: shelled.shell } : { unshelled: shelled.reason })),
  };
}

/**
 * Every file of the application's the authority or Next.js runs — its components, pages, layouts,
 * route middleware, route handlers and metadata routes, what Next.js renders in a page's place, its
 * instrumentation and its proxy, and each module the build's outputs import by a name the build was
 * given (`registered`), whatever of the application's imports it: where a write to what a route or
 * a shared child reads may be made, whichever route's it is. The compile's own route aside, which
 * a compile writes and which reaches what it wrote: a compile reads the same before and after one.
 */
export function filesRun(
  layout: AppLayout,
  {
    appDir,
    components,
    modules,
    registered,
  }: Pick<RoutingContext, 'appDir' | 'components' | 'modules' | 'registered'>,
  middleware: Iterable<MiddlewareSplit>,
): readonly string[] {
  const own = appRouteOf(appDir);
  const beside = [proxyOf(appDir)].flatMap((file) => (file === undefined ? [] : [file]));
  const pages = actualPages(layout);
  return [
    ...components.map((each) => each.component.sourceFile.fileName),
    // A named slot's `default` runs beside an actual page's chain alone (`boundariesOf`).
    ...pages.map((page) => page.file),
    ...new Set(
      pages.flatMap((page) => wrappersOf(page.directory, layout).map((wrapper) => wrapper.file)),
    ),
    ...pagesEntriesOf(appDir),
    ...middlewareFilesOf(layout),
    // Generated registries import selected parts even without an active middleware call.
    // Their runtime dependencies initialize while an orphan body remains uncalled.
    ...[...middleware].flatMap((split) => {
      return middlewareInitializationFiles(split, split.names, split.contextType?.reads).filter(
        (file) => isScript(file),
      );
    }),
    ...layout.handlers.flatMap((handler) => (handler.file === own ? [] : [handler.file])),
    ...layout.metadata.map((each) => each.file),
    ...boundariesOf(appDir, layout),
    ...instrumentationRoots(instrumentationOf(appDir), modules),
    ...beside,
    ...registered,
  ].map((file) => realpathSync(file));
}

/**
 * The application's routes and route middleware: what `appDir` holds of them, read and judged — by
 * the answerer `context` gives (`RoutingContext.sharing`), or the loader's.
 */
export function scanRouting(context: RoutingContext): Routing {
  const { appDir, attempt, childrenOf, components, database, modules, outDir, sharing } = context;
  const layout = context.layout ?? scanApp(appDir, outDir);
  for (const file of layout.misnamed) {
    attempt(() => refuseMisnamed(file, modules));
  }
  refuseUnheldRoutes(layout, context);
  const files = [...layout.middleware].toSorted(([a], [b]) => byCodeUnits(a, b));
  const splits = files.flatMap(([id, file]) => {
    const split = attempt(() => readMiddleware({ file, id, modules, sharing }));
    return split === undefined ? [] : [split];
  });
  // Every file the application runs is known before any judgement reads a module, a guard's first:
  // a formal of a function another module imports holds the client by every call of it in them. A
  // build that shares nothing reads them where it did, of no such formal (`share: false`).
  const given = context.unshared === true ? undefined : filesRun(layout, context, splits);
  const uses = applicationUsesOf(modules);
  const reach = new Reach(modules, database, given, { sharing, uses });
  const middleware = new Map<string, CompiledMiddleware>(
    splits.map((split) => [split.id, compiledMiddleware(split, reach)]),
  );
  // What a middleware runs before `next` runs ahead of every guard around it, as the source runs it.
  for (const [id, compiled] of middleware) {
    const outer = chainOf(id, layout).flatMap((each) => {
      const around = each === id ? undefined : middleware.get(each);
      return around === undefined ? [] : [around];
    });
    attempt(() => {
      checkUnderGuard(compiled, outer);
    });
  }
  const compiled = new Map(components.map((each) => [each.component.id, each]));
  const ids = new Set(compiled.keys());
  const registered = layout.pages.flatMap((page): Registered[] => {
    const shaped = attempt(() => shapedPage(page, context, ids));
    return shaped === undefined ? [] : [{ chain: chainOf(page.directory, layout), shaped }];
  });
  const checked = attempt(() => {
    checkRoutes(registered, { appDir, layout, middleware, modules });
    return true;
  });
  if (checked === undefined) {
    return NO_ROUTING;
  }
  const ran = given ?? filesRun(layout, context, splits);
  // The routes' `Reach` reads the children too: the same files, read as the routes read them, whose
  // walk of what the application writes is the most of what a compile does.
  const children = childrenOf(ran, reach);

  const judging: Judging = {
    components: compiled,
    judged: context.judged ?? new Map<string, Facts>(),
    modules,
    reach,
    roots: ran,
  };
  const strict: Judging = { ...judging, judged: new Map(), shell: true };
  const proxied = proxyOf(appDir);
  const proxy = proxied === undefined ? undefined : path.basename(proxied);
  const unshared = context.unshared === true;
  const unshelled = context.unshelled === true;
  const ownSessions = context.ownSessions === true;
  const routes = registered
    .map((each) => {
      const around = {
        appDir,
        children,
        judging,
        middleware,
        ownSessions,
        proxy,
        strict,
        unshared,
        unshelled,
      };
      return registrationOf(each, layout, around);
    })
    .toSorted((a, b) => byCodeUnits(a.route, b.route));
  const roots = new Map<string, string>();
  for (const route of routes) {
    if (!roots.has(route.root)) {
      roots.set(route.root, route.route);
    }
  }
  const reactive = new Set(registered.map((each) => each.shaped.page.file));
  const plain = plainRoutesOf({ attempt, layout, middleware, modules, reactive }).toSorted((a, b) =>
    byCodeUnits(a.route, b.route),
  );
  const delivered = [
    ...routes.flatMap((route) =>
      route.middleware.length === 0 ? [] : [{ file: route.page, route: route.route }],
    ),
    ...plain.map((route) => ({ file: route.file, route: route.route })),
  ];
  attempt(() => {
    checkShadows(delivered, { appDir, layout, modules });
  });
  return { children, middleware: [...middleware.values()], plain, roots, routes };
}
