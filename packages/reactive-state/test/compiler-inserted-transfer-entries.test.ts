import path from 'node:path';

import { ModuleKind, ModuleResolutionKind } from 'typescript/sync';
import { describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const LIST = 'const transfer: ArrayBuffer[] = [];';
const CLONE = "structuredClone('x', { transfer });";
const CASES = [
  {
    name: 'a pushed entry is transferred',
    call: `${LIST} transfer.push(box.buffer); ${CLONE}`,
    shared: false,
  },
  {
    name: 'an unshifted entry is transferred',
    call: `${LIST} transfer.unshift(box.buffer); ${CLONE}`,
    shared: false,
  },
  {
    name: 'a spliced entry is transferred',
    call: `${LIST} transfer.splice(0, 0, box.buffer); ${CLONE}`,
    shared: false,
  },
  {
    name: 'a filled entry is transferred',
    call: `const transfer: ArrayBuffer[] = [new ArrayBuffer(1)]; transfer.fill(box.buffer); ${CLONE}`,
    shared: false,
  },
  {
    name: 'a spread pushed entry is transferred',
    call: `${LIST} transfer.push(...[box.buffer]); ${CLONE}`,
    shared: false,
  },
  {
    name: 'a borrowed push enters the list',
    call: `${LIST} Array.prototype.push.call(transfer, box.buffer); ${CLONE}`,
    shared: false,
  },
  {
    name: 'a Reflect apply push enters the list',
    call: `${LIST} Reflect.apply(Array.prototype.push, transfer, [box.buffer]); ${CLONE}`,
    shared: false,
  },
  {
    name: 'an assigned array source enters the list',
    call: `${LIST} Object.assign(transfer, [box.buffer]); ${CLONE}`,
    shared: false,
  },
  {
    name: 'a push through a whole list alias is transferred',
    call: `${LIST} const alias = transfer; alias.push(box.buffer); ${CLONE}`,
    shared: false,
  },
  {
    name: 'a native port list retains a pushed entry',
    call: `${LIST} transfer.push(box.buffer); const channel = new MessageChannel(); channel.port1.postMessage('x', transfer); channel.port1.close(); channel.port2.close();`,
    shared: false,
  },
  {
    // Native code stays quiet; which methods put what they are given in is left open.
    name: 'a searched value stays a conservative entry',
    call: `${LIST} void transfer.indexOf(box.buffer); ${CLONE}`,
    nativeDetached: false,
    shared: false,
  },
  {
    // Native code stays quiet; entries are unioned without mutation history, as indexed ones are.
    name: 'an entry pushed after the clone stays conservative',
    call: `${LIST} ${CLONE} transfer.push(box.buffer);`,
    nativeDetached: false,
    shared: false,
  },
] as const;

/** Entries a call puts into a native transfer list retain their buffer origins. */
describe('native transfer-list entries put in by calls', () => {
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
