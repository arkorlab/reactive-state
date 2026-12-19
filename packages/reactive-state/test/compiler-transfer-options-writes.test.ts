import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'a constant transfer computed key selects the list',
    call: "const selected = 'transfer'; structuredClone(null, { [selected]: [box.buffer] })",
    shared: false,
  },
  {
    name: 'a reassigned computed key can select the transfer list',
    call: "let selected = 'other'; selected = 'transfer'; structuredClone(null, { [selected]: [box.buffer] })",
    shared: false,
  },
  {
    name: 'clone keeps a list before an opaque spread',
    call: "structuredClone('x', { transfer: [box.buffer], ...unknownOptions() })",
    shared: false,
  },
  {
    name: 'port keeps a list before an opaque spread',
    call: "port.postMessage('x', { transfer: [box.buffer], ...unknownOptions() })",
    shared: false,
  },
  {
    name: 'clone keeps a list before an unknown key',
    call: "structuredClone('x', { transfer: [box.buffer], [key]: 'safe' })",
    shared: false,
  },
  {
    name: 'port keeps a list before an unknown key',
    call: "port.postMessage('x', { transfer: [box.buffer], [key]: 'safe' })",
    shared: false,
  },
  {
    name: 'nested options spread keeps an earlier list',
    call: "structuredClone('x', { ...{ transfer: [box.buffer] }, ...unknownOptions() })",
    shared: false,
  },
  {
    name: 'clone call forwards its transfer options',
    call: "structuredClone.call(null, 'x', { transfer: [box.buffer] })",
    shared: false,
  },
  {
    name: 'clone apply forwards its transfer options',
    call: "structuredClone.apply(null, ['x', { transfer: [box.buffer] }])",
    shared: false,
  },
  {
    name: 'clone Reflect apply forwards its options',
    call: "Reflect.apply(structuredClone, null, ['x', { transfer: [box.buffer] }])",
    shared: false,
  },
  {
    name: 'clone expands a fixed argument tuple',
    call: "structuredClone(...['x', { transfer: [box.buffer] }] as const)",
    shared: false,
  },
  {
    name: 'clone call expands a fixed argument tuple',
    call: "structuredClone.call(null, ...['x', { transfer: [box.buffer] }] as const)",
    shared: false,
  },
  {
    name: 'invoked bound clone forwards its options',
    call: "const clone = structuredClone.bind(null, 'x'); clone({ transfer: [box.buffer] })",
    shared: false,
  },
  {
    name: 'borrowed clone follows an options alias',
    call: "const options = { transfer: [box.buffer] }; structuredClone.apply(null, ['x', options])",
    shared: false,
  },
  {
    name: 'a known unrelated option keeps the list',
    call: "structuredClone('x', { transfer: [box.buffer], ['other']: true })",
    shared: false,
  },
] as const;

/** Native transfer effects retain uncertain options and forwarded positions without argument taint. */
describe('native transfer options preserve every possible retained buffer', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.buffer = new ArrayBuffer(8);',
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        'const channel = new MessageChannel(); const port = channel.port1;',
        'function unknownOptions() { return {}; }',
        'setup' in item ? item.setup : '',
        'startup' in item
          ? `${item.call}; export function rememberViewer() {}`
          : `export function rememberViewer(key = 'other') { ${item.call}; }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-size={box.buffer.byteLength}>{children}</section>; }",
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
