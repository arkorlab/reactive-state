import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** Fetch's Request copy takes its input stream before the returned promise settles. */
const STATE = 'JSON.stringify([box.request.bodyUsed, box.request.body?.locked])';

/** What the store runs on the held Request, and whether its native run takes the body. */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly changed: boolean;
  /** The holder module, where it is not one of a POST Request with a body. */
  readonly holder?: string;
}

const CASES: readonly Case[] = [
  {
    name: 'native fetch immediately takes a held POST body',
    called: 'await fetch(box.request)',
    changed: true,
  },
  {
    name: 'a whole input alias retains its fetched body',
    called: 'const input = box.request; await fetch(input)',
    changed: true,
  },
  {
    name: 'a destructured input retains its fetched body',
    called: 'const { request } = box; await fetch(request)',
    changed: true,
  },
  {
    name: 'a native fetch alias takes the input body',
    called: 'const send = fetch; await send(box.request)',
    changed: true,
  },
  {
    name: 'global native fetch takes the input body',
    called: 'await globalThis.fetch(box.request)',
    changed: true,
  },
  {
    name: 'a fixed fetch tuple retains its input body',
    called: 'await fetch(...([box.request] as const))',
    changed: true,
  },
  {
    name: 'undefined fetch body retains the input stream',
    called: 'await fetch(box.request, { body: undefined })',
    changed: true,
  },
  {
    name: 'null fetch body retains the input stream',
    called: 'await fetch(box.request, { body: null })',
    changed: true,
  },
  {
    name: 'a native call wrapper takes the fetched input body',
    called: 'await fetch.call(undefined, box.request)',
    changed: true,
  },
  {
    name: 'a native apply wrapper takes the fetched input body',
    called: 'await fetch.apply(undefined, [box.request])',
    changed: true,
  },
  {
    name: 'an invoked native bound fetch takes the input body',
    called: 'const send = fetch.bind(undefined, box.request); await send()',
    changed: true,
  },
  {
    name: 'an uncertain native call spread retains its Request input',
    called:
      'const args: [Request] = [box.request]; args[0] = box.request; await fetch.call(undefined, ...args)',
    changed: true,
  },
];

describe('native fetch retains its input Request body writes', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['FETCH_INPUT_BODY_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const holder =
      'holder' in row
        ? row.holder
        : "export function box() {} box.request = new Request('data:text/plain,ok', { method: 'POST', body: 'x' });";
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
        '  return <section data-used={String(box.request.bodyUsed)}>{children}</section>;',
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

    const nativeHolder = holder.replace('export ', '');
    const nativeSource = `${nativeHolder} const before = ${STATE}; async function run() { ${row.called}; } const pending = run(); const changed = ${STATE} !== before; await pending; console.log(JSON.stringify({ changed }));`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);

    const witnessed = JSON.parse(native.stdout.trim()) as { readonly changed: boolean };

    expect(witnessed).toStrictEqual({ changed: row.changed });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    observations.push({
      name: row.name,
      diagnostics: diagnostics.length,
      native: witnessed,
      shared: board?.shared,
      private: board?.private,
      expectedShared: !row.changed,
    });

    expect(board?.shared).toBe(!row.changed);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(row.changed);
  });
});
