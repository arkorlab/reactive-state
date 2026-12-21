import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Reflected native body constructions retain the body stream handed to their native target. */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly holder?: string;
  readonly changed: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'reflected Response body handoff',
    called: 'await Reflect.construct(Response, [box.response.body]).text()',
    changed: true,
  },
  {
    name: 'reflected global Response handoff',
    called: 'await Reflect.construct(globalThis.Response, [box.response.body]).text()',
    changed: true,
  },
  {
    name: 'reflected native constructor alias',
    called: 'const Copy = Response; await Reflect.construct(Copy, [box.response.body]).text()',
    changed: true,
  },
  {
    name: 'reflected body value alias',
    called: 'const body = box.response.body; await Reflect.construct(Response, [body]).text()',
    changed: true,
  },
  {
    name: 'reflected destructured body value',
    called: 'const { body } = box.response; await Reflect.construct(Response, [body]).text()',
    changed: true,
  },
  {
    name: 'reflected fixed argument list',
    called:
      'const given = [box.response.body] as const; await Reflect.construct(Response, given).text()',
    changed: true,
  },
  {
    name: 'reflected explicit native newTarget',
    called: 'await Reflect.construct(Response, [box.response.body], Response).text()',
    changed: true,
  },
  {
    name: 'reflected Request stream init',
    called:
      "await Reflect.construct(Request, ['https://example.test/', { method: 'POST', body: box.response.body, duplex: 'half' }]).text()",
    changed: true,
  },
  {
    name: 'reflected existing Request input',
    holder:
      "export function box() {} box.response = new Request('https://example.test/', { method: 'POST', body: 'x' });",
    called: 'void Reflect.construct(Request, [box.response])',
    changed: true,
  },
  {
    name: 'direct Response handoff control',
    called: 'await new Response(box.response.body).text()',
    changed: true,
  },
  {
    name: 'reflected exposed argument list',
    called:
      'const given: unknown[] = [box.response.body]; given[0] = box.response.body; await Reflect.construct(Response, given).text()',
    changed: true,
  },
];

describe('reflected native body stream handoffs', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const record = process.env['REFLECTED_BODY_HANDOFF_OBSERVATIONS'];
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

    expect(witnessed).toStrictEqual({ before: false, after: row.changed });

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
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(board).toBeDefined();
    expect(board?.shared).toBe(!row.changed);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(row.changed);
  });
});
