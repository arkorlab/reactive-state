import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const cases = [
  {
    name: 'startup-only direct eval',
    writer: "import { box } from '@/viewer-box'; eval(\"box.viewer = 'private'\");",
    route: "import '@/writers/private'; export function GET() { return new Response(); }",
    shared: true,
  },
  {
    name: 'startup-only dynamic eval module',
    writer: "import { box } from '@/viewer-box'; eval(\"box.viewer = 'private'\");",
    route: "void import('@/writers/private'); export function GET() { return new Response(); }",
    shared: true,
  },
  {
    name: 'late indirect eval',
    writer: "import { box } from '@/viewer-box'; void box; globalThis.eval('void 0');",
    route:
      "export async function GET() { await import('@/writers/private'); return new Response(); }",
    shared: true,
  },
  {
    name: 'late eval separate holder',
    writer: "import { other } from '@/other-box'; eval(\"other.viewer = 'private'\");",
    route:
      "export async function GET() { await import('@/writers/private'); return new Response(); }",
    shared: true,
  },
  {
    name: 'browser-only eval module load',
    writer: "import { box } from '@/viewer-box'; eval(\"box.viewer = 'private'\");",
    route: 'export function GET() { return new Response(); }',
    browser: true,
    shared: true,
  },
] as const;

describe('request-loaded direct eval writes', () => {
  const { apps, compile } = compilerApplications();

  it.each(cases)('$name', async (row) => {
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'other-box.ts': "export const other = { viewer: '' };",
      'writers/private.ts': row.writer,
      'app/api/remember/route.ts': row.route,
      'app/computed/page.tsx':
        'browser' in row
          ? "'use client'; import { useEffect } from 'react'; export default function Page() { useEffect(() => { void import('@/writers/private'); }, []); return <p>quiet</p>; }"
          : 'export default function Page() { return <p>quiet</p>; }',
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({ children }: { children: ReactNode }) { return <section data-viewer={box.viewer}>{children}</section>; }",
    });
    apps.push(app);
    const files = [
      'viewer-box.ts',
      'other-box.ts',
      'writers/private.ts',
      'app/api/remember/route.ts',
      'app/computed/page.tsx',
      'app/boards/layout.tsx',
    ].map((file) => path.join(app.src, file));
    using checker = openTypeScript(app.root);
    using program = checker.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    function diagnosticsFor(file: string) {
      return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)];
    }

    expect(files.flatMap((file) => diagnosticsFor(file))).toStrictEqual([]);

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: row.shared });
  });
});
