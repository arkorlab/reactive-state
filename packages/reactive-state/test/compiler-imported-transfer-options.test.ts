import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const TRANSFER = 'export const options = { transfer: [box.buffer] }; export default options;';
const CASES = [
  {
    name: 'assigned imported options after empty literal',
    call: "let selected = { transfer: [] }; selected = options; structuredClone('x', selected)",
    shared: false,
  },
  { name: 'named clone options import', call: "structuredClone('x', options)", shared: false },
  {
    name: 'default clone options import',
    imported: "import options from '@/clone-options';",
    call: "structuredClone('x', options)",
    shared: false,
  },
  {
    name: 'namespace clone options member',
    imported: "import * as settings from '@/clone-options';",
    call: "structuredClone('x', settings.options)",
    shared: false,
  },
  {
    name: 'renamed clone options import',
    imported: "import { options as selected } from '@/clone-options';",
    call: "structuredClone('x', selected)",
    shared: false,
  },
  {
    name: 'local alias of imported options',
    call: "const selected = options; structuredClone('x', selected)",
    shared: false,
  },
  {
    name: 'barrel clone options import',
    imported: "import { options } from '@/options-barrel';",
    call: "structuredClone('x', options)",
    shared: false,
  },
  {
    name: 'borrowed clone imported options',
    call: "structuredClone.call(null, 'x', options)",
    shared: false,
  },
  {
    name: 'applied clone imported options',
    call: "Reflect.apply(structuredClone, null, ['x', options])",
    shared: false,
  },
  {
    name: 'existing clone options spread',
    call: "structuredClone('x', { ...options })",
    shared: false,
  },
  {
    name: 'existing port imported options',
    call: "new MessageChannel().port1.postMessage('x', options)",
    shared: false,
  },
] as const;

describe('imported native clone transfer options', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': 'export function box() {} box.buffer = new ArrayBuffer(8);',
      'clone-options.ts': [
        "import { box } from '@/viewer-box';",
        'options' in item ? item.options : TRANSFER,
      ].join('\n'),
      'options-barrel.ts': "export { options } from '@/clone-options';",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        'imported' in item ? item.imported : "import { options } from '@/clone-options';",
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
