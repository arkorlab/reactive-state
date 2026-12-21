import { rm } from 'node:fs/promises';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Compiled, openTypeScript, writeOutputs } from '../src/compiler/index.ts';
import { scanApp } from '../src/compiler/route-scan.ts';
// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import {
  type Application,
  application,
  compiledApp,
  output,
  positionOf,
  refusalOf,
  removed,
  source,
  variant,
  variantSource,
} from './fixtures/application.ts';
import {
  BOARD,
  BOARD_PAGE,
  BOARD_ROUTE,
  clientModule,
  connectionLayoutOf,
  cookiesLayoutOf,
  directPage,
  file,
  HUB_ROUTE,
  inAuthority,
  layoutExporting,
  layoutRendering,
  manifestOf,
  PROJECT_ROUTE,
  queriedBy,
  remarked,
  routeJudgement,
  routeOf,
  TEAM_HUB_ROUTE,
  wrapperOf,
} from './support/routes.ts';

/**
 * Each case compiles whole applications, some of them several: past the default, as a loaded machine
 * or a slower runner takes them.
 */
vi.setConfig({ testTimeout: 60_000 });

/**
 * What a compile learns of an application's routes from its pages, with nothing of the
 * application's naming them: a page that resolves its route's params and hands
 * them to one reactive root registers the route — blocking where it awaits them outside any
 * `<Suspense>` — and whether its document may be one artifact for every visitor, judged of the
 * code that renders it: the root's components, the layouts around it, the page itself.
 *
 * Its cases share their routes and modules with `support/routes.ts`. Each compiles the fixture’s
 * application of D1
 * (`reactiveDb` of a Drizzle schema of SQLite's tables), its own sources.
 *
 * Each compile judges the application's shells, as the suite reads what it registers of them
 * (`compiledApp`).
 */

describe('the compile of Project Todo v4’s routes, as its component-style input writes them (C)', () => {
  let api: API;
  let app: Application;
  let compiled: Compiled;
  const read = (name: string): string =>
    output(compiled, app, name).replaceAll(compiled.buildId, 'b_BUILD');

  beforeAll(async () => {
    api = openTypeScript();
    app = await application();
    compiled = compiledApp(app, api);
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await removed(app);
  });

  it('registers the board, the project and the publication settings from their pages, with no registry written by hand', () => {
    expect(compiled.refusals).toStrictEqual([]);
    expect(manifestOf(compiled, app).routes).toStrictEqual([
      BOARD_ROUTE,
      HUB_ROUTE,
      PROJECT_ROUTE,
      {
        blocking: false,
        middleware: [],
        page: 'projects/[projectId]/publication/page.tsx',
        params: ['projectId'],
        private: "`components/publication-settings` reads the session's identity (`requireUser`)",
        props: { projectId: 'projectId' },
        root: 'components/publication-settings',
        route: '/projects/[projectId]/publication',
        shared: false,
        unshelled:
          '`components/publication-settings` holds a state, which each session’s frame carries',
      },
      TEAM_HUB_ROUTE,
    ]);
    expect(manifestOf(compiled, app).middleware).toStrictEqual([]);
  });

  it('keeps the manifest’s keys sorted, the routes and the middleware among them', () => {
    const keys = Object.keys(manifestOf(compiled, app));

    expect(keys).toStrictEqual(keys.toSorted((a, b) => a.localeCompare(b, 'en')));
    expect(keys).toContain('routes');
    expect(keys).toContain('middleware');
  });

  it('registers the v3 project page as the request’s: its param mapped, its search params’ values given beside it', () => {
    expect(
      manifestOf(compiled, app).routes.find((each) => each.route === '/projects/[projectId]'),
    ).toStrictEqual(PROJECT_ROUTE);
    expect(read('components/project.root.tsx')).toContain(
      'return renderRoot({ component: "components/project", elements: { ...elements, sharedChild: SharedChild }, props, route: "/projects/[projectId]", sharedRoute: false, update, view });',
    );
  });

  it('names the route in the entry of each registered root, and in no other', () => {
    expect(read('components/public-board.root.tsx')).toContain(
      'return renderRoot({ component: "components/public-board", elements: { ...elements, sharedChild: SharedChild }, props, route: "/boards/[projectId]", update, view });',
    );
    expect(read('components/publication-settings.root.tsx')).toContain(
      'route: "/projects/[projectId]/publication", sharedRoute: false, update, view });',
    );
    expect(read('components/public-board-stats.root.tsx')).not.toContain('route:');
  });

  it('writes the routes into the authority’s registry and the host’s, with no middleware', () => {
    const registry = read('authority.mts');
    const routes = read('routes.ts');

    expect(registry).toContain(
      "import type { MiddlewareProgram, RouteRegistration } from '@arkorlab/reactive-state/routing';",
    );
    expect(registry).toContain('export const routes: readonly RouteRegistration[] = [');
    expect(registry).toContain(
      'export const middleware: Readonly<Record<string, MiddlewareProgram | null>> = {};',
    );
    expect(routes).toContain('export const routes: readonly RouteRegistration[] = [');
    expect(routes).toContain(
      'export const envelopes: Readonly<Record<string, MiddlewareEnvelope>> = {};',
    );
  });

  it('writes the app route handed the host’s registry of the routes and their envelopes', () => {
    const route = compiled.outputs.get(
      path.join(app.appDir, 'api/reactive-state/[...path]/route.ts'),
    );

    expect(route).toBe(
      file(
        "// Generated by @arkorlab/reactive-state from the application's components. Do not edit: change the components and compile it again.",
        "import { routeHandlers } from '@arkorlab/reactive-state/next/route';",
        '',
        "import { envelopes, routes } from '../../../../../.reactive/routes';",
        '',
        'export const { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } = routeHandlers({ envelopes, routes });',
      ),
    );
  });

  it('writes a registry the Node authority loads, its routes as the manifest says them', () => {
    // What loads the registry loads the application's `@/db` too.
    writeOutputs(compiled.outputs, app.out);

    expect(
      inAuthority(app, '{ routes: registry.routes, middleware: registry.middleware }'),
    ).toStrictEqual({ middleware: {}, routes: manifestOf(compiled, app).routes });
  });
});

