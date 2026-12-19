import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, expect } from 'vitest';

import { type Compiled, openTypeScript } from '../../src/compiler/index.ts';
import type { RouteRegistration } from '../../src/routing.ts';
import {
  type Application,
  application,
  compiledApp,
  node,
  output,
  removed,
  source,
  variant,
} from '../fixtures/application.ts';

/**
 * What the cases of `compiler-routes.test.ts` share: the routes and the modules they write, and
 * the compiles of the judgement of whether a route’s document may be shared.
 */

export const BOARD = 'app/boards/[projectId]/page.tsx';

/** The v3 project page's route: the request's, its root given its search params' values beside its param. */
export const PROJECT_ROUTE: RouteRegistration = {
  blocking: false,
  middleware: [],
  page: 'projects/[projectId]/page.tsx',
  params: ['projectId'],
  private: "`components/project` is given props beside its route's params (`filter`, `selectedId`)",
  props: { projectId: 'projectId' },
  root: 'components/project',
  route: '/projects/[projectId]',
  shared: false,
};

export const BOARD_ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'boards/[projectId]/page.tsx',
  params: ['projectId'],
  props: { projectId: 'projectId' },
  root: 'components/public-board',
  route: '/boards/[projectId]',
  shared: true,
};

/** The fifth version's public hub: the request's, as what it renders reads the viewer. */
export const HUB_ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'hubs/[projectId]/page.tsx',
  params: ['projectId'],
  private: "`components/personal-workspace` reads the session's identity (`currentUser`)",
  props: { projectId: 'projectId' },
  root: 'components/project-hub',
  route: '/hubs/[projectId]',
  shared: false,
  // Its root a guard and then the hub's contents alone, whose workspace a `<Suspense>` holds: a
  // shell of the board, the workspace each visitor's own.
  shell: { child: 'components/hub-contents', props: { projectId: 'projectId' } },
};

/** The fifth version's team hub: the request's, as its root admits members alone. */
export const TEAM_HUB_ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'teams/[projectId]/hub/page.tsx',
  params: ['projectId'],
  private: "`components/team-hub` reads the session's identity (`requireUser`)",
  props: { projectId: 'projectId' },
  root: 'components/team-hub',
  route: '/teams/[projectId]/hub',
  shared: false,
  shell: { child: 'components/hub-contents', props: { projectId: 'projectId' } },
};

/** A source file of `lines`. */
export function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

/**
 * A page of the first shape, rendering `root` (an import's specifier) of the `projectId` it is
 * given, of a route of `params`.
 */
export function directPage(root: string, params: string): string {
  return file(
    `import Root from '${root}';`,
    '',
    `export default async function Page({ params }: { params: Promise<{ ${params} }> }) {`,
    `  const { ${params.replaceAll(/: string;?/gu, ',').replace(/,\s*$/u, '')} } = await params;`,
    '  return <Root projectId={projectId} />;',
    '}',
  );
}

export const BOARD_PAGE = directPage('@/components/public-board.reactive', 'projectId: string;');

/** Why a route is the request's whose `owner` renders a part that reads `useSearchParams`. */
export function queriedBy(owner: string): unknown {
  return {
    private: `\`${owner}\` reads the request's query (\`useSearchParams\`), which the server renders it with too`,
    shared: false,
  };
}

/** `text` with a comment more at its end: another source, of the same code. */
export function remarked(text: string): string {
  return `${text}// remarked\n`;
}

/**
 * A layout, a template or a loading state that renders what `lines` make of `shown` around its
 * children.
 */
export function wrapperOf(...lines: readonly string[]): string {
  return file(
    "import type { ReactNode } from 'react';",
    ...lines,
    '',
    'export default async function W({ children }: { children?: ReactNode }) {',
    '  return <section data-shown={await shown()}>{children}</section>;',
    '}',
  );
}

/** A layout reading cookies from one public or internal Next.js module spelling. */
export function cookiesLayoutOf(specifier: string): readonly [string, string] {
  return [
    wrapperOf(
      `import { cookies } from '${specifier}';`,
      "const shown = async (): Promise<string> => (await cookies()).get('v')?.value ?? '';",
    ),
    'next/headers',
  ];
}

/** A layout reading the connection API from one Next.js module spelling. */
export function connectionLayoutOf(specifier: string): readonly [string, string] {
  return [
    wrapperOf(
      `import { connection } from '${specifier}';`,
      'const shown = async (): Promise<string> => { await connection(); return String(1); };',
    ),
    'connection',
  ];
}

/** A Client Component's module, `'use client'`, of `lines`. */
export function clientModule(...lines: readonly string[]): string {
  return file("'use client';", '', ...lines);
}

/** A layout that renders `element` ahead of its children, of what `lines` import. */
export function layoutRendering(element: string, ...lines: readonly string[]): string {
  return file(
    "import type { ReactNode } from 'react';",
    ...lines,
    '',
    'export default function L({ children }: { children: ReactNode }) {',
    '  return (',
    '    <section>',
    `      ${element}`,
    '      {children}',
    '    </section>',
    '  );',
    '}',
  );
}

/** A module that holds a viewer's name, and reads it. */
const VIEWER_BOX = file(
  "export const box = { viewer: '' };",
  '',
  'export function viewerName(): string {',
  '  return box.viewer;',
  '}',
);

