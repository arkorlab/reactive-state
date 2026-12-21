import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What the store runs on the raw buffer, whether the board stays shared, and whether it writes. */
interface Case {
  readonly name: string;
  readonly call: string;
  readonly shared: boolean;
  readonly changed: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'raw-typed-array-alias',
    call: 'const raw=box.raw;new Uint8Array(raw).fill(77)',
    shared: false,
    changed: true,
  },
  {
    name: 'raw-typed-array-direct',
    call: 'new Uint8Array(box.raw).fill(77)',
    shared: false,
    changed: true,
  },

  {
    name: 'raw-dataview-alias',
    call: 'const raw=box.raw;new DataView(raw).setUint8(0,77)',
    shared: false,
    changed: true,
  },
  {
    name: 'raw-dataview-direct',
    call: 'new DataView(box.raw).setUint8(0,77)',
    shared: false,
    changed: true,
  },
];

describe('native DataView writes retain raw imported buffer storage', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts':
        'export function box() {} box.bytes = new Uint8Array(8);box.raw=box.bytes.buffer;',
      ...('importedArguments' in item && {
        'viewer-arguments.ts':
          "import { box } from '@/viewer-box'; export const args: [string, Uint8Array] = ['private', box.bytes];",
      }),
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        ...('importedArguments' in item ? ["import { args } from '@/viewer-arguments';"] : []),
        'startup' in item
          ? `${item.call}; export function rememberViewer() {}`
          : `export function rememberViewer() { ${item.call}; }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-byte={box.bytes[0]}>{children}</section>; }",
    });
    apps.push(app);
    const native = node(
      `import {stripTypeScriptTypes} from "node:module"; const box={bytes:new Uint8Array(8)};box.raw=box.bytes.buffer; { eval(stripTypeScriptTypes(${JSON.stringify(item.call)}, {mode:"strip"})); } console.log(box.bytes[0]);`,
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const changedValue = 'value' in item ? item.value : 77;

    expect(Number(native.stdout.trim())).toBe(item.changed ? changedValue : 0);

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
