import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { compileApp, openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, type Application, output, removed } from './fixtures/application.ts';

/**
 * A bundler's load of the modules a pattern matches — `import.meta.glob` of Turbopack and of Vite,
 * webpack's `import.meta.webpackContext` — names none of them, so a route whose code reaches one is not
 * shared, as one that loads a module by a name it computes (`unnamedLoadIn`, `load-specifiers.ts`): what
 * is loaded may read the request, or show what another module keeps. What a route guard makes of one is
 * `compiler-guarded-computed-loads.test.ts`'s, and a middleware's two parts
 * `middleware-dynamic-imports.test.ts`'s.
 */

/** A source file of `lines`. */
function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

const LAYOUT = 'app/boards/layout.tsx';

/** A widget that reads the visitor's cookies, which a layout's pattern matches. */
const WIDGETS = {
  'widgets/visitor.tsx': file(
    "import { cookies } from 'next/headers';",
    'export default async function Visitor() {',
    "  return <p>{(await cookies()).get('name')?.value}</p>;",
    '}',
  ),
};

/** The layout of the boards, of `imports`, whose function makes `made` and shows it. */
function layout(made: string, ...imports: readonly string[]): string {
  return file(
    "import type { ReactNode } from 'react';",
    ...imports,
    'export default async function Layout({ children }: { children: ReactNode }) {',
    `  const widgets: Record<string, any> = ${made};`,
    '  return <section>{Object.keys(widgets).length}{children}</section>;',
    '}',
  );
}

interface Row {
  readonly what: string;
  readonly files: Readonly<Record<string, string>>;
  /** Why the board's route is the request's; none where it is shared. */
  readonly reason: string | undefined;
}

const GLOB = 'reads `import.meta.glob`, an input nothing tracks';

const ROWS: readonly Row[] = [
  {
    files: { [LAYOUT]: layout("import.meta.glob('../../widgets/*.tsx', { eager: true })") },
    reason: GLOB,
    what: 'a layout loads what a pattern matches, together',
  },
  {
    files: { [LAYOUT]: layout("import.meta.glob('../../widgets/*.tsx')") },
    reason: GLOB,
    what: 'a layout loads what a pattern matches, each as it is asked for',
  },
  {
    files: { [LAYOUT]: layout("(import.meta as any)['glob']('../../widgets/*.tsx')") },
    reason: GLOB,
    what: 'it reads the member past a cast, by its text',
  },
  {
    files: {
      [LAYOUT]: layout('widgetsOf()', "import { widgetsOf } from '@/widgets';"),
      'widgets/index.ts': file(
        "export function widgetsOf() { return import.meta.glob('./*.tsx', { eager: true }); }",
      ),
    },
    reason: GLOB,
    what: 'a helper of a layout’s loads them',
  },
  {
    files: {
      [LAYOUT]: layout("import.meta.webpackContext('../../widgets')"),
    },
    reason: 'reads `import.meta.webpackContext`, an input nothing tracks',
    what: 'a layout loads what webpack’s context matches',
  },
  {
    files: { [LAYOUT]: layout('{ address: import.meta.url }') },
    reason: undefined,
    what: 'a layout reads another member of `import.meta`',
  },
  {
    files: {
      [LAYOUT]: layout('{ load: <LoadMore /> }', "import { LoadMore } from '@/load-more';"),
      'load-more.tsx': file(
        "'use client';",
        'export function LoadMore() {',
        "  return <button onClick={() => { void import.meta.glob('./widgets/*.tsx'); }}>More</button>;",
        '}',
      ),
    },
    reason: undefined,
    what: 'a browser’s event loads them',
  },
];

describe('a route whose code loads the modules a pattern matches', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map((app) => removed(app)));
  });

  it.each(ROWS)('is judged where $what', async ({ files, reason }) => {
    const app = await application({ ...WIDGETS, ...files });
    apps.push(app);
    const compiled = compileApp({
      api,
      appDir: app.appDir,
      outDir: app.out,
      shells: false,
      srcDir: app.src,
    });

    expect(compiled.refusals).toStrictEqual([]);

    const { routes } = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = routes.find((each) => each.route === '/boards/[projectId]');

    expect(board?.shared).toBe(reason === undefined);
    expect(board?.private ?? '').toContain(reason ?? '');
  });
});
