import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { JsxEmit, ModuleKind, ModuleResolutionKind } from 'typescript/sync';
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
    name: 'Object keys does not invoke an own getter',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; Object.keys(triggers); local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'a lexical Object values shadow does not invoke its ignored getter',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const NativeObject = globalThis.Object; const triggers = { get install() { NativeObject.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; const Object = { values(_value: unknown) { return []; } }; Object.values(triggers); local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'an uninvoked bound native enumeration leaves its getter deferred',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; const enumerate = Object.values.bind(Object, triggers); void enumerate; local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'an enumerated getter installing on a fresh array keeps the imported box quiet',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const fresh = [{ viewer: '' }] as Local; const triggers = { get install() { Object.defineProperty(fresh, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; Object.entries(triggers); fresh.viewer = id; void local;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'native values omits an own symbol getter',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get [Symbol.iterator]() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; Object.values(triggers); local.viewer = id;",
    nativeChanged: false,
    shared: true,
  },
  {
    name: 'an enumeration after the array write installs too late',
    called:
      "type Local = [{ viewer: string }] & { viewer?: string }; const local = [box] as Local; const triggers = { get install() { Object.defineProperty(local, 'viewer', { set(this: Local, value: string) { this[0].viewer = value; } }); return 0; }, quiet: 0 }; local.viewer = id; Object.entries(triggers);",
    nativeChanged: false,
    shared: true,
  },
];

/** Installing a descriptor is separate from the later operation that invokes its setter. */
describe('native object enumerations retain array getter installations', () => {
  const { apps, compile } = compilerApplications();
  const observations: unknown[] = [];

  afterAll(() => {
    const file = process.env['ARRAY_ENUMERATION_GETTER_OBSERVATIONS'];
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
