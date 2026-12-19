import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * What `rememberViewer` runs, whether its native run detaches the buffer, and whether the board
 * stays shared.
 */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly nativeChanged: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'literal-prototype',
    called:
      'type Options = StructuredSerializeOptions & { __proto__?: unknown }; const options: Options = { __proto__: { transfer: [box.buffer] } }; structuredClone({}, options);',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'quoted-prototype',
    called:
      "type Options = StructuredSerializeOptions & { __proto__?: unknown }; const options: Options = { '__proto__': { transfer: [box.buffer] } }; structuredClone({}, options);",
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'aliased-prototype',
    called:
      'type Options = StructuredSerializeOptions & { __proto__?: unknown }; const prototype = { transfer: [box.buffer] }; const options: Options = { __proto__: prototype }; structuredClone({}, options);',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'getter-prototype',
    called:
      'type Options = StructuredSerializeOptions & { __proto__?: unknown }; const options: Options = { __proto__: { get transfer() { return [box.buffer]; } } }; structuredClone({}, options);',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'imported-prototype',
    called:
      'type Options = StructuredSerializeOptions & { __proto__?: unknown }; const options: Options = { __proto__: inherited }; structuredClone({}, options);',
    nativeChanged: true,
    shared: false,
  },
  {
    name: 'nested-prototype',
    called:
      'type Options = StructuredSerializeOptions & { __proto__?: unknown }; const options: Options = { __proto__: { __proto__: { transfer: [box.buffer] } } }; structuredClone({}, options);',
    nativeChanged: true,
    shared: false,
  },
];

/** Inherited clone options select a transfer member before the platform detaches its retained buffer. */
describe('native clone literal prototypes retain transfer origins', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['INHERITED_TRANSFER_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.buffer = new ArrayBuffer(8);',
      'clone-prototype.ts':
        "import { box } from '@/viewer-box'; export const prototype = { transfer: [box.buffer] };",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        "import { prototype as inherited } from '@/clone-prototype';",
        `export function rememberViewer(id: string) { ${row.called} }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        `export function GET() { rememberViewer('private'); return new Response(); }`,
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-size={box.buffer.byteLength}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = [
      'viewer-box.ts',
      'clone-prototype.ts',
      'viewer-store.ts',
      'app/api/remember/route.ts',
    ].map((file) => path.join(app.src, file));
    const layout = path.join(app.src, 'app/boards/layout.tsx');
    using checker = openTypeScript(app.root);
    using program = checker.createProgram([...files, layout], {
      jsx: JsxEmit.ReactJSX,
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      noEmit: true,
      noPropertyAccessFromIndexSignature: true,
      noUncheckedIndexedAccess: true,
      paths: { '@/*': [path.join(app.src, '*')] },
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const diagnostics = [...files, layout].flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const nativeSource = `function box() {} box.buffer = new ArrayBuffer(8); const inherited = { transfer: [box.buffer] }; function rememberViewer(id: string) { ${row.called} } const before = box.buffer.byteLength; rememberViewer('private'); console.log(JSON.stringify({ before, after: box.buffer.byteLength }));`;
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
      readonly before: number;
      readonly after: number;
    };

    expect(witnessed).toStrictEqual({ before: 8, after: row.nativeChanged ? 0 : 8 });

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
      expectedShared: row.shared,
      expectedNativeChanged: row.nativeChanged,
    });

    expect(board?.shared).toBe(row.shared);
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(!row.shared);
  });
});
