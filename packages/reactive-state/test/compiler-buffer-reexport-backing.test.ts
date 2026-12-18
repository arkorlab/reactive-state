import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What the holder module declares, what the store calls through its alias, and what it writes. */
interface Case {
  readonly name: string;
  readonly holder: string;
  readonly call: string;
  readonly shared: boolean;
  readonly changed: boolean;
  /** Whether the bridge re-exports a module that re-exports the bridge. */
  readonly cycle?: true;
}

const CASES: readonly Case[] = [
  {
    name: 'function-raw-alias',
    holder: 'function box() {} box.bytes=new Uint8Array(8);box.raw=box.bytes.buffer;',
    call: 'new Uint8Array(aliasBox.raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'const-raw-alias',
    holder: 'const box={bytes:new Uint8Array(8),raw:new ArrayBuffer(0)};box.raw=box.bytes.buffer;',
    call: 'new Uint8Array(aliasBox.raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'cyclic-barrel-alias',
    holder: 'function box() {} box.bytes=new Uint8Array(8);box.raw=box.bytes.buffer;',
    call: 'new Uint8Array(aliasBox.raw).fill(77)',
    shared: false,
    changed: true,
    cycle: true,
  },
];

describe('raw reexport writes reach original typed-array readers', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': `export ${item.holder}`,
      'viewer-bridge.ts': `export {box as aliasBox} from '@/viewer-box';${
        'cycle' in item ? " export {cycle} from '@/viewer-cycle';" : ''
      }`,
      'viewer-cycle.ts': "export {aliasBox as cycle} from '@/viewer-bridge';",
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
      `import {stripTypeScriptTypes} from "node:module"; ${item.holder} const aliasBox=box; {eval(stripTypeScriptTypes(${JSON.stringify(item.call)}, {mode:"strip"}));} console.log(box.bytes[0]);`,
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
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
