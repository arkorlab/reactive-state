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
    name: 'a namespace-exported function used by the server',
    body: `namespace outer {
  export namespace inner { export var box = { viewer: '' }; }
  export function remember() { box.viewer = 'private'; }
}
export function rememberViewer() { outer.remember(); }`,
    shared: false,
  },
  {
    name: 'a namespace-exported function retaining its own var',
    body: `namespace local {
  if (true) { var current = box; }
  export function remember() { current.viewer = 'private'; }
}
export function rememberViewer() { local.remember(); }`,
    shared: false,
  },
  {
    name: 'a dotted namespace-exported function',
    body: `namespace outer.inner {
  export function remember() { box.viewer = 'private'; }
}
export function rememberViewer() { outer.inner.remember(); }`,
    shared: false,
  },
  {
    name: 'a namespace-exported arrow function',
    body: `namespace local { export const remember = () => { box.viewer = 'private'; }; }
export function rememberViewer() { local.remember(); }`,
    shared: false,
  },
  {
    name: 'a namespace-exported function expression',
    body: `namespace local {
  export const remember = function () { box.viewer = 'private'; };
}
export function rememberViewer() { local.remember(); }`,
    shared: false,
  },
  {
    name: 'a local helper called by a namespace export',
    body: `namespace local {
  function remember() { box.viewer = 'private'; }
  export function run() { remember(); }
}
export function rememberViewer() { local.run(); }`,
    shared: false,
  },
  {
    name: 'a namespace function that only reads the imported value',
    body: `namespace local { export function remember() { return box.viewer; } }
export function rememberViewer() { local.remember(); }`,
    shared: true,
  },
  {
    name: 'a named module export remains server visible',
    body: `export function rememberViewer() { box.viewer = 'private'; }`,
    shared: false,
  },
  {
    name: 'a default module export remains server visible',
    body: `export default function remember() { box.viewer = 'private'; }
export function rememberViewer() { remember(); }`,
    shared: false,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('server-visible namespace helpers beside browser-only code', () => {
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