describe('the compile of a route’s page, its shapes and its name', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const each of apps) {
      await removed(each);
    }
  });

  async function compiledWith(
    files: Readonly<Record<string, string>>,
    gone: readonly string[] = [],
  ): Promise<{ app: Application; compiled: Compiled }> {
    const app = await application(files);
    apps.push(app);
    for (const each of gone) {
      await rm(path.join(app.src, each), { force: true, recursive: true });
    }
    return { app, compiled: compiledApp(app, api) };
  }

  it('registers the board under another name alike: no route is named in the framework', async () => {
    const { app, compiled } = await compiledWith(
      { 'app/status/[projectId]/page.tsx': await source(BOARD) },
      ['app/boards'],
    );

    expect(compiled.refusals).toStrictEqual([]);
    expect(routeOf(compiled, app, '/status/[projectId]')).toStrictEqual({
      ...BOARD_ROUTE,
      page: 'status/[projectId]/page.tsx',
      route: '/status/[projectId]',
    });
    expect(routeOf(compiled, app, '/boards/[projectId]')).toBeUndefined();
  });

  it('reads a param destructured under another name, and leaves route groups out of the route', async () => {
    const page = variant(
      variant(
        BOARD_PAGE,
        'const { projectId } = await params;',
        'const { projectId: id } = await params;',
      ),
      'projectId={projectId}',
      'projectId={id}',
    );
    const { app, compiled } = await compiledWith(
      { 'app/(public)/shared/[projectId]/page.tsx': page },
      ['app/boards'],
    );

    expect(routeOf(compiled, app, '/shared/[projectId]')).toMatchObject({
      page: '(public)/shared/[projectId]/page.tsx',
      params: ['projectId'],
      props: { projectId: 'projectId' },
      root: 'components/public-board',
    });
  });

  it('leaves a route group out of the route whatever its name holds, under a guard too', async () => {
    const guard = file(
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      "import { requirePublishedProject } from '@/publication';",
      '',
      'export default (async ({ params }, next) => {',
      '  await requirePublishedProject(params.projectId);',
      '  return next();',
      '}) satisfies RouteMiddleware<{ projectId: string }>;',
    );
    const { app, compiled } = await compiledWith(
      {
        'app/(release.v2)/shared/[projectId]/middleware.ts': guard,
        'app/(release.v2)/shared/[projectId]/page.tsx': BOARD_PAGE,
      },
      ['app/boards'],
    );

    expect(compiled.refusals).toStrictEqual([]);
    expect(routeOf(compiled, app, '/shared/[projectId]')).toMatchObject({
      guarded: true,
      middleware: ['(release.v2)/shared/[projectId]'],
      page: '(release.v2)/shared/[projectId]/page.tsx',
    });
  });

  it('reads the segments of a page’s directory as Next.js reads them: a group of any name, an intercepting route by its markers, any other parentheses as written', async () => {
    const directories = [
      '(release.v2)/a/[projectId]',
      '(.hidden)/b/[projectId]',
      'c(2)/[projectId]',
      '(d)e/[projectId]',
      '(.)f/[projectId]',
      '(..)(..)g/[projectId]',
      '(...)h/[projectId]',
      'i/@slot/[projectId]',
    ];
    const app = await application(
      Object.fromEntries(
        directories.map((each) => [`app/${each}/page.tsx`, 'export default function P() {}\n']),
      ),
    );
    apps.push(app);
    const { pages } = scanApp(path.join(app.src, 'app'), app.out);
    const routes = pages
      .filter(({ directory }) => directories.includes(directory))
      .map(({ directory, route }) => [directory, route?.route]);

    expect(Object.fromEntries(routes)).toStrictEqual({
      '(...)h/[projectId]': undefined,
      '(.)f/[projectId]': undefined,
      '(..)(..)g/[projectId]': undefined,
      '(.hidden)/b/[projectId]': '/b/[projectId]',
      '(d)e/[projectId]': '/(d)e/[projectId]',
      '(release.v2)/a/[projectId]': '/a/[projectId]',
      'c(2)/[projectId]': '/c(2)/[projectId]',
      'i/@slot/[projectId]': undefined,
    });
  });

  it('registers a page of the app’s own directory as `/`, and the params of every dynamic segment in order', async () => {
    const root = file(
      "import PublicBoard from '@/components/public-board.reactive';",
      '',
      'export default async function Home({ params }: { params: Promise<Record<string, never>> }) {',
      '  const {} = await params;',
      '  return <PublicBoard />;',
      '}',
    );
    const nested = directPage(
      '@/components/public-board.reactive',
      'team: string; projectId: string;',
    );
    // A root is one route's: each page compiled in an application of its own.
    const home = await compiledWith({ 'app/page.tsx': root }, ['app/boards']);
    const { app, compiled } = await compiledWith(
      { 'app/teams/[team]/boards/[projectId]/page.tsx': nested },
      ['app/boards'],
    );

    expect(routeOf(home.compiled, home.app, '/')).toMatchObject({
      page: 'page.tsx',
      params: [],
      props: {},
    });
    expect(routeOf(compiled, app, '/teams/[team]/boards/[projectId]')).toMatchObject({
      params: ['team', 'projectId'],
      props: { projectId: 'projectId' },
    });
  });

  it('registers a page whose root is not given every param of its route as the request’s, never shared: a view is one of all of them', async () => {
    const nested = directPage(
      '@/components/public-board.reactive',
      'team: string; projectId: string;',
    );
    const { app, compiled } = await compiledWith(
      { 'app/teams/[team]/boards/[projectId]/page.tsx': nested },
      ['app/boards'],
    );

    expect(compiled.refusals).toStrictEqual([]);
    expect(routeOf(compiled, app, '/teams/[team]/boards/[projectId]')).toMatchObject({
      private: '`components/public-board` is not given every param of its route (`team`)',
      shared: false,
    });
  });

  it('registers a page of more than its root of its params as the request’s, never shared: a constant, its search params, JSX around the root', async () => {
    const pages: Readonly<Record<string, string>> = {
      'app/literal/[projectId]/page.tsx': variant(
        BOARD_PAGE,
        'projectId={projectId}',
        'projectId="p1"',
      ),
      'app/searched/[projectId]/page.tsx': variant(
        BOARD_PAGE,
        '{ params }: { params: Promise<{ projectId: string; }> }',
        '{ params, searchParams }: { params: Promise<{ projectId: string; }>; searchParams: Promise<unknown> }',
      ),
      'app/wrapped/[projectId]/page.tsx': variant(
        BOARD_PAGE,
        'return <Root projectId={projectId} />;',
        'return <main><Root projectId={projectId} /></main>;',
      ),
    };
    // A root is one route's: each page compiled in an application of its own.
    const of = async (route: string): Promise<Readonly<Record<string, unknown>>> => {
      const name = `app${route}/page.tsx`;
      const { app, compiled } = await compiledWith({ [name]: pages[name] ?? '' }, ['app/boards']);
      const { private: reason, props, shared } = routeOf(compiled, app, route) ?? {};
      return { private: reason, props, refusals: compiled.refusals, shared };
    };

    await expect(of('/literal/[projectId]')).resolves.toStrictEqual({
      private: "`components/public-board` is given props beside its route's params (`projectId`)",
      props: {},
      refusals: [],
      shared: false,
    });
    await expect(of('/searched/[projectId]')).resolves.toStrictEqual({
      private: 'the page reads its `searchParams`',
      props: { projectId: 'projectId' },
      refusals: [],
      shared: false,
    });
    await expect(of('/wrapped/[projectId]')).resolves.toStrictEqual({
      private: 'the page renders more than its root of its params',
      props: { projectId: 'projectId' },
      refusals: [],
      shared: false,
    });
  });

  it('registers a page whose root is given its search params’ values, computed and conditionally spread', async () => {
    const filters = file(
      "import type { TodoFilter } from '@/navigation';",
      '',
      'export function normalizeFilter(value: string | undefined): TodoFilter {',
      "  return value === 'active' || value === 'done' ? value : 'all';",
      '}',
    );
    const page = file(
      "import Project from '@/components/project.reactive';",
      "import { normalizeFilter } from '@/filters';",
      '',
      'export default async function Lists({ params, searchParams }: {',
      '  params: Promise<{ projectId: string }>;',
      '  searchParams: Promise<Record<string, string | undefined>>;',
      '}) {',
      '  const { projectId } = await params;',
      '  const { filter, todo } = await searchParams;',
      '  return (',
      '    <Project',
      '      projectId={projectId}',
      '      filter={normalizeFilter(filter)}',
      '      {...(todo === undefined ? {} : { selectedId: todo })}',
      '    />',
      '  );',
      '}',
    );
    const { app, compiled } = await compiledWith(
      { 'app/lists/[projectId]/page.tsx': page, 'filters.ts': filters },
      ['app/projects/[projectId]/page.tsx'],
    );

    expect(compiled.refusals).toStrictEqual([]);
    expect(routeOf(compiled, app, '/lists/[projectId]')).toStrictEqual({
      ...PROJECT_ROUTE,
      blocking: true,
      page: 'lists/[projectId]/page.tsx',
      route: '/lists/[projectId]',
    });
  });

  it('registers a page that hands a function of its own its search params under the name of its params, whole, as the request’s: the root is given what the function reads of what it was handed', async () => {
    const page = file(
      "import PublicBoard from '@/components/public-board.reactive';",
      '',
      'export default function Page({ params, searchParams }: {',
      '  params: Promise<{ projectId: string }>;',
      '  searchParams: Promise<{ projectId: string }>;',
      '}) {',
      '  return <Board params={searchParams} />;',
      '}',
      '',
      'async function Board(props: { params: Promise<{ projectId: string }> }) {',
      '  const { projectId } = await props.params;',
      '  return <PublicBoard projectId={projectId} />;',
      '}',
    );
    const { app, compiled } = await compiledWith({ 'app/swapped/[projectId]/page.tsx': page }, [
      'app/boards',
    ]);

    expect(compiled.refusals).toStrictEqual([]);
    expect(routeOf(compiled, app, '/swapped/[projectId]')).toStrictEqual({
      blocking: true,
      middleware: [],
      page: 'swapped/[projectId]/page.tsx',
      params: ['projectId'],
      private: "`components/public-board` is given props beside its route's params (`projectId`)",
      props: {},
      root: 'components/public-board',
      route: '/swapped/[projectId]',
      shared: false,
    });
  });

  it('registers a page that spreads its props whole into a function of its own the root of its params, each prop the param it is given', async () => {
    const page = file(
      "import { Suspense } from 'react';",
      "import PublicBoard from '@/components/public-board.reactive';",
      '',
      'type Props = { params: Promise<{ projectId: string }> };',
      '',
      'export default function Page(props: Props) {',
      '  return (',
      '    <Suspense fallback={null}>',
      '      <Board {...props} />',
      '    </Suspense>',
      '  );',
      '}',
      '',
      'async function Board(props: Props) {',
      '  const { projectId } = await props.params;',
      '  return <PublicBoard projectId={projectId} />;',
      '}',
    );
    const { app, compiled } = await compiledWith({ 'app/spread/[projectId]/page.tsx': page }, [
      'app/boards',
    ]);

    expect(compiled.refusals).toStrictEqual([]);
    expect(routeOf(compiled, app, '/spread/[projectId]')).toStrictEqual({
      blocking: false,
      middleware: [],
      page: 'spread/[projectId]/page.tsx',
      params: ['projectId'],
      private: 'the page renders more than its root of its params',
      props: { projectId: 'projectId' },
      root: 'components/public-board',
      route: '/spread/[projectId]',
      shared: false,
    });
  });

  it('registers a page of no params whose root is given a constant of its file as the request’s', async () => {
    const page = file(
      "import { Suspense } from 'react';",
      "import PublicBoard from '@/components/public-board.reactive';",
      '',
      "const DEMO = 'p1';",
      '',
      'export default function Demo() {',
      '  return (',
      '    <Suspense fallback={null}>',
      '      <PublicBoard projectId={DEMO} />',
      '    </Suspense>',
      '  );',
      '}',
    );
    const { app, compiled } = await compiledWith({ 'app/demo/page.tsx': page }, ['app/boards']);

    expect(routeOf(compiled, app, '/demo')).toStrictEqual({
      blocking: false,
      middleware: [],
      page: 'demo/page.tsx',
      params: [],
      private: "`components/public-board` is given props beside its route's params (`projectId`)",
      props: {},
      root: 'components/public-board',
      route: '/demo',
      shared: false,
    });
  });

  it('registers no page whose root is given a value computed of a param, or of a module’s, and refuses none', async () => {
    const pages = {
      'app/computed/[projectId]/page.tsx': variant(
        BOARD_PAGE,
        'projectId={projectId}',
        'projectId={projectId.trim()}',
      ),
      'app/imported/[projectId]/page.tsx': variant(
        variant(
          BOARD_PAGE,
          "import Root from '@/components/public-board.reactive';",
          "import Root from '@/components/public-board.reactive';\nimport { DEFAULT_PROJECT } from '@/defaults';",
        ),
        'projectId={projectId}',
        'projectId={DEFAULT_PROJECT}',
      ),
      'app/mapped/[projectId]/page.tsx': variant(
        BOARD_PAGE,
        'return <Root projectId={projectId} />;',
        'return <>{[projectId].map((id) => <Root key={id} projectId={id} />)}</>;',
      ),
      'defaults.ts': "export const DEFAULT_PROJECT = 'p1';\n",
    };
    const { app, compiled } = await compiledWith(pages);
    const routes = manifestOf(compiled, app).routes.map((each) => each.route);

    expect(compiled.refusals).toStrictEqual([]);
    expect(routes).not.toContain('/computed/[projectId]');
    expect(routes).not.toContain('/imported/[projectId]');
    expect(routes).not.toContain('/mapped/[projectId]');
  });

  it('registers nothing of a catch-all, a parallel route’s slot, an intercepting route or a private folder', async () => {
    const catchAll = directPage('@/components/public-board.reactive', 'projectId: string;');
    const { app, compiled } = await compiledWith({
      'app/(.)intercepted/[projectId]/page.tsx': catchAll,
      'app/_private/[projectId]/page.tsx': catchAll,
      'app/all/[...projectId]/page.tsx': catchAll,
      'app/slotted/@panel/[projectId]/page.tsx': catchAll,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(manifestOf(compiled, app).routes.map((each) => each.route)).toStrictEqual([
      '/boards/[projectId]',
      '/hubs/[projectId]',
      '/projects/[projectId]',
      '/projects/[projectId]/publication',
      '/teams/[projectId]/hub',
    ]);
  });

  it('registers the route of a folder `%5F` escapes at the segment Next.js serves it at, `_admin`', async () => {
    const { app, compiled } = await compiledWith(
      { 'app/%5Fadmin/[projectId]/page.tsx': await source(BOARD) },
      ['app/boards'],
    );

    expect(compiled.refusals).toStrictEqual([]);
    expect(routeOf(compiled, app, '/_admin/[projectId]')).toStrictEqual({
      ...BOARD_ROUTE,
      page: '%5Fadmin/[projectId]/page.tsx',
      route: '/_admin/[projectId]',
    });
  });

  it.each(['proxy.ts', 'middleware.js'])(
    'shares no route of an application with a proxy, `%s` beside its app directory, which runs ahead of every request',
    async (proxy) => {
      const { app, compiled } = await compiledWith({
        [proxy]: 'export function proxy() {}\n',
      });

      expect(compiled.refusals).toStrictEqual([]);
      expect(routeOf(compiled, app, '/boards/[projectId]')).toStrictEqual({
        ...BOARD_ROUTE,
        private: `the application has a proxy, \`${proxy}\`, which runs ahead of every request and may change any response`,
        shared: false,
      });
      expect(manifestOf(compiled, app).routes.filter((route) => route.shared)).toStrictEqual([]);
    },
  );

  it('refuses a page or a route handler under a dynamic segment named `__proto__`, whose param Next.js hands neither', async () => {
    const { compiled } = await compiledWith({
      'app/feeds/[__proto__]/route.ts': file(
        'export function GET() {',
        "  return new Response('');",
        '}',
      ),
      'app/pins/[__proto__]/page.tsx': file(
        'export default function Page() {',
        '  return <p />;',
        '}',
      ),
    });

    expect(compiled.refusals.map((each) => each.fileName)).toStrictEqual([
      'app/pins/[__proto__]/page.tsx',
      'app/feeds/[__proto__]/route.ts',
    ]);
    expect(compiled.refusals[0]?.reason).toContain(
      '`pins/[__proto__]/page.tsx` is under the dynamic segment `[__proto__]`, whose param Next.js hands it none of',
    );
  });

  it('makes a page none that blocks where a loading state stands around it', async () => {
    const loading = file('export default function Loading() {', '  return <p>…</p>;', '}');
    const { app, compiled } = await compiledWith({ 'app/boards/loading.tsx': loading });

    expect(routeOf(compiled, app, '/boards/[projectId]')).toMatchObject({
      blocking: false,
      shared: true,
    });
  });

  it('refuses one root rendered under two chains of route middleware', async () => {
    const middleware = file(
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      '',
      'export default (async (_context, next) => next()) satisfies RouteMiddleware;',
    );
    // A page of no shape the compile registers, under a chain of its own.
    const status = variant(
      await source(BOARD),
      'projectId={projectId}',
      'projectId={projectId.trim()}',
    );
    const { compiled } = await compiledWith({
      'app/status/[projectId]/middleware.ts': middleware,
      'app/status/[projectId]/page.tsx': status,
    });
    const refusal = refusalOf(compiled);
    const at = positionOf(status, 'import PublicBoard');

    expect(refusal.fileName).toBe('app/status/[projectId]/page.tsx');
    expect([refusal.line, refusal.column]).toStrictEqual([at.line, at.column]);
    expect(refusal.reason).toContain(
      '`components/public-board` is rendered under two chains of route middleware: by `/boards/[projectId]` (`boards/[projectId]/page.tsx`) under none, and by `status/[projectId]/page.tsx` under `status/[projectId]`.',
    );
  });

  it('refuses a route under route middleware whose page prerenders its members, but not one under none', async () => {
    const middleware = file(
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      '',
      'export default (async (_context, next) => next()) satisfies RouteMiddleware;',
    );
    const members = `${await source(BOARD)}\nexport async function generateStaticParams() {\n  return [{ projectId: 'p1' }];\n}\n`;
    const plain = await compiledWith({ [BOARD]: members });

    expect(plain.compiled.refusals).toStrictEqual([]);

    const { compiled } = await compiledWith({
      [BOARD]: members,
      'app/boards/middleware.ts': middleware,
    });

    expect(refusalOf(compiled).reason).toContain(
      '`app/boards/[projectId]/page.tsx` prerenders members of `/boards/[projectId]` (`generateStaticParams`), which route middleware is around',
    );
  });

  it('refuses a route under route middleware a layout along which prerenders its members, at the export, however the layout exports them', async () => {
    const middleware = file(
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      '',
      'export default (async (_context, next) => next()) satisfies RouteMiddleware;',
    );
    const params = file(
      'export async function generateStaticParams() {',
      "  return [{ projectId: 'p1' }];",
      '}',
    );
    const cases: readonly (readonly [string, string, string])[] = [
      // The dynamic segment's own layout, naming another module's export.
      [
        'app/boards/[projectId]/layout.tsx',
        layoutExporting("export { generateStaticParams } from '@/params';"),
        'export { generateStaticParams }',
      ],
      // A layout above it, of a segment of no param, which Next.js asks all the same.
      [
        'app/boards/layout.tsx',
        layoutExporting("export const generateStaticParams = async () => [{ projectId: 'p1' }];"),
        'export const generateStaticParams',
      ],
      // Everything of a module of the application's that exports them.
      [
        'app/boards/[projectId]/layout.tsx',
        layoutExporting("export * from '@/params';"),
        'export *',
      ],
    ];
    for (const [name, text, marker] of cases) {
      const { compiled } = await compiledWith({
        [name]: text,
        'app/boards/middleware.ts': middleware,
        'params.ts': params,
      });
      const refusal = refusalOf(compiled);
      const at = positionOf(text, marker);

      expect(refusal.fileName).toBe(name);
      expect([refusal.line, refusal.column]).toStrictEqual([at.line, at.column]);
      expect(refusal.reason).toContain(
        `\`${name}\` prerenders members of \`/boards/[projectId]\` (\`generateStaticParams\`), which route middleware is around`,
      );
    }

    const plain = await compiledWith({
      'app/boards/[projectId]/layout.tsx': layoutExporting("export * from '@/params';"),
      'params.ts': params,
    });

    expect(plain.compiled.refusals).toStrictEqual([]);
  });

  it('refuses no route under route middleware for a `generateStaticParams` its page or a layout keeps to itself, or exports as its default', async () => {
    const middleware = file(
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      '',
      'export default (async (_context, next) => next()) satisfies RouteMiddleware;',
    );
    // What Next.js reads of a segment is its module's exports by name, none of which these are.
    const cases: readonly Readonly<Record<string, string>>[] = [
      {
        [BOARD]: `${await source(BOARD)}\nasync function generateStaticParams() {\n  return [{ projectId: 'p1' }];\n}\n`,
      },
      {
        'app/boards/[projectId]/layout.tsx': layoutExporting(
          "const generateStaticParams = async () => [{ projectId: 'p1' }];",
        ),
      },
      {
        'app/boards/layout.tsx': file(
          "import type { ReactNode } from 'react';",
          '',
          'export default function generateStaticParams({ children }: { children: ReactNode }) {',
          '  return children;',
          '}',
        ),
      },
    ];
    for (const files of cases) {
      const { compiled } = await compiledWith({ ...files, 'app/boards/middleware.ts': middleware });

      expect(compiled.refusals).toStrictEqual([]);
    }
  });

  it('refuses one root two routes render, whose entry would name one of them', async () => {
    const status = await source(BOARD);
    const { compiled } = await compiledWith({ 'app/status/[projectId]/page.tsx': status });

    expect(refusalOf(compiled).reason).toContain(
      '`components/public-board` is the root of two routes, `/boards/[projectId]` (`boards/[projectId]/page.tsx`) and `/status/[projectId]` (`status/[projectId]/page.tsx`)',
    );
  });

  it('refuses a route two pages are', async () => {
    const { compiled } = await compiledWith({
      'app/(other)/boards/[projectId]/page.tsx': await source(BOARD),
    });

    expect(refusalOf(compiled).reason).toBe(
      '`/boards/[projectId]` is the route of two pages, `(other)/boards/[projectId]/page.tsx` and `boards/[projectId]/page.tsx`: a route is one page.',
    );
  });

  it('writes another build where a page, a layout or a route middleware changes, though no output does', async () => {
    const page = await source(BOARD);
    const layout = file(
      "import type { ReactNode } from 'react';",
      '',
      'export default function L({ children }: { children: ReactNode }) {',
      '  return children;',
      '}',
    );
    const middleware = file(
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      '',
      'export default (async (_context, next) => next()) satisfies RouteMiddleware;',
    );
    const base = {
      [BOARD]: page,
      'app/boards/layout.tsx': layout,
      'app/boards/middleware.ts': middleware,
    };
    const builds = await Promise.all(
      [
        base,
        { ...base, [BOARD]: remarked(page) },
        { ...base, 'app/boards/layout.tsx': remarked(layout) },
        { ...base, 'app/boards/middleware.ts': remarked(middleware) },
      ].map(async (files) => {
        const { app, compiled } = await compiledWith(files);
        return { manifest: { ...manifestOf(compiled, app), buildId: '' }, build: compiled.buildId };
      }),
    );

    expect(new Set(builds.map((each) => JSON.stringify(each.manifest))).size).toBe(1);
    expect(new Set(builds.map((each) => each.build)).size).toBe(builds.length);
  });
});

