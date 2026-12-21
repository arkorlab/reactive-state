import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * What `rememberViewer` runs, whether its native run writes the box, and whether the board stays
 * shared.
 */
interface Case {
  readonly name: string;
  readonly called: string;
  readonly nativeChanged: boolean;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'a bound setter alias installation alone does not invoke its new member',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const install = Object.defineProperty.bind(undefined, local, 'viewer'); install({ set(this: Local, value: string) { this[0].viewer = value; } });",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a fully captured bound setter installation alone remains quiet',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const install = Object.defineProperty.bind(undefined, local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); install();",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a bound plural setter installation alone changes only the array shell',
    called:
      'type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; Object.defineProperties.bind(undefined, local, { viewer: { set(this: Local, value: string) { this[0].viewer = value; } } })();',
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a bound Reflect setter installation alone remains quiet',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; Reflect.defineProperty.bind(undefined, local, 'viewer')({ set(this: Local, value: string) { this[0].viewer = value; } });",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a bound data installation alone leaves its retained value untouched',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; Object.defineProperty.bind(undefined, local, 'retained')({ value: box });",
    nativeChanged: false,
    shared: true,
  },
];

/** Installing a descriptor is separate from the later operation that invokes its setter. */
describe('native member installation is separate from later dispatch', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['DEFINITION_INSTALL_PHASE_OBSERVATIONS'];
    if (file !== undefined) writeFileSync(file, JSON.stringify(observations, null, 2));
  });

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'viewer-box.ts': "export function box() {} box.viewer = '';",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        `export function rememberViewer(id: string) { ${row.called} }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export function GET() { rememberViewer('private'); return new Response(); }",
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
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

    const nativeSource = `function box() {} box.viewer = ''; function rememberViewer(id: string) { ${row.called} } const before = box.viewer; rememberViewer('private'); console.log(JSON.stringify({ before, after: box.viewer }));`;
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
      readonly before: string;
      readonly after: string;
    };

    expect(witnessed).toStrictEqual({ before: '', after: row.nativeChanged ? 'private' : '' });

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
    expect(board?.private?.includes('writes between calls') ?? false).toBe(!row.shared);
  });
});
