import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'clone reads a literal transfer getter',
    call: "structuredClone('x', { get transfer() { return [box.buffer]; } })",
    shared: false,
  },
  {
    name: 'port reads a literal transfer getter',
    call: "port.postMessage('x', { get transfer() { return [box.buffer]; } })",
    shared: false,
  },
  {
    name: 'clone follows an options getter alias',
    call: "const options = { get transfer() { return [box.buffer]; } }; structuredClone('x', options)",
    shared: false,
  },
  {
    name: 'Reflect apply keeps the transfer getter',
    call: "Reflect.apply(structuredClone, null, ['x', { get transfer() { return [box.buffer]; } }])",
    shared: false,
  },
  {
    name: 'a later setter retains its paired getter',
    call: "structuredClone('x', { get transfer() { return [box.buffer]; }, set transfer(value) { void value; } })",
    shared: false,
  },
  {
    name: 'a source-known getter helper return retains its transfer origin',
    call: "const make = () => [box.buffer]; structuredClone('x', { get transfer() { return make(); } })",
    shared: false,
  },
] as const;

/** Explicit native transfer options retain selected getter and source-known helper origins. */
describe('native transfer getter origins', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'viewer-box.js': 'export function box() {} box.buffer = new ArrayBuffer(8);',
      'viewer-store.js': [
        "import { box } from '@/viewer-box';",
        'const channel = new MessageChannel(); const port = channel.port1;',
        'setup' in row ? row.setup : '',
        `export function rememberViewer() { ${row.call}; }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-size={box.buffer.byteLength}>{children}</section>; }",
    });
    apps.push(app);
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
