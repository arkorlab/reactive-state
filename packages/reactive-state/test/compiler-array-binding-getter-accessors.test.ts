import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { afterAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * What the operation runs, whether it changes the box as Node runs it, and whether the board stays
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
    name: 'an unselected getter is not executed by an ordinary data binding',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; const { quiet } = triggers; void quiet; local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'an uninvoked helper keeps its binding getter deferred',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; function observe() { const { install } = triggers; void install; } void observe; local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a literal false binding keeps its getter deferred',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; if (false) { const { install } = triggers; void install; } local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a binding getter after the array write installs too late',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; local.viewer = id; const { install } = triggers; void install;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a binding getter returned arrow remains uninvoked',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { return () => { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); }; } }; const { install } = triggers; void install; local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'binding an ordinary method does not invoke its deferred body',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; } }; const { install } = triggers; void install; local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'object rest does not invoke an inherited getter',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const prototype = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; } }; const triggers = { __proto__: prototype, quiet: 0 }; const { ...copied } = triggers; void copied; local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a binding getter installing on an unrelated fresh array stays local',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const fresh = [{ viewer: '' }] as Local; const triggers = { get install() { Object.defineProperty(fresh, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; } }; const { install } = triggers; void install; fresh.viewer = id; void local;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a later selected getter is not installed before an earlier binding default',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, missing: undefined as string | undefined }; const { missing = (local.viewer = id), install } = triggers; void missing; void install;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'initializer work before object binding does not execute its getter early',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, missing: undefined as string | undefined }; const { install } = (local.viewer = id, triggers); void install;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a computed binding key writes before its own getter selection',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, missing: undefined as string | undefined }; const { [(local.viewer = id, 'install')]: install } = triggers; void install;",
    nativeChanged: false,
    shared: true,
  },
];

/** Installing a descriptor is separate from the later operation that invokes its setter. */
describe('object binding getters retain array installations', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['ARRAY_BINDING_GETTER_OBSERVATIONS'];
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
        `export function GET() { rememberViewer('private'); return new Response(); }`,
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
