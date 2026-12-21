import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CHANNEL = 'const channel = new MessageChannel(); const port = channel.port1;';

const CASES = [
  { name: 'native port transfer list', call: "port.postMessage('x', [box.buffer])", shared: false },
  {
    name: 'native port transfer options',
    call: "port.postMessage('x', { transfer: [box.buffer] })",
    shared: false,
  },
  {
    name: 'native port options alias',
    call: "const options = { transfer: [box.buffer] }; port.postMessage('x', options)",
    shared: false,
  },
  {
    name: 'native port list alias',
    call: "const transfer = [box.buffer]; port.postMessage('x', transfer)",
    shared: false,
  },
  {
    name: 'native destructured port',
    setup: 'const { port1: port } = new MessageChannel();',
    call: "port.postMessage('x', [box.buffer])",
    shared: false,
  },
  {
    name: 'native second port alias',
    setup: 'const channel = new MessageChannel(); const port = channel.port2; const alias = port;',
    call: "alias.postMessage('x', [box.buffer])",
    shared: false,
  },
  { name: 'native bracket method', call: "port['postMessage']('x', [box.buffer])", shared: false },
  {
    name: 'native worker options',
    setup: "const port = new Worker('/worker.js');",
    call: "port.postMessage('x', { transfer: [box.buffer] })",
    shared: false,
  },
  {
    name: 'window target origin and transfer',
    setup: '',
    call: "window.postMessage('x', '*', [box.buffer])",
    shared: false,
  },
  {
    name: 'global worker transfer options',
    setup: '',
    call: "postMessage('x', { transfer: [box.buffer] })",
    shared: false,
  },
  {
    name: 'native fixed argument tuple',
    call: "port.postMessage(...['x', [box.buffer]])",
    shared: false,
  },
  {
    name: 'native clone remains tracked',
    call: "structuredClone('x', { transfer: [box.buffer] })",
    shared: false,
  },
] as const;

describe('native postMessage transfers mutate retained buffers', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.buffer = new ArrayBuffer(8);',
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        'setup' in item ? item.setup : CHANNEL,
        'startup' in item
          ? `${item.call}; export function rememberViewer() {}`
          : `export function rememberViewer() { ${item.call}; }`,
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
