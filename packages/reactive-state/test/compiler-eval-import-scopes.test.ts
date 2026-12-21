import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import {
  application,
  type Application,
  compiledApp,
  output,
  removed,
} from './fixtures/application.ts';

const CASES = [
  [
    'a parameter',
    "export function rememberViewer(box = { viewer: '' }) { eval('box.viewer = 1'); }",
    true,
  ],
  [
    'a function local',
    "export function rememberViewer() { const box = { viewer: '' }; eval('box.viewer = 1'); }",
    true,
  ],
  [
    'an inner block',
    "export function rememberViewer() { { let box = { viewer: '' }; eval('box.viewer = 1'); } }",
    true,
  ],
  [
    'a hoisted var',
    "export function rememberViewer() { eval('void box'); var box = { viewer: '' }; void box; }",
    true,
  ],
  [
    'a nested parameter',
    "export function rememberViewer() { function run(box = { viewer: '' }) { eval('box.viewer = 1'); } run(); }",
    true,
  ],
  [
    'a catch binding',
    "export function rememberViewer() { try { throw new Error(); } catch (box) { eval('void box'); } }",
    true,
  ],
  [
    'a loop binding',
    "export function rememberViewer() { for (const box of [{ viewer: '' }]) { eval('box.viewer = 1'); } }",
    true,
  ],
  [
    'a named function expression',
    "const run = function box() { eval('box.viewer = 1'); }; export function rememberViewer() { run(); }",
    true,
  ],
  [
    'a named class expression',
    "const Worker = class box { static run() { eval('box.viewer = 1'); } }; export function rememberViewer() { Worker.run(); }",
    true,
  ],
  [
    'a default initializer with a real parameter shadow',
    "export function rememberViewer(box = { viewer: '' }, value = eval('box.viewer = 1')) { void value; }",
    true,
  ],
  [
    'a default initializer with a function self name',
    "const run = function box(value = eval('box.viewer = 1')) { void value; }; export function rememberViewer() { run(); }",
    true,
  ],
  [
    'an alias shadowed by a parameter',
    "const current=box; export function rememberViewer(box={viewer:''},current={viewer:''}) { eval('current.viewer=1'); }",
    true,
  ],
  [
    'an alias shadowed by a block local',
    "const current=box; export function rememberViewer(box={viewer:''}) { { const current={viewer:''}; eval('current.viewer=1'); } }",
    true,
  ],
  [
    'an alias in an inaccessible sibling block',
    "export function rememberViewer(box={viewer:''}) { { const current=box; void current; } eval('typeof current'); }",
    true,
  ],
  [
    'an alias outside indirect eval',
    "const current=box; export function rememberViewer(box={viewer:''}) { (0,eval)('typeof current'); }",
    true,
  ],
  [
    'an alias reached only by startup eval',
    "const current=box; eval('current.viewer=1'); export function rememberViewer() {}",
    true,
  ],
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('direct eval import scopes', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  it.each(CASES)('resolves a runtime import beside %s', async (_name, writer, shared) => {
    const app = await application({
      'viewer-box.ts': "export function box() { return 'ready'; } box.viewer = '';",
      'viewer-store.ts': ["import { box } from '@/viewer-box';", writer].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    applications.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared });
    expect(board?.private !== undefined).toBe(!shared);
  });
});
