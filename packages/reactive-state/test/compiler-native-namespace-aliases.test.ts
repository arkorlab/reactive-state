import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * What the store declares and `rememberViewer` runs, whether the board stays shared, and whether
 * the native run writes the box.
 */
interface Case {
  readonly name: string;
  /** What the store declares ahead of `rememberViewer`. */
  readonly setup?: string;
  readonly called: string;
  readonly shared: boolean;
  readonly nativeChanged: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'a namespace alias retains a native target',
    called: 'const native = Object; native.assign(box, { viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a namespace literal selection retains a target',
    called: "const native = Object; native['assign'](box, { viewer: id })",
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a global namespace member alias retains a target',
    called: 'const native = globalThis.Object; native.assign(box, { viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a nested namespace alias retains its full path',
    called:
      'const globals = globalThis; const native = globals.Object; native.assign(box, { viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a namespace alias chain retains the target',
    called: 'const first = Object; const native = first; native.assign(box, { viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a selected native namespace retains its member',
    called: 'const { Object: native } = globalThis; native.assign(box, { viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a namespace method forwards a native call',
    called: 'const native = Object; native.assign.call(null, box, { viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a namespace method forwards a native apply',
    called: 'const native = Object; native.assign.apply(null, [box, { viewer: id }])',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a namespace method forwards Reflect apply',
    called: 'const native = Object; Reflect.apply(native.assign, null, [box, { viewer: id }])',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'an invoked namespace method bind retains a target',
    called:
      'const native = Object; const change = native.assign.bind(null, box); change({ viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a prototype namespace retains its output slot',
    called:
      'const native = TextEncoder.prototype; native.encodeInto.call(new TextEncoder(), id, box.bytes)',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a whole namespace method alias retains its output',
    called:
      'const native = TextEncoder.prototype; const encode = native.encodeInto; encode.call(new TextEncoder(), id, box.bytes)',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a prototype receiver mutation stays private',
    called: 'const native = Uint8Array.prototype; native.fill.call(box.bytes, 7)',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a replaced namespace writer retains its target',
    called:
      'let native: { assign(target: typeof box, source: unknown): unknown } = Object; native = { assign(target) { target.viewer = id; return target; } }; native.assign(box, { viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'a replaced namespace handed on stays written',
    setup:
      "function arm(given: { assign(target: typeof box, source: unknown): unknown }) { given.assign = (target) => { target.viewer = 'armed'; return target; }; }",
    called:
      'let native: { assign(target: typeof box, source: unknown): unknown } = Object; native = { assign(target) { return target; } }; arm(native); native.assign(box, { viewer: id })',
    shared: false,
    nativeChanged: true,
  },
  {
    name: 'an existing instance encoder alias retains output',
    called:
      'const encoder = new TextEncoder(); const encode = encoder.encodeInto; encode.call(encoder, id, box.bytes)',
    shared: false,
    nativeChanged: true,
  },
];

describe('native namespace aliases retain write paths', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'viewer-box.ts': "export function box() {} box.viewer = ''; box.bytes = new Uint8Array(4);",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        'setup' in row ? row.setup : '',
        `export function rememberViewer(id: string) { ${row.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export function GET() { rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer} data-byte={box.bytes[0]}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const files = ['viewer-box.ts', 'viewer-store.ts', 'app/api/remember/route.ts'].map((file) =>
      path.join(app.src, file),
    );
    const layout = path.join(app.src, 'app/boards/layout.tsx');
    using checker = openTypeScript(app.root);
    using program = checker.createProgram([...files, layout], {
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
    const diagnostics = files.flatMap((file) => {
      const syntactic = program.getSyntacticDiagnostics(file);
      return [...syntactic, ...program.getSemanticDiagnostics(file)];
    });

    diagnostics.push(...program.getSyntacticDiagnostics(layout));

    expect(diagnostics.map(({ code, text }) => ({ code, text }))).toStrictEqual([]);

    const nativeSource = `function box() {} box.viewer = ''; box.bytes = new globalThis.Uint8Array(4);${'setup' in row ? row.setup : ''}function run(id: string) { ${row.called}; } run('private'); console.log(box.viewer.length > 0 || box.bytes[0] !== 0);`;
    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        `const code = stripTypeScriptTypes(${JSON.stringify(nativeSource)}, { mode: 'strip' });`,
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);
    expect(native.stdout.trim()).toBe(row.nativeChanged ? 'true' : 'false');

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: row.shared });
    expect(
      /writes between calls|a member of which code may change/u.test(board?.private ?? ''),
    ).toBe(!row.shared);
  });
});
