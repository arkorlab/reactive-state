import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const LIST = 'const transfer: ArrayBuffer[] = [];';
const CASES = [
  {
    name: 'a numeric transfer entry retains its buffer',
    call: `${LIST} transfer[0] = box.buffer; structuredClone('x', { transfer });`,
    shared: false,
  },
  {
    name: 'a canonical string index retains its entry',
    call: `${LIST} transfer['0'] = box.buffer; structuredClone('x', { transfer });`,
    shared: false,
  },
  {
    name: 'a whole list alias retains indexed writes',
    call: `${LIST} const alias = transfer; alias[0] = box.buffer; structuredClone('x', { transfer });`,
    shared: false,
  },
  {
    name: 'a pattern RHS retains its selected buffer',
    call: `${LIST} ({ selected: transfer[0] } = { selected: box.buffer }); structuredClone('x', { transfer });`,
    shared: false,
  },
  {
    name: 'borrowed clone retains an indexed buffer',
    call: `${LIST} transfer[0] = box.buffer; structuredClone.call(null, 'x', { transfer });`,
    shared: false,
  },
  {
    name: 'Reflect clone retains an indexed buffer',
    call: `${LIST} transfer[0] = box.buffer; Reflect.apply(structuredClone, null, ['x', { transfer }]);`,
    shared: false,
  },
  {
    name: 'a native port list retains indexed writes',
    call: `${LIST} transfer[0] = box.buffer; const channel = new MessageChannel(); channel.port1.postMessage('x', transfer); channel.port1.close(); channel.port2.close();`,
    shared: false,
  },
  {
    name: 'native port options retain indexed writes',
    call: `${LIST} transfer[0] = box.buffer; const channel = new MessageChannel(); channel.port1.postMessage('x', { transfer }); channel.port1.close(); channel.port2.close();`,
    shared: false,
  },
  {
    name: 'an unresolved index retains a possible entry',
    call: `${LIST} const index: number = 0; transfer[index] = box.buffer; structuredClone('x', { transfer });`,
    shared: false,
  },
  {
    // Native code stays quiet; numeric bracket keys retain the existing unknown-member boundary.
    name: 'an unknown numeric boundary key stays conservative',
    call: `${LIST} transfer[4_294_967_295] = box.buffer; structuredClone('x', { transfer });`,
    nativeDetached: false,
    shared: false,
  },
  {
    // A source-local synchronous result retains the buffer the native call detaches.
    name: 'a source-local returned list retains its selected buffer',
    call: "const make = () => [box.buffer]; const transfer = make(); structuredClone('x', { transfer });",
    nativeDetached: true,
    shared: false,
  },
  {
    // Native code stays quiet; possible indexed candidates are unioned without mutation history.
    name: 'an earlier indexed candidate stays conservative after replacement',
    call: "let transfer: ArrayBuffer[] = []; transfer[0] = box.buffer; transfer = []; structuredClone('x', { transfer });",
    nativeDetached: false,
    shared: false,
  },
] as const;

/** Source-visible native transfer-list entry writes retain their selected buffer origins. */
describe('indexed native transfer-list writes', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.buffer = new ArrayBuffer(8);',
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        `export function rememberViewer() { ${row.call} }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-size={box.buffer.byteLength}>{children}</section>; }",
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
        `const call = ${JSON.stringify(row.call)};`,
        "const code = stripTypeScriptTypes('const box = { buffer: new ArrayBuffer(8) }; ' + call + ' console.log(box.buffer.byteLength);', { mode: 'strip' });",
        "await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));",
      ].join('\n'),
      app.root,
    );

    const nativeDetached = 'nativeDetached' in row ? row.nativeDetached : !row.shared;

    expect(native.status).toBe(0);
    expect(native.stdout.trim()).toBe(nativeDetached ? '0' : '8');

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
