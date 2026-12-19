import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const ASSIGNED = 'let transfer: ArrayBuffer[] = []; transfer = [box.buffer];';
const CASES = [
  {
    name: 'clone shorthand follows a reassigned list',
    call: `${ASSIGNED} structuredClone('x', { transfer })`,
    shared: false,
  },
  {
    name: 'clone property follows a reassigned list',
    call: `${ASSIGNED} structuredClone('x', { transfer: transfer })`,
    shared: false,
  },
  {
    name: 'list alias follows the reassigned binding',
    call: `${ASSIGNED} const selected = transfer; structuredClone('x', { transfer: selected })`,
    shared: false,
  },
  {
    name: 'borrowed clone follows a reassigned list',
    call: `${ASSIGNED} structuredClone.call(null, 'x', { transfer })`,
    shared: false,
  },
  {
    name: 'native port follows a reassigned list',
    call: `${ASSIGNED} port.postMessage('x', transfer)`,
    shared: false,
  },
  {
    name: 'native port options follow reassignment',
    call: `${ASSIGNED} port.postMessage('x', { transfer })`,
    shared: false,
  },
  {
    name: 'direct literal list remains a write',
    call: "structuredClone('x', { transfer: [box.buffer] })",
    shared: false,
  },
  {
    name: 'immutable literal alias remains a write',
    call: "const transfer = [box.buffer]; structuredClone('x', { transfer })",
    shared: false,
  },
  {
    name: 'imported unresolved list remains a write',
    call: "structuredClone('x', { transfer: importedTransfer })",
    shared: false,
  },
] as const;

/** Transfer-list binding assignments retain native buffer writes without ordinary argument taint. */
describe('native transfer list reassignments', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.buffer = new ArrayBuffer(8);',
      'transfer-list.ts':
        "import { box } from '@/viewer-box'; export const importedTransfer = [box.buffer];",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        "import { importedTransfer } from '@/transfer-list';",
        'const channel = new MessageChannel(); const port = channel.port1;',
        `export function rememberViewer() { ${item.call}; }`,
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

    expect(board).toMatchObject({ shared: item.shared });
    expect(board?.private !== undefined).toBe(!item.shared);
  });
});
