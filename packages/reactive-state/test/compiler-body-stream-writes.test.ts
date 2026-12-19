import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What reading or locking a body's stream changes: `bodyUsed`, and whether it is locked. */
const STATE = 'JSON.stringify([box.response.bodyUsed, box.response.body?.locked])';

const CASES = [
  {
    name: 'cancelling a held body writes its holder',
    called: 'await box.response.body!.cancel()',
    changed: true,
  },
  {
    name: 'a reader of a held body reads it',
    called: 'await box.response.body!.getReader().read()',
    changed: true,
  },
  {
    name: 'a reader alone locks a held body',
    called: 'box.response.body!.getReader()',
    changed: true,
  },
  {
    name: 'teeing a held body locks it',
    called: 'box.response.body!.tee()',
    changed: true,
  },
  {
    name: 'piping a held body reads it',
    called: 'await box.response.body!.pipeTo(new WritableStream())',
    changed: true,
  },
  {
    name: 'piping a held body through a transform reads it',
    called: 'box.response.body!.pipeThrough(new TransformStream())',
    changed: true,
  },
  {
    name: 'iterating a held body reads it',
    called: 'for await (const chunk of box.response.body!) { void chunk; break; }',
    changed: true,
  },
  {
    name: 'a response made of a held body takes it',
    called: 'await new Response(box.response.body).text()',
    changed: true,
  },
  {
    name: 'a request made of a held body takes it',
    called:
      "await new Request('https://example.test/', { method: 'POST', body: box.response.body, duplex: 'half' } as RequestInit).text()",
    changed: true,
  },
  {
    name: 'a held body through a constant is cancelled',
    called: 'const body = box.response.body!; await body.cancel()',
    changed: true,
  },
  {
    name: 'a held body taken apart is cancelled',
    called: 'const { body } = box.response; await body!.cancel()',
    changed: true,
  },
  {
    name: 'a held body cancelled by a key the compile cannot read',
    called: "const key = ['can', 'cel'].join('') as 'cancel'; await box.response.body![key]()",
    changed: true,
  },
] as const;

describe('a stream read of a held body writes its holder', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const holder = "export function box() {} box.response = new Response('x');";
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
    const files = ['viewer-box.ts', 'viewer-store.ts', 'app/api/remember/route.ts'].map((file) =>
      path.join(app.src, file),
    );
    const layout = path.join(app.src, 'app/boards/layout.tsx');
    using api = openTypeScript(app.root);
    using program = api.createProgram([...files, layout], {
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
    diagnostics.push(...program.getSyntacticDiagnostics(layout));

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const nativeSource = `function box() {} box.response = new Response('x'); const before = ${STATE}; async function run() { ${row.called}; } await run(); console.log(JSON.stringify({ changed: ${STATE} !== before }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);
    expect(JSON.parse(native.stdout.trim())).toStrictEqual({ changed: row.changed });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board?.shared).toBe(!row.changed);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(row.changed);
  });
});
