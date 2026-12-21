import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const SOURCE =
  "export function box() {} box.bytes = new Uint8Array(4); box.view = new DataView(new ArrayBuffer(4)); box.table = new Map([['value', 0]]);";
const CASES = [
  {
    name: 'a native fill alias retains its call receiver',
    called: 'const fill = Uint8Array.prototype.fill; fill.call(box.bytes, 7)',
    shared: false,
  },
  {
    name: 'a native fill alias retains its apply receiver',
    called: 'const fill = Uint8Array.prototype.fill; fill.apply(box.bytes, [7])',
    shared: false,
  },
  {
    name: 'a native fill alias retains its Reflect receiver',
    called: 'const fill = Uint8Array.prototype.fill; Reflect.apply(fill, box.bytes, [7])',
    shared: false,
  },
  {
    name: 'an invoked native alias bind retains its receiver',
    called:
      'const fill = Uint8Array.prototype.fill; const change = fill.bind(box.bytes, 7); change()',
    shared: false,
  },
  {
    name: 'an immediate native alias bind retains its receiver',
    called: 'const fill = Uint8Array.prototype.fill; fill.bind(box.bytes)(7)',
    shared: false,
  },
  {
    name: 'a renamed native selection retains its fill method',
    called: 'const { fill: change } = Uint8Array.prototype; change.call(box.bytes, 7)',
    shared: false,
  },
  {
    name: 'a whole native alias chain retains its receiver',
    called: 'const first = Uint8Array.prototype.fill; const fill = first; fill.call(box.bytes, 7)',
    shared: false,
  },
  {
    name: 'a DataView setter alias retains its receiver',
    called: 'const set = DataView.prototype.setUint8; set.call(box.view, 0, 7)',
    shared: false,
  },
  {
    name: 'a Map mutator alias retains its receiver',
    called: "const set = Map.prototype.set; set.call(box.table, 'value', 7)",
    shared: false,
  },
  {
    name: 'explicit native borrowing bypasses a receiver own method',
    called:
      'box.bytes.fill = function() { return this; }; const fill = Uint8Array.prototype.fill; fill.call(box.bytes, 7)',
    shared: false,
  },
  {
    // Quiet natively; refused here: a call of a borrowed method named as a native mutator is read by that name.
    name: 'a source-owned quiet fill alias remains conservatively private',
    called:
      'const helper = { fill(this: typeof box.bytes, _value: number) {} }; const fill = helper.fill; fill.call(box.bytes, 7)',
    nativeChanged: false,
    shared: false,
  },
  {
    // Quiet natively; refused here: a call of a borrowed method named as a native mutator is read by that name.
    name: 'a lexical native constructor shadow remains conservatively private',
    setup: 'const Uint8Array = { prototype: { fill(this: typeof box.bytes, _value: number) {} } };',
    called: 'const fill = Uint8Array.prototype.fill; fill.call(box.bytes, 7)',
    nativeChanged: false,
    shared: false,
  },
  {
    // Quiet natively; refused here: a call of a borrowed method named as a native mutator is read by that name.
    name: 'a mutable alias replaced by a quiet function remains conservatively private',
    called:
      'let fill: (this: typeof box.bytes, value: number) => void = Uint8Array.prototype.fill; fill = function() {}; fill.call(box.bytes, 7)',
    nativeChanged: false,
    shared: false,
  },
  {
    // This was shared before the fix; native caller property history has no source-body proof.
    name: 'a quiet native caller replacement remains conservatively private',
    setup:
      'const fill: Function = Uint8Array.prototype.fill; fill.call = (_receiver: unknown, _value: unknown) => undefined;',
    called: 'fill.call(box.bytes, 7)',
    nativeChanged: false,
    shared: false,
  },
] as const;

/** Source-proven native method aliases mutate their explicit receivers through invoked wrappers. */
describe('aliased native receiver mutators', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'viewer-box.ts': SOURCE,
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        'setup' in row ? row.setup : '',
        `export function rememberViewer() { ${row.called}; }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-byte={box.bytes[0]} data-view={box.view.getUint8(0)} data-map={box.table.get('value')}>{children}</section>; }",
    });
    apps.push(app);
    const files = ['viewer-box.ts', 'viewer-store.ts', 'app/api/remember/route.ts'].map((file) =>
      path.join(app.src, file),
    );
    using api = openTypeScript(app.root);
    using program = api.createProgram(files, {
      lib: ['lib.es2024.d.ts', 'lib.dom.d.ts'],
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

    const native = node(
      [
        "import { stripTypeScriptTypes } from 'node:module';",
        'const original = \'function box() {} box.bytes = new globalThis.Uint8Array(4); box.view = new globalThis.DataView(new globalThis.ArrayBuffer(4)); box.table = new globalThis.Map([["value", 0]]);\';',
        `const setup = ${JSON.stringify('setup' in row ? row.setup : '')};`,
        `const called = ${JSON.stringify(row.called)};`,
        "const code = stripTypeScriptTypes(original + setup + ' function run() { ' + called + '; } run(); console.log(box.bytes[0] === 7 || box.view.getUint8(0) === 7 || box.table.get(\"value\") === 7);', { mode: 'strip' });",
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    const nativeChanged = 'nativeChanged' in row ? row.nativeChanged : !row.shared;

    expect(native.status).toBe(0);
    expect(native.stdout.trim()).toBe(nativeChanged ? 'true' : 'false');

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: row.shared });
    expect(board?.private !== undefined).toBe(!row.shared);
  });
});
