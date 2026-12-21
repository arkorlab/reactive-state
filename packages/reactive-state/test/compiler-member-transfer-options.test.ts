import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const OPTIONS = 'const options: { transfer: Transferable[] } = { transfer: [] };';
/** What `rememberViewer` runs, and whether the board stays shared. */
interface Case {
  readonly name: string;
  readonly call: string;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'clone retains a replaced transfer member',
    call: `${OPTIONS} options.transfer = [box.buffer]; structuredClone('x', options);`,
    shared: false,
  },
  {
    name: 'clone retains a bracket transfer replacement',
    call: `${OPTIONS} options['transfer'] = [box.buffer]; structuredClone('x', options);`,
    shared: false,
  },
  {
    name: 'a whole options alias retains the replacement',
    call: `${OPTIONS} const alias = options; alias.transfer = [box.buffer]; structuredClone('x', options);`,
    shared: false,
  },
  {
    name: 'a selected pattern RHS supplies the transfer list',
    call: `${OPTIONS} ({ selected: options.transfer } = { selected: [box.buffer] }); structuredClone('x', options);`,
    shared: false,
  },
  {
    name: 'borrowed clone retains the replaced transfer list',
    call: `${OPTIONS} options.transfer = [box.buffer]; structuredClone.call(null, 'x', options);`,
    shared: false,
  },
  {
    name: 'Reflect apply retains the replaced transfer list',
    call: `${OPTIONS} options.transfer = [box.buffer]; Reflect.apply(structuredClone, null, ['x', options]);`,
    shared: false,
  },
  {
    name: 'native port retains the replaced transfer list',
    call: `${OPTIONS} options.transfer = [box.buffer]; const channel = new MessageChannel(); channel.port1.postMessage('x', options); channel.port1.close(); channel.port2.close();`,
    shared: false,
  },
  {
    name: 'a computed possible transfer key retains the list',
    call: `${OPTIONS} const key: 'transfer' = 'transfer'; options[key] = [box.buffer]; structuredClone('x', options);`,
    shared: false,
  },
];

/** Native transfer options retain written selected member replacements without ordinary argument flow. */
describe('member-assigned native transfer options', () => {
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

    expect(native.status).toBe(0);
    expect(native.stdout.trim()).toBe(row.shared ? '8' : '0');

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
