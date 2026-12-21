import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'local function binding',
    body: "function current() {} current = box; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'selected assigned member',
    body: "function current() {} current = { selected: box }; current.selected.viewer = 'private';",
    shared: false,
  },
  {
    name: 'alias of replaced function',
    body: "function current() {} current = box; const alias = current; alias.viewer = 'private';",
    shared: false,
  },
  {
    name: 'fresh function replacement',
    body: "function current() {} current = { viewer: '' }; current.viewer = 'private';",
    shared: true,
  },
  {
    name: 'replaced function read only',
    body: 'function current() {} current = box; return current.viewer;',
    shared: true,
  },
  { name: 'binding assignment alone', body: 'function current() {} current = box;', shared: true },
  {
    name: 'inner lexical function shadow',
    setup: 'function current() {} current = box;',
    body: "function current() {} current = { viewer: '' }; current.viewer = 'private';",
    shared: true,
  },
  {
    name: 'parameter shadows module function',
    setup: 'function current() {} current = box;',
    body: "function local(current) { current.viewer = 'private'; } local({ viewer: '' });",
    shared: true,
  },
  {
    name: 'uninitialized var preserves fresh function',
    body: "function current() {} var current; current.viewer = 'private';",
    shared: true,
  },
] as const;

describe('javaScript function declaration binding origins', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': "export function box() {} box.viewer = '';",
      'viewer-store.js': [
        "import { box } from '@/viewer-box';",
        'setup' in item ? item.setup : '',
        `export function rememberViewer() { ${item.body} }`,
      ].join('\n'),
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-viewer={box.viewer}>{children}</section>; }",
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