describe('the compile’s judgement of whether a route’s document may be shared', () => {
  const { boardWith } = routeJudgement();

  it('shares no document of a route whose layout reads the request, the absent cookie included', async () => {
    const layout = await variantSource(
      'probe-request-dependent-layout',
      'app/boards/[projectId]/layout.tsx',
    );

    await expect(boardWith({ 'app/boards/[projectId]/layout.tsx': layout })).resolves.toMatchObject(
      {
        private: '`app/boards/[projectId]/layout.tsx` reads the request (`next/headers`)',
        shared: false,
      },
    );
  });

  it('shares no document of a route whose layout reaches the request through a module of the application’s', async () => {
    const viewer = file(
      "import { cookies } from 'next/headers';",
      '',
      'export async function viewer(): Promise<string> {',
      "  return (await cookies()).get('v')?.value ?? '';",
      '}',
    );
    const layout = file(
      "import type { ReactNode } from 'react';",
      "import { viewer } from '@/viewer';",
      '',
      'export default async function L({ children }: { children: ReactNode }) {',
      '  return <section data-viewer={await viewer()}>{children}</section>;',
      '}',
    );

    await expect(
      boardWith({ 'app/boards/layout.tsx': layout, 'viewer.ts': viewer }),
    ).resolves.toMatchObject({
      private: '`app/boards/layout.tsx` reads the request (`next/headers`)',
      shared: false,
    });
  });

  it('shares no document of a route whose layout reads `connection()` or the search params', async () => {
    const connected = file(
      "import { connection } from 'next/server';",
      "import type { ReactNode } from 'react';",
      '',
      'export default async function L({ children }: { children: ReactNode }) {',
      '  await connection();',
      '  return children;',
      '}',
    );

    await expect(boardWith({ 'app/boards/template.tsx': connected })).resolves.toMatchObject({
      private: '`app/boards/template.tsx` reads the request (`connection`)',
    });
  });

  /** The board's registration where `files` are the application's, its reason and whether shared. */
  async function judgedBoard(files: Readonly<Record<string, string>>): Promise<unknown> {
    const registered = await boardWith(files);
    return registered === undefined
      ? undefined
      : { private: registered.private, shared: registered.shared };
  }

  /** A Client Component that renders the request's query as `read` reads it, imported as `imported`. */
  function highlightOf(imported: string, read: string): string {
    return file(
      "'use client';",
      '',
      imported,
      '',
      'export function Highlight() {',
      `  return <mark>{${read}.get('q')}</mark>;`,
      '}',
    );
  }

  /** A layout that renders the Client Component `@/highlight` around the page. */
  const HIGHLIGHTED_LAYOUT = file(
    "import type { ReactNode } from 'react';",
    "import { Highlight } from '@/highlight';",
    '',
    'export default function L({ children }: { children: ReactNode }) {',
    '  return <section><Highlight />{children}</section>;',
    '}',
  );

  it('shares no document of a route whose layout renders a Client Component that reads `useSearchParams` — named as it is, renamed, or of the module whole — as the server renders it with the request’s query too', async () => {
    const imports: readonly (readonly [string, string])[] = [
      ["import { useSearchParams } from 'next/navigation';", 'useSearchParams()'],
      ["import { useSearchParams as useQuery } from 'next/navigation';", 'useQuery()'],
      ["import * as navigation from 'next/navigation';", 'navigation.useSearchParams()'],
      // Next.js's own modules of it, either build.
      ["import { useSearchParams } from 'next/dist/api/navigation';", 'useSearchParams()'],
      [
        "import { useSearchParams } from 'next/dist/esm/client/components/navigation.js';",
        'useSearchParams()',
      ],
    ];
    const judged = [];
    for (const [imported, read] of imports) {
      judged.push(
        await judgedBoard({
          'app/boards/layout.tsx': HIGHLIGHTED_LAYOUT,
          'highlight.tsx': highlightOf(imported, read),
        }),
      );
    }

    expect(judged).toStrictEqual(imports.map(() => queriedBy('app/boards/layout.tsx')));
  });

  it('shares the document of a route whose layout imports Next.js’s navigation for React’s server whole — either module of Next.js’s own that holds it, either build of it — which holds `notFound` and `redirect` but no `useSearchParams`', async () => {
    const specifiers: readonly string[] = [
      'next/dist/api/navigation.react-server',
      'next/dist/client/components/navigation.react-server',
      'next/dist/esm/api/navigation.react-server.js',
      'next/dist/esm/client/components/navigation.react-server',
    ];
    const judged = [];
    for (const specifier of specifiers) {
      const layout = file(
        "import type { ReactNode } from 'react';",
        `import * as navigation from '${specifier}';`,
        '',
        'export default function L({ children }: { children?: ReactNode }) {',
        '  return children ?? navigation.notFound();',
        '}',
      );
      judged.push(await judgedBoard({ 'app/boards/layout.tsx': layout }));
    }

    expect(judged).toStrictEqual(specifiers.map(() => ({ private: undefined, shared: true })));
  });

  it('shares no document of a route whose root renders a Client Component that reads `useSearchParams`, reached from its page', async () => {
    const board = await source('components/public-board.reactive.tsx');
    const highlighted = variant(
      variant(
        board,
        "import { requirePublishedProject } from '@/publication';",
        "import { requirePublishedProject } from '@/publication';\nimport { Highlight } from '@/highlight';",
      ),
      '<PublicBoardLayout title={project.title}>',
      '<PublicBoardLayout title={project.title}>\n      <Highlight />',
    );

    await expect(
      judgedBoard({
        'components/public-board.reactive.tsx': highlighted,
        'highlight.tsx': highlightOf(
          "import { useSearchParams } from 'next/navigation';",
          'useSearchParams()',
        ),
      }),
    ).resolves.toStrictEqual(queriedBy('app/boards/[projectId]/page.tsx'));
  });

  it('shares no document of a route whose layout names `searchParams` as text', async () => {
    const layout = file(
      "import type { ReactNode } from 'react';",
      '',
      'export default function L(props: { children: ReactNode }) {',
      "  const query: unknown = (props as Readonly<Record<string, unknown>>)['searchParams'];",
      '  return <section data-query={String(query)}>{props.children}</section>;',
      '}',
    );

    await expect(judgedBoard({ 'app/boards/layout.tsx': layout })).resolves.toStrictEqual({
      private: '`app/boards/layout.tsx` reads `searchParams`',
      shared: false,
    });
  });

  describe('shares no document of a route whose layout reads the request by the module’s file, or by the module of Next.js’s own that holds what it reads, either build of it — and shares one that imports a type of it alone', () => {
    const layouts: readonly (readonly [string, string])[] = [
      cookiesLayoutOf('next/headers.js'),
      cookiesLayoutOf('next/dist/server/request/cookies'),
      cookiesLayoutOf('next/dist/api/headers'),
      cookiesLayoutOf('next/dist/esm/api/headers.js'),
      cookiesLayoutOf('next/dist/esm/server/request/cookies'),
      connectionLayoutOf('next/server.js'),
      connectionLayoutOf('next/dist/server/request/connection.js'),
      connectionLayoutOf('next/dist/api/server'),
      connectionLayoutOf('next/dist/server/web/exports'),
      connectionLayoutOf('next/dist/esm/server/web/exports/index.js'),
    ];

    it.each(layouts)('refuses request module form %#', async (layout, read) => {
      await expect(judgedBoard({ 'app/boards/layout.tsx': layout })).resolves.toStrictEqual({
        private: `\`app/boards/layout.tsx\` reads the request (\`${read}\`)`,
        shared: false,
      });
    });

    it('shares a layout importing only a request type', async () => {
      const typed = wrapperOf(
        "import { type ReadonlyHeaders } from 'next/headers';",
        "const shown = async (): Promise<string> => ((): ReadonlyHeaders | undefined => undefined)() === undefined ? '' : 'x';",
      );

      await expect(judgedBoard({ 'app/boards/layout.tsx': typed })).resolves.toStrictEqual({
        private: undefined,
        shared: true,
      });
    });
  });

  it('shares no document of a route whose layout reads the request’s headers or cookies, however it names them: renamed, of the module whole, loaded as it runs', async () => {
    const layouts: readonly string[] = [
      wrapperOf(
        "import { cookies as jar } from 'next/headers';",
        "const shown = async (): Promise<string> => (await jar()).get('v')?.value ?? '';",
      ),
      wrapperOf(
        "import * as request from 'next/headers';",
        "const shown = async (): Promise<string> => (await request.headers()).get('x-v') ?? '';",
      ),
      wrapperOf(
        "const shown = async (): Promise<string> => (await (await import('next/headers')).headers()).get('x-v') ?? '';",
      ),
    ];
    const judged = [];
    for (const layout of layouts) {
      judged.push(await judgedBoard({ 'app/boards/layout.tsx': layout }));
    }

    const headed = {
      private: '`app/boards/layout.tsx` reads the request (`next/headers`)',
      shared: false,
    };

    expect(judged).toStrictEqual(layouts.map(() => headed));
  });

  it('shares no document of a route whose layout, template or loading state reads an input nothing tracks, a library or the session’s identity as it renders', async () => {
    const cases: readonly (readonly [string, string, string])[] = [
      [
        'app/boards/layout.tsx',
        wrapperOf('const shown = async (): Promise<number> => Date.now();'),
        '`app/boards/layout.tsx` reads `Date`, an input nothing tracks',
      ],
      [
        'app/boards/[projectId]/template.tsx',
        wrapperOf(
          "const shown = async (): Promise<string> => (await fetch('https://cms.test/banner')).text();",
        ),
        '`app/boards/[projectId]/template.tsx` reads `fetch`, an input nothing tracks',
      ],
      [
        'app/boards/loading.tsx',
        wrapperOf("import { shown } from 'spinners';"),
        '`app/boards/loading.tsx` reads `shown` of `spinners`, a library whose code the compile does not read',
      ],
      [
        'app/boards/layout.tsx',
        wrapperOf(
          "import { currentUser } from '@arkorlab/reactive-state/server';",
          'const shown = async (): Promise<string> => (await currentUser())?.id ?? "";',
        ),
        "`app/boards/layout.tsx` reads the session's identity (`currentUser`)",
      ],
    ];
    for (const [name, text, reason] of cases) {
      await expect(boardWith({ [name]: text })).resolves.toMatchObject({
        private: reason,
        shared: false,
      });
    }
  });

  it('shares no document of a route whose layout renders a reactive component of its own that reads the session’s identity, or renders one that does', async () => {
    const badge = file(
      "import { currentUser } from '@arkorlab/reactive-state/server';",
      '',
      'export default async function ViewerBadge() {',
      '  const user = await currentUser();',
      '  return <p data-testid="viewer">{user === null ? \'\' : user.id}</p>;',
      '}',
    );
    const frame = file(
      "import ViewerBadge from '@/components/viewer-badge.reactive';",
      '',
      'export default async function ViewerFrame() {',
      '  return (',
      '    <aside>',
      '      <ViewerBadge />',
      '    </aside>',
      '  );',
      '}',
    );
    const layouts = [
      layoutRendering(
        '<ViewerBadge />',
        "import ViewerBadge from '@/components/viewer-badge.reactive';",
      ),
      layoutRendering(
        '<ViewerFrame />',
        "import ViewerFrame from '@/components/viewer-frame.reactive';",
      ),
    ];
    for (const layout of layouts) {
      await expect(
        boardWith({
          'app/boards/layout.tsx': layout,
          'components/viewer-badge.reactive.tsx': badge,
          'components/viewer-frame.reactive.tsx': frame,
        }),
      ).resolves.toMatchObject({
        private: "`components/viewer-badge` reads the session's identity (`currentUser`)",
        shared: false,
      });
    }
  });

  describe('shares no document of a route whose layout or root renders a Client Component that reads, as the server renders it, an input nothing tracks or a library: its body, a hook’s initializer, a form’s action, a helper it exports', () => {
    const rendering = clientModule(
      'export function Widget() {',
      '  return <p>{String(Date.now())}</p>;',
      '}',
    );
    const cases: readonly (readonly [string, string])[] = [
      [rendering, '`app/boards/layout.tsx` reads `Date`, an input nothing tracks'],
      [
        clientModule(
          "import { useState as cell } from 'react';",
          '',
          'export function Widget() {',
          '  const [face] = cell(() => Math.random());',
          '  return <p>{face}</p>;',
          '}',
        ),
        '`app/boards/layout.tsx` reads `Math.random`, an input nothing tracks',
      ],
      [
        clientModule(
          "import { nanoid } from 'nanoid';",
          '',
          'export function Widget() {',
          '  return <p>{nanoid()}</p>;',
          '}',
        ),
        '`app/boards/layout.tsx` reads `nanoid` of `nanoid` (in `controls/widget.tsx`), a library whose code the compile does not read: where only the browser runs it, load it by `import()` in the handler or the effect',
      ],
      [
        clientModule(
          'export function stamp(): number {',
          '  return Date.now();',
          '}',
          '',
          'export function Widget() {',
          '  return <button type="button" onClick={() => console.log(stamp())}>stamp</button>;',
          '}',
        ),
        '`app/boards/layout.tsx` reads `Date`, an input nothing tracks',
      ],
    ];
    const layout = layoutRendering('<Widget />', "import { Widget } from '@/controls/widget';");

    it.each(cases)('refuses client layout form %#', async (text, reason) => {
      await expect(
        boardWith({ 'app/boards/layout.tsx': layout, 'controls/widget.tsx': text }),
      ).resolves.toMatchObject({ private: reason, shared: false });
    });

    it.each([
      { initial: '() => Date.now()', saved: 'initial', shared: false, inline: true },
      { initial: '() => 42', saved: 'initial', shared: true },
      { initial: '() => Date.now()', saved: '() => initial()', shared: false },
    ])(
      'judges a native hook forwarding $initial as $saved during rendering',
      async ({ initial, saved, shared, inline }) => {
        const root = [
          "import { useClock } from '@/hooks/use-clock';",
          "import { useState } from 'react';",
          'export default function PublicBoard({ projectId }: { projectId: string }) {',
          ...(inline === true
            ? [`  const [stamp] = useClock(${initial});`]
            : [
                '  const [label] = useState(projectId);',
                `  const seed = ${initial};`,
                '  const [stamp] = useClock(seed);',
              ]),
          '  return <p>{projectId} {typeof stamp}</p>;',
          '}',
        ].join('\n');
        const route = await boardWith({
          'components/public-board.reactive.tsx': root,
          'hooks/use-clock.ts': [
            "import { useInner } from '@/hooks/use-inner';",
            'export function useClock(callback: () => unknown) { return useInner(1, { initial: callback }); }',
          ].join('\n'),
          'hooks/use-inner.ts': [
            "import { useState } from 'react';",
            `export function useInner(ignored: number, { initial }: { initial: () => unknown }) { return useState(${saved}); }`,
          ].join('\n'),
        });

        expect(route).toMatchObject({ shared });
      },
    );

    it.each([
      { pattern: '{ initial = clock } = {}', argument: '', shared: false },
      { pattern: '{ initial = clock } = {}', argument: '{initial: undefined}', shared: false },
      {
        pattern: '{ initial = clock } = {}',
        argument: '{initial: projectId ? undefined : () => 42}',
        shared: false,
      },
      { pattern: '[initial = clock] = []', argument: '[]', shared: false },
      {
        pattern: '{ options: { initial } = {initial: clock} } = {}',
        argument: '{}',
        shared: false,
      },
      {
        pattern: 'options',
        local: 'const { initial = () => clock() } = options;',
        argument: '{}',
        shared: false,
      },
      {
        pattern: 'options',
        local: 'const read = () => clock(); const { initial = read } = options;',
        argument: '{initial: seed}',
        shared: false,
      },
      { pattern: '{ initial = clock() } = {}', argument: '', saved: '42', shared: false },
      {
        pattern: 'options',
        local: 'const { initial } = options;',
        argument: '{initial: seed}',
        shared: false,
      },
      {
        pattern: 'options',
        local: 'const { payload: [initial] } = options;',
        argument: '{payload: [seed]}',
        shared: false,
      },
      {
        pattern: 'options',
        local: 'const { initial = clock } = options;',
        argument: '{}',
        shared: false,
      },
      {
        pattern: 'options',
        local: 'options.initial = undefined; const { initial = clock } = options;',
        argument: '{initial: () => 42}',
        shared: false,
      },
      {
        pattern: 'options',
        local: 'const key = String(1); const { [key]: initial = clock } = options;',
        argument: '{}',
        shared: false,
      },
      {
        pattern: 'options',
        local: 'const [, ...rest] = options;',
        argument: '[null, seed]',
        saved: 'rest[0]',
        shared: false,
      },
      {
        pattern: '{ options: { ...rest } = {initial: clock} } = {}',
        argument: '{}',
        saved: 'rest.initial',
        shared: false,
      },
      { pattern: '{ [clock() % 2]: initial }', argument: '{0: 0, 1: 1}', shared: false },
      {
        pattern: '[{ [clock() % 2]: initial }]',
        argument: '[{0: 0, 1: 1}]',
        saved: '42',
        shared: false,
      },
    ])(
      'judges a destructured native hook initializer for $pattern called with $argument',
      async ({ pattern, local = '', argument, shared, saved = 'initial' }) => {
        const args = ['seed', argument].filter(Boolean).join(', ');
        const root = [
          "import {useClock} from '@/hooks/use-clock';",
          "import {useState} from 'react';",
          'export default function PublicBoard({projectId}: {projectId:string}) {',
          '  const [label] = useState(projectId);',
          '  const seed = () => Date.now();',
          `  const [time] = useClock(${args});`,
          '  return <p>{label} {typeof time}</p>;',
          '}',
        ].join('\n');
        const route = await boardWith({
          'components/public-board.reactive.tsx': root,
          'hooks/use-clock.ts': [
            "import {useState} from 'react';",
            `export function useClock(clock: () => number, ${pattern}) { ${local} return useState(${saved}); }`,
          ].join('\n'),
        });

        expect(route).toMatchObject({ shared });
      },
    );

    it.each([
      { parameters: '...values', selected: 'values[1]', args: 'fixed, clock', shared: false },
      {
        parameters: 'first, ...values',
        selected: 'values[1]',
        args: 'fixed, fixed, clock',
        shared: false,
      },
      { parameters: '...values', selected: 'values[1]', args: '...[fixed, clock]', shared: false },
      {
        parameters: '...values',
        selected: 'values[1]',
        args: '...(projectId ? [fixed, clock] : [fixed, fixed])',
        shared: false,
      },
      {
        parameters: 'clock, ...[, initial = clock]',
        selected: 'initial',
        args: 'clock, fixed',
        shared: false,
      },
      {
        parameters: 'index, ...values',
        selected: 'values[index]',
        args: 'Number(projectId), fixed, clock',
        shared: false,
      },
    ])(
      'tracks a rest parameter index for $parameters selecting $selected from $args',
      async ({ parameters, selected, args, shared }) => {
        const root = [
          "import {useList} from '@/hooks/use-list';",
          "import {useState} from 'react';",
          'export default function PublicBoard({projectId}: {projectId:string}) {',
          '  const [label] = useState(projectId);',
          '  const fixed = () => 42;',
          '  const clock = () => Date.now();',
          `  const [time] = useList(${args});`,
          '  return <p>{label} {typeof time}</p>;',
          '}',
        ].join('\n');

        await expect(
          boardWith({
            'components/public-board.reactive.tsx': root,
            'hooks/use-list.ts': [
              "import {useState} from 'react';",
              `export function useList(${parameters}) { return useState(${selected}); }`,
            ].join('\n'),
          }),
        ).resolves.toMatchObject({ shared });
      },
    );

    it.each([
      { args: 'clock', shared: false },
      { args: 'clock, undefined', shared: false },
      { args: 'clock, projectId ? fixed : undefined', shared: false },
      { args: 'clock, fixed', second: 'clock', shared: false },
      { args: 'clock, clock', outer: 'initial = () => 42', shared: false },
      { args: 'clock, fixed', second: 'clock', outer: 'initial', shared: false },
    ])(
      'checks the default of a hook parameter called with $args',
      async ({ args, second, outer, shared }) => {
        const root = [
          "import {useDraft} from '@/hooks/use-draft';",
          "import {useState} from 'react';",
          'export default function PublicBoard({projectId}: {projectId:string}) {',
          '  const [label] = useState(projectId);',
          '  const fixed = () => 42;',
          '  const clock = () => Date.now();',
          `  const [draft] = useDraft(${args});`,
          ...(second === undefined ? [] : [`  const [other] = useDraft(${second});`]),
          '  return <p>{label} {typeof draft}</p>;',
          '}',
        ].join('\n');
        const fn = outer === undefined ? 'useDraft' : 'useInner';

        await expect(
          boardWith({
            'components/public-board.reactive.tsx': root,
            'hooks/use-draft.ts': [
              "import {useState} from 'react';",
              `export function ${fn}(clock, initial = () => clock()) { return useState(initial); }`,
              ...(outer === undefined
                ? []
                : [`export function useDraft(clock, ${outer}) {return useInner(clock, initial);}`]),
            ].join('\n'),
          }),
        ).resolves.toMatchObject({ shared });
      },
    );

    it.each([
      { initializer: '() => Date.now()', shared: false },
      { initializer: '() => 42', shared: true },
    ])(
      'reads a named initializer through a React state re-export: $initializer',
      async ({ initializer, shared }) => {
        const root = [
          "import { cell } from '@/ui/react-state';",
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          'export default function PublicBoard({projectId}:{projectId:string}) {',
          '  const [name] = useReactiveState(projectId);',
          `  const stamp = ${initializer};`,
          '  const [time] = cell(stamp);',
          '  return <p>{name} {typeof time}</p>;',
          '}',
        ].join('\n');
        const route = await boardWith({
          'ui/react-state.ts': "export {useState as cell} from 'react';",
          'components/public-board.reactive.tsx': root,
        });

        expect(route).toMatchObject(
          shared
            ? { shared }
            : {
                private: '`components/public-board` reads `Date`, an input nothing tracks',
                shared,
              },
        );
      },
    );

    it('reads an aliased useState initializer in the client part of a reactive root', async () => {
      const root = [
        "import View from 'react';",
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        'export default function PublicBoard({ projectId }: { projectId: string }) {',
        '  const [name] = useReactiveState(projectId);',
        '  const [stamp] = View.useState(() => Date.now());',
        '  return <p>{name} {stamp}</p>;',
        '}',
      ].join('\n');

      await expect(
        boardWith({ 'components/public-board.reactive.tsx': root }),
      ).resolves.toMatchObject({
        private: '`components/public-board` reads `Date`, an input nothing tracks',
        shared: false,
      });
    });

    it.each([
      {
        name: 'a named initializer',
        declarations: ['const makeStamp = () => Date.now();'],
        argument: 'makeStamp',
        shared: false,
      },
      {
        name: 'an aliased initializer that calls a local helper',
        declarations: [
          'const now = () => Date.now();',
          'const makeStamp = () => now();',
          'const initial = makeStamp;',
        ],
        argument: 'initial',
        shared: false,
      },
      {
        name: 'a named choice of initializers',
        declarations: ["const initial = name === 'one' ? () => Date.now() : () => 0;"],
        argument: 'initial',
        shared: false,
      },
      {
        name: 'a choice of named initializers',
        declarations: ['const now = () => Date.now();', 'const zero = () => 0;'],
        argument: "name === 'one' ? now : zero",
        shared: false,
      },
      {
        name: 'a choice of plain initial values',
        declarations: [],
        argument: "name === 'one' ? 1 : 2",
        shared: true,
      },
      {
        name: 'a method initializer',
        declarations: ['const clock = { initial() { return Date.now(); } };'],
        argument: 'clock.initial',
        shared: false,
      },
      {
        name: 'a method initializer with a default',
        declarations: ['const clock = { initial(time = Date.now()) { return time; } };'],
        argument: 'clock.initial',
        shared: false,
      },
      {
        name: 'an initial value read through a getter',
        declarations: ['const clock = { get initial() { return Date.now(); } };'],
        argument: 'clock.initial',
        shared: false,
      },
      {
        name: 'a getter that supplies a callable initializer',
        declarations: ['const clock = { get initial() { return () => Date.now(); } };'],
        argument: 'clock.initial',
        shared: false,
      },
      {
        name: 'a named deterministic initializer',
        declarations: ['const makeStamp = () => name.length;'],
        argument: 'makeStamp',
        shared: true,
      },
    ])(
      'judges $name passed to useState in a reactive root',
      async ({ declarations, argument, shared }) => {
        const root = [
          "import * as View from 'react';",
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          'export default function PublicBoard({ projectId }: { projectId: string }) {',
          '  const [name] = useReactiveState(projectId);',
          ...declarations,
          `  const [stamp] = View.useState(${argument});`,
          '  return <button onClick={() => console.log(stamp)}>{name}</button>;',
          '}',
        ].join('\n');

        await expect(
          boardWith({ 'components/public-board.reactive.tsx': root }),
        ).resolves.toMatchObject({
          shared,
          ...(!shared && {
            private: '`components/public-board` reads `Date`, an input nothing tracks',
          }),
        });
      },
    );

    it('refuses reactive root client input', async () => {
      const root = variant(
        variant(
          await source('components/public-board.reactive.tsx'),
          "import { requirePublishedProject } from '@/publication';",
          "import { requirePublishedProject } from '@/publication';\nimport { Widget } from '@/controls/widget';",
        ),
        '<PublicBoardLayout title={project.title}>',
        '<PublicBoardLayout title={project.title}>\n      <Widget />',
      );

      await expect(
        boardWith({
          'components/public-board.reactive.tsx': root,
          'controls/widget.tsx': rendering,
        }),
      ).resolves.toMatchObject({
        private: '`components/public-board` reads `Date`, an input nothing tracks',
        shared: false,
      });
    });
  });
});

describe('the compile of an application whose app directory registers nothing', () => {
  it('writes the host’s registry all the same, empty', async () => {
    using api = openTypeScript();
    const app = await application();
    for (const directory of ['boards', 'hubs', 'projects', 'teams']) {
      await rm(path.join(app.src, 'app', directory), { recursive: true });
    }
    const compiled = compiledApp(app, api);
    const routes = output(compiled, app, 'routes.ts');
    await removed(app);

    expect(routes).toContain('export const routes: readonly RouteRegistration[] = [];');
    expect(routes).toContain(
      'export const envelopes: Readonly<Record<string, MiddlewareEnvelope>> = {};',
    );
  });
});
