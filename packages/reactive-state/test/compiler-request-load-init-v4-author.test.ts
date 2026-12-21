import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { writesBetweenCalls } from './support/write-reasons.ts';

const CASES = [
  {
    name: 'request dynamic import',
    writer: "import { box } from '@/viewer-box'; box.viewer = 'private';",
    route:
      "export async function GET() { await import('@/writers/private'); return new Response(); }",
    shared: false,
  },
  {
    name: 'request require',
    writer: "import { box } from '@/viewer-box'; box.viewer = 'private';",
    route:
      "declare function require(name: string): unknown; export function GET() { require('@/writers/private'); return new Response(); }",
    shared: false,
  },
  {
    name: 'request readonly module',
    writer: "import { box } from '@/viewer-box'; void box.viewer;",
    route:
      "export async function GET() { await import('@/writers/private'); return new Response(); }",
    shared: true,
  },
  {
    name: 'request transitive side-effect import',
    writer: "import '@/writers/next';",
    route:
      "export async function GET() { await import('@/writers/private'); return new Response(); }",
    shared: false,
  },
  {
    name: 'request shadowed require',
    writer: "import { box } from '@/viewer-box'; box.viewer = 'private';",
    route:
      "function require(_name: string) { return {}; } export function GET() { require('@/writers/private'); return new Response(); }",
    shared: true,
  },
  {
    name: 'browser-only dynamic import',
    writer: "import { box } from '@/viewer-box'; box.viewer = 'private';",
    route: 'export function GET() { return new Response(); }',
    browser: true,
    shared: true,
  },
  {
    name: 'already-started module also requested later',
    writer: "import { box } from '@/viewer-box'; box.viewer = 'private';",
    route:
      "import '@/writers/private'; export async function GET() { await import('@/writers/private'); return new Response(); }",
    shared: false,
  },
  {
    name: 'request independent holder',
    writer: "import { other } from '@/other-box'; other.viewer = 'private';",
    route:
      "export async function GET() { await import('@/writers/private'); return new Response(); }",
    shared: true,
  },
] as const;

describe('request-loaded initialization writes', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const { writer, route, shared } = row;
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'other-box.ts': "export const other = { viewer: '' };",
      'writers/private.ts': writer,
      'writers/next.ts': "import { box } from '@/viewer-box'; box.viewer = 'private';",
      'app/api/remember/route.ts': route,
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
      'writers/next.ts',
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
    const diagnostics = files
      .flatMap((file) => diagnosticsFor(file))
      .map(({ code, text }) => ({ code, text }));

    expect(diagnostics).toStrictEqual([]);

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };

    const board = manifest.routes.find((entry) => entry.route === '/boards/[projectId]');

    // A row that names its reason is refused for that one, which is no write between calls.
    const loaded = 'private' in row ? row.private : undefined;

    expect(board).toMatchObject({ shared, ...(loaded !== undefined && { private: loaded }) });
    expect(writesBetweenCalls(board?.private)).toBe(!shared && loaded === undefined);
  });
});
