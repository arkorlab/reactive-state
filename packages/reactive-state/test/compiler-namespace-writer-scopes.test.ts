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
  {
    name: 'a namespace var cannot shadow a module import',
    body: `namespace local { export var box = { viewer: '' }; }
export function rememberViewer() { box.viewer = 'private'; }`,
    shared: false,
  },
  {
    name: 'a dotted namespace var cannot shadow a module import',
    body: `namespace outer.inner { export var box = { viewer: '' }; }
export function rememberViewer() { box.viewer = 'private'; }`,
    shared: false,
  },
  {
    name: 'a nested namespace var cannot shadow the module import',
    body: `namespace outer {
  export namespace inner { export var box = { viewer: '' }; }
}
export function rememberViewer() { box.viewer = 'private'; }`,
    shared: false,
  },
  {
    name: 'a namespace retains its own block-hoisted var',
    body: `namespace local {
  if (true) { var current = box; }
  export const held = current;
}
export function rememberViewer() { local.held.viewer = 'private'; }`,
    shared: false,
  },
  {
    name: 'an exported namespace var retains the import',
    body: `namespace local { export var current = box; }
export function rememberViewer() { local.current.viewer = 'private'; }`,
    shared: false,
  },
  {
    name: 'a module retains its own block-hoisted var',
    body: `if (true) { var current = box; }
export function rememberViewer() { current.viewer = 'private'; }`,
    shared: false,
  },
  {
    name: 'a function retains its own block-hoisted var',
    body: `export function rememberViewer() {
  if (true) { var current = box; }
  current.viewer = 'private';
}`,
    shared: false,
  },
  {
    name: 'a function-local var still shadows an import',
    body: `export function rememberViewer() {
  if (true) { var box = { viewer: '' }; }
  box.viewer = 'private';
}`,
    shared: true,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('namespace boundaries in cross-module writer scopes', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  it.each(CASES)('$name', async ({ body, shared }) => {
    const app = await application({
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
      'viewer-box.ts': "export const box = { viewer: '' };",
      'viewer-store.ts': ["import { box } from '@/viewer-box';", body].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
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
