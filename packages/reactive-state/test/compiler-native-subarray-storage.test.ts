import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'fake-subarray',
    call: 'box.bytes.subarray(0).fill(77)',
    shared: true,
    changed: false,
    fake: true,
  },
  {
    name: 'replaced-subarray',
    call: 'box.bytes.subarray(0).fill(77)',
    shared: false,
    changed: false,
    replaced: true,
  },
  {
    name: 'subarray-reexport',
    call: 'aliasBox.bytes.subarray(0).fill(77)',
    shared: false,
    changed: true,
  },
  { name: 'subarray-fill', call: 'box.bytes.subarray(0).fill(77)', shared: false, changed: true },
  {
    name: 'subarray-index',
    call: 'const view=box.bytes.subarray(0);view[0]=77',
    shared: false,
    changed: true,
  },
  {
    name: 'subarray-borrowed',
    call: 'Uint8Array.prototype.subarray.call(box.bytes,0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'subarray-nested',
    call: 'box.bytes.subarray(0).subarray(0).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'subarray-assigned',
    call: 'let view={subarray(){return new Uint8Array(8)}};view=box.bytes;view.subarray().fill(77)',
    shared: false,
    changed: true,
  },
] as const;

/** The selected fixture owns either the native view or a source-written fake. */
function boxSourceOf(item: (typeof CASES)[number]): string {
  if ('fake' in item) return 'export const box={bytes:{0:0,subarray(){return new Uint8Array(8)}}};';
  const source = 'export const box={bytes:new Uint8Array(8)};';
  return 'replaced' in item ? `${source}box.bytes.subarray=()=>new Uint8Array(8);` : source;
}

describe('native typed-array subarray writes retain their backing storage', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': boxSourceOf(item),
      'viewer-bridge.ts': "export {box as aliasBox} from '@/viewer-box';",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        "import { aliasBox } from '@/viewer-bridge';",
        `export function rememberViewer() { ${item.call}; }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-byte={box.bytes[0]}>{children}</section>; }",
    });
    apps.push(app);
    const native = node(
      `import {stripTypeScriptTypes} from "node:module"; const box=${'fake' in item ? '{bytes:{0:0,subarray(){return new Uint8Array(8)}}}' : '{bytes:new Uint8Array(8)}'}; ${'replaced' in item ? 'box.bytes.subarray=()=>new Uint8Array(8);' : ''} const aliasBox=box; {eval(stripTypeScriptTypes(${JSON.stringify(item.call)}, {mode:"strip"}));} console.log(box.bytes[0]);`,
      app.root,
    );

    expect({
      error: native.error,
      status: native.status,
      stderr: native.status === 0 ? undefined : native.stderr,
    }).toStrictEqual({
      error: undefined,
      status: 0,
      stderr: undefined,
    });

    expect(Number(native.stdout.trim())).toBe(item.changed ? 77 : 0);

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: item.shared });
    expect(board?.private !== undefined).toBe(!item.shared);
  });
});
