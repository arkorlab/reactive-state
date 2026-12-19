import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Constructor argument tuples retain the original body stream handed to the native body. */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly holder?: string;
  readonly nativeChanged: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'a Response fixed argument tuple retains its stream owner',
    called: 'await new Response(...([box.response.body] as const)).text()',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'a saved constructor tuple retains the selected body',
    called: 'const given = [box.response.body] as const; await new Response(...given).text()',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'a nested tuple spread retains the selected body',
    called:
      'const first = [box.response.body] as const; await new Response(...([...first] as const)).text()',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'a whole native Response alias retains its tuple body',
    called: 'const Copy = Response; await new Copy(...([box.response.body] as const)).text()',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'a global native Response retains its literal tuple body',
    called: "await new globalThis['Response'](...([box.response.body] as const)).text()",
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'a known Response body prefix survives an unread later tail',
    called:
      'function tail(): [] { return []; } await new Response(...([box.response.body] as const), ...tail()).text()',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'a Request tuple retains the stream in its init position',
    called:
      "await new Request(...(['https://example.test/', { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit] as const)).text()",
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'a whole native Request alias retains its tuple init body',
    called:
      "const Copy = Request; await new Copy(...(['https://example.test/', { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit] as const)).text()",
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'a known Request init body survives an unread later tail',
    called:
      "function tail(): [] { return []; } await new Request(...(['https://example.test/', { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit] as const), ...tail()).text()",
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'the direct Response stream handoff keeps its existing write',
    called: 'await new Response(box.response.body).text()',
    nativeChanged: true,
    shared: false,
  },
];

describe('native constructor tuple body handoffs', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['CONSTRUCTOR_SPREAD_BODY_OBSERVATIONS'];
    if (record !== undefined) writeFileSync(record, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder = row.holder ?? "export function box() {} box.response = new Response('x');";
    const app = await application({
      'viewer-box.ts': holder,
      'viewer-store.ts': [
        "'use server';",
        "import { box } from '@/viewer-box';",
        `export async function rememberViewer(): Promise<void> { ${row.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-used={String(box.response.bodyUsed)}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      'viewer-box.ts',
      'viewer-store.ts',
      'app/api/remember/route.ts',
      'app/boards/layout.tsx',
    ].map((file) => path.join(app.src, file));
    using api = openTypeScript(app.root);
    using program = api.createProgram(files, {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.asynciterable.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const nativeSource = `${holder.replaceAll('export ', '')} const before = box.response.bodyUsed; async function run() { ${row.called}; } await run(); console.log(JSON.stringify({ before, after: box.response.bodyUsed }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as {
      readonly before: boolean;
      readonly after: boolean;
    };

    expect(witnessed).toStrictEqual({ before: false, after: row.nativeChanged });

    const compiled = compile(app);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      refusals: compiled.refusals,
      board,
      expectedNativeChanged: row.nativeChanged,
      expectedShared: row.shared,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(row.shared);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(!row.shared);
  });
});
