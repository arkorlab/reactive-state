import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  { name: 'native crypto output', call: 'crypto.getRandomValues(box.bytes)', shared: false },
  {
    name: 'global native crypto output',
    call: "globalThis.crypto['getRandomValues'](box.bytes)",
    shared: false,
  },
  {
    name: 'borrowed native crypto output',
    call: 'crypto.getRandomValues.call(crypto, box.bytes)',
    shared: false,
  },
  {
    name: 'reflected native crypto output',
    call: 'Reflect.apply(crypto.getRandomValues, crypto, [box.bytes])',
    shared: false,
  },
  {
    name: 'invoked bound native crypto output',
    call: 'crypto.getRandomValues.bind(crypto, box.bytes)()',
    shared: false,
  },
  {
    name: 'native inline encoder destination',
    call: "new TextEncoder().encodeInto('private', box.bytes)",
    shared: false,
  },
  {
    name: 'native encoder alias destination',
    call: "const encoder = new TextEncoder(); const alias = encoder; alias.encodeInto('private', box.bytes)",
    shared: false,
  },
  {
    name: 'native bracket encoder destination',
    call: "const encoder = new TextEncoder(); encoder['encodeInto']('private', box.bytes)",
    shared: false,
  },
  {
    name: 'borrowed native encoder destination',
    call: "const encoder = new TextEncoder(); encoder.encodeInto.call(encoder, 'private', box.bytes)",
    shared: false,
  },
  {
    name: 'applied native encoder destination',
    call: "const encoder = new TextEncoder(); encoder.encodeInto.apply(encoder, ['private', box.bytes])",
    shared: false,
  },
  {
    name: 'reflected native prototype destination',
    call: "const encoder = new TextEncoder(); Reflect.apply(TextEncoder.prototype.encodeInto, encoder, ['private', box.bytes])",
    shared: false,
  },
  {
    name: 'invoked bound native encoder destination',
    call: "const encoder = new TextEncoder(); encoder.encodeInto.bind(encoder, 'private', box.bytes)()",
    shared: false,
  },
  {
    name: 'fixed encoder argument spread',
    call: "new TextEncoder().encodeInto(...(['private', box.bytes] as const))",
    shared: false,
  },
  {
    name: 'native crypto function alias',
    call: 'const fill = crypto.getRandomValues; fill.call(crypto, box.bytes)',
    shared: false,
  },
  {
    name: 'named bound native crypto output',
    call: 'const fill = crypto.getRandomValues.bind(crypto); fill(box.bytes)',
    shared: false,
  },
  {
    name: 'native encoder function alias',
    call: "const encoder = new TextEncoder(); const write = TextEncoder.prototype.encodeInto; write.call(encoder, 'private', box.bytes)",
    shared: false,
  },
  {
    name: 'named bound native encoder destination',
    call: "const encoder = new TextEncoder(); const write = encoder.encodeInto.bind(encoder); write('private', box.bytes)",
    shared: false,
  },
  {
    name: 'comment-separated native function alias',
    call: 'const/* native alias */fill = crypto.getRandomValues; fill.call(crypto, box.bytes)',
    shared: false,
  },
  {
    name: 'imported native apply destination tuple',
    call: 'const encoder = new TextEncoder(); Reflect.apply(TextEncoder.prototype.encodeInto, encoder, args)',
    importedArguments: true,
    shared: false,
  },
] as const;

describe('known native output arguments retain imported destinations', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.bytes = new Uint8Array(8);',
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
    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({
      shared: item.shared,
      ...('private' in item && { private: item.private }),
    });
    expect(board?.private !== undefined).toBe(!item.shared);
  });
});
