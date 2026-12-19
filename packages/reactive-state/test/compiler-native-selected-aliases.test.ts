import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'a destructured native assign retains its selected method',
    called: 'const { assign } = Object; assign(box, { viewer: id })',
    shared: false,
  },
  {
    name: 'a renamed native selection retains the method key',
    called: 'const { assign: change } = Object; change(box, { viewer: id })',
    shared: false,
  },
  {
    name: 'a native selection with an unused default retains the method',
    called: 'const { assign = () => box } = Object; assign(box, { viewer: id })',
    shared: false,
  },
  {
    name: 'a selected namespace alias retains its native method',
    called: 'const native = Object; const { assign } = native; assign(box, { viewer: id })',
    shared: false,
  },
  {
    name: 'a nested global namespace selection retains its path',
    called: 'const { Object: { assign } } = globalThis; assign(box, { viewer: id })',
    shared: false,
  },
  {
    name: 'a whole alias of a selected method retains its path',
    called: 'const { assign } = Object; const change = assign; change(box, { viewer: id })',
    shared: false,
  },
  {
    name: 'a computed literal selected method retains its key',
    called: "const { ['assign']: change } = Object; change(box, { viewer: id })",
    shared: false,
  },
  {
    name: 'a selected native mutator forwards call',
    called: 'const { assign } = Object; assign.call(null, box, { viewer: id })',
    shared: false,
  },
  {
    name: 'a selected native mutator forwards apply',
    called: 'const { assign } = Object; assign.apply(null, [box, { viewer: id }])',
    shared: false,
  },
  {
    name: 'a selected native mutator forwards Reflect apply',
    called: 'const { assign } = Object; Reflect.apply(assign, null, [box, { viewer: id }])',
    shared: false,
  },
  {
    name: 'an invoked selected native bind retains its target',
    called:
      'const { assign } = Object; const change = assign.bind(null, box); change({ viewer: id })',
    shared: false,
  },
  {
    name: 'a selected native output method retains its destination',
    called:
      'const { encodeInto } = TextEncoder.prototype; encodeInto.call(new TextEncoder(), id, box.bytes)',
    shared: false,
  },
] as const;

describe('selected native aliases retain write targets', () => {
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
