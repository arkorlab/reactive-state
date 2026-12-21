import { rm } from 'node:fs/promises';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Compiled, openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import {
  application,
  type Application,
  compiledApp,
  output,
  removed,
  variant,
} from './fixtures/application.ts';

function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

function directPage(root: string, params: string): string {
  return file(
    `import Root from '${root}';`,
    '',
    `export default async function Page({ params }: { params: Promise<{ ${params} }> }) {`,
    `  const { ${params.replaceAll(/: string;?/gu, ',').replace(/,\s*$/u, '')} } = await params;`,
    '  return <Root projectId={projectId} />;',
    '}',
  );
}

const BOARD_PAGE = directPage('@/components/public-board.reactive', 'projectId: string;');

function clientModule(...lines: readonly string[]): string {
  return file("'use client';", '', ...lines);
}

function layoutRendering(element: string, ...lines: readonly string[]): string {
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

interface Manifested {
  readonly routes: readonly RouteRegistration[];
  readonly middleware: readonly unknown[];
  readonly buildId: string;
}

function manifestOf(compiled: Compiled, app: Application): Manifested {
  return JSON.parse(output(compiled, app, 'manifest.json')) as Manifested;
}

function routeOf(
  compiled: Compiled,
  app: Application,
  route: string,
): RouteRegistration | undefined {
  return manifestOf(compiled, app).routes.find((each) => each.route === route);
}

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

  /**
   * What a compile of `page` at `route` refuses, and registers of the route: the page compiled in an
   * application of its own, with no board beside it — a root is one route's.
   */
  async function registered(
    route: string,
    page: string,
  ): Promise<{ readonly refusals: unknown; readonly registration: unknown }> {
    const { app, compiled } = await compiledWith({ [`app${route}/page.tsx`]: page }, [
      'app/boards',
    ]);
    return { refusals: compiled.refusals, registration: routeOf(compiled, app, route) };
  }

  describe('each optional root render path', () => {
    const returned = 'return <Root projectId={projectId} />;';
    const pages: Readonly<Record<string, string>> = {
      '/anded/[projectId]': variant(
        BOARD_PAGE,
        returned,
        'return <>{false && <Root projectId={projectId} />}</>;',
      ),
      '/called/[projectId]': variant(
        BOARD_PAGE,
        returned,
        'return <>{[0].map(() => <Root projectId={projectId} />)}</>;',
      ),
      '/chosen/[projectId]': variant(
        BOARD_PAGE,
        returned,
        'return projectId.length > 0 ? <Root projectId={projectId} /> : null;',
      ),
      '/nested/[projectId]': file(
        "import { Suspense } from 'react';",
        "import Root from '@/components/public-board.reactive';",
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
        '  return projectId.length > 0 ? <Root projectId={projectId} /> : null;',
        '}',
      ),
      '/ored/[projectId]': variant(
        BOARD_PAGE,
        returned,
        'return <>{projectId.length === 0 || <Root projectId={projectId} />}</>;',
      ),
      '/returned/[projectId]': variant(
        BOARD_PAGE,
        returned,
        `if (projectId.length === 0) {\n    return null;\n  }\n  ${returned}`,
      ),
    };

    it.each(Object.entries(pages).map(([route, page]) => ({ route, page })))(
      'leaves optional root route $route unregistered',
      async ({ route, page }) => {
        await expect(registered(route, page)).resolves.toStrictEqual({
          refusals: [],
          registration: undefined,
        });
      },
    );
  });

  it('registers the root present in both conditional branches', async () => {
    const returned = 'return <Root projectId={projectId} />;';
    const branched = variant(
      BOARD_PAGE,
      returned,
      'return projectId.length > 0 ? <Root projectId={projectId} /> : <main><Root projectId={projectId} /></main>;',
    );

    await expect(registered('/branched/[projectId]', branched)).resolves.toMatchObject({
      refusals: [],
      registration: {
        private: 'the page renders more than its root of its params',
        root: 'components/public-board',
        shared: false,
      },
    });
  });
});

describe('the compile’s judgement of whether a route’s document may be shared', () => {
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

  async function boardWith(
    files: Readonly<Record<string, string>>,
  ): Promise<RouteRegistration | undefined> {
    const app = await application(files);
    apps.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    return routeOf(compiled, app, '/boards/[projectId]');
  }

  describe('each browser-only client input', () => {
    const widgets = [
      clientModule(
        'export function Widget() {',
        '  return <button type="button" onClick={() => console.log(Date.now())}>stamp</button>;',
        '}',
      ),
      clientModule(
        "import { useEffect } from 'react';",
        '',
        'export function Widget() {',
        '  useEffect(() => {',
        '    console.log(Date.now());',
        '  }, []);',
        '  return <p>tick</p>;',
        '}',
      ),
      clientModule(
        'export function Widget() {',
        '  const stamp = (): void => {',
        '    console.log(Date.now());',
        '  };',
        '  return <button type="button" onClick={() => stamp()}>stamp</button>;',
        '}',
      ),
      clientModule(
        'function stamped(): number {',
        '  return Date.now();',
        '}',
        '',
        'export function Widget() {',
        '  return <button type="button" onClick={() => console.log(stamped())}>stamp</button>;',
        '}',
      ),
      clientModule(
        "import { useCallback } from 'react';",
        '',
        'export function Widget() {',
        '  const stamp = useCallback(() => console.log(Date.now()), []);',
        '  return <button type="button" onClick={stamp}>stamp</button>;',
        '}',
      ),
      clientModule(
        'export function Widget() {',
        '  return <p ref={(node) => console.log(node, Date.now())}>tick</p>;',
        '}',
      ),
    ];
    const layout = layoutRendering('<Widget />', "import { Widget } from '@/controls/widget';");

    it.each(widgets)('shares browser-only client input form %#', async (text) => {
      await expect(
        boardWith({ 'app/boards/layout.tsx': layout, 'controls/widget.tsx': text }),
      ).resolves.toMatchObject({ shared: true });
    });
  });
});