/** Whether a route's document is shared, and why not, as its registration says: neither of none. */
interface Judged {
  readonly private: string | undefined;
  readonly shared: boolean | undefined;
}

/** What `route` says of whether its document is shared, and why not. */
function judgedOf(route: RouteRegistration | undefined): Judged {
  return { private: route?.private, shared: route?.shared };
}

/**
 * The files of an application whose board's root shows what `@/viewer-box` holds of a viewer, and
 * whose project page — another route's, rendered for a session — calls `rememberViewer` of
 * `@/viewer-store` (`store`); and `more`.
 */
async function rememberedViewer(
  store: string,
  more: Readonly<Record<string, string>> = {},
): Promise<Readonly<Record<string, string>>> {
  const root = variant(
    variant(
      await source('components/public-board.reactive.tsx'),
      "import { requirePublishedProject } from '@/publication';",
      "import { viewerName } from '@/viewer-box';\nimport { requirePublishedProject } from '@/publication';",
    ),
    '<PublicBoardLayout title={project.title}>',
    '<PublicBoardLayout title={project.title + viewerName()}>',
  );
  const project = variant(
    variant(
      await source('components/project.reactive.tsx'),
      "import type { TodoFilter } from '@/navigation';",
      "import type { TodoFilter } from '@/navigation';\nimport { rememberViewer } from '@/viewer-store';",
    ),
    'export default function Project({ projectId, filter, selectedId }: {',
    'export default async function Project({ projectId, filter, selectedId }: {',
  ).replace(
    '  return (\n    <ProjectAccess',
    '  await rememberViewer();\n  return (\n    <ProjectAccess',
  );
  return {
    'components/project.reactive.tsx': project,
    'components/public-board.reactive.tsx': root,
    'viewer-box.ts': VIEWER_BOX,
    'viewer-store.ts': store,
    ...more,
  };
}

/** A layout that renders its children as they are, and exports what `lines` export beside them. */
export function layoutExporting(...lines: readonly string[]): string {
  return file(
    "import type { ReactNode } from 'react';",
    '',
    ...lines,
    '',
    'export default function L({ children }: { children: ReactNode }) {',
    '  return children;',
    '}',
  );
}

interface Manifested {
  readonly routes: readonly RouteRegistration[];
  readonly middleware: readonly unknown[];
  readonly buildId: string;
}

export function manifestOf(compiled: Compiled, app: Application): Manifested {
  return JSON.parse(output(compiled, app, 'manifest.json')) as Manifested;
}

/** The registration of `route` a compile wrote, or none. */
export function routeOf(
  compiled: Compiled,
  app: Application,
  route: string,
): RouteRegistration | undefined {
  return manifestOf(compiled, app).routes.find((each) => each.route === route);
}

/** Runs `body`, an expression of `registry` — the authority's registry the compile wrote — in Node. */
export function inAuthority(app: Application, body: string): unknown {
  const paths = path.join(import.meta.dirname, '../../src/authority/paths.ts');
  const ran = node(
    [
      `import { registerPaths } from ${JSON.stringify(paths)};`,
      `registerPaths(${JSON.stringify(app.tsconfig)});`,
      `const registry = await import(${JSON.stringify(path.join(app.out, 'authority.mts'))});`,
      `process.stdout.write(JSON.stringify(${body}));`,
    ].join('\n'),
    app.root,
  );
  if (ran.status !== 0) {
    throw new Error(ran.stderr);
  }
  return JSON.parse(ran.stdout) as unknown;
}

/** What the cases of the judgement compile, and the applications they leave for it to remove. */
interface RouteJudgement {
  readonly apps: Application[];
  readonly boardWith: (
    files: Readonly<Record<string, string>>,
  ) => Promise<RouteRegistration | undefined>;
  readonly compile: (app: Application) => Compiled;
  readonly judgedWith: (store: string, more?: Readonly<Record<string, string>>) => Promise<Judged>;
}

/**
 * The judgement’s compiles of a suite: the compiler opened once for it, each application it
 * makes removed after it.
 */
export function routeJudgement(): RouteJudgement {
  let api: API;
  const apps: Application[] = [];

  // eslint-disable-next-line vitest/require-top-level-describe -- The caller registers this hook in its own suite.
  beforeAll(() => {
    api = openTypeScript();
  });

  // eslint-disable-next-line vitest/require-top-level-describe -- The caller registers this hook in its own suite.
  afterAll(async () => {
    api[Symbol.dispose]();
    for (const each of apps) {
      await removed(each);
    }
  });

  /** The board's registration, of a compile of `files` over the fixture's application. */
  async function boardWith(
    files: Readonly<Record<string, string>>,
  ): Promise<RouteRegistration | undefined> {
    const app = await application(files);
    apps.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    return routeOf(compiled, app, '/boards/[projectId]');
  }

  /** What the board's registration says, of a compile of `rememberedViewer(store, more)`. */
  async function judgedWith(
    store: string,
    more: Readonly<Record<string, string>> = {},
  ): Promise<Judged> {
    return judgedOf(await boardWith(await rememberedViewer(store, more)));
  }

  return {
    apps,
    boardWith,
    compile: (app) => compiledApp(app, api),
    judgedWith,
  };
}
