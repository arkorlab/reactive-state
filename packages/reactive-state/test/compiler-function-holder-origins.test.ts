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
    name: 'a function declaration with an imported data property',
    declarations: 'function holder() {} holder.box = box;',
    mutation: "holder.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an alias of the declared function',
    declarations: 'function holder() {} holder.box = box; const current = holder;',
    mutation: "current.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a nested retained data property',
    declarations: 'function holder() {} holder.state = { box };',
    mutation: "holder.state.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an unknown selected function property',
    declarations:
      "function holder() {} holder.box = box; const key = process.env.WRITER_SLOT ?? 'box';",
    mutation: "holder[key as 'box'].viewer = 'private';",
    shared: false,
  },
  {
    name: 'a namespace-exported function data property',
    declarations: 'namespace local { export function holder() {} holder.box = box; }',
    mutation: "local.holder.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a function merged with a namespace',
    declarations: `function holder() {} holder.box = box;
namespace holder { export const label = 'holder'; }`,
    mutation: "holder.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a cyclic retained function property',
    declarations: 'function holder() {} holder.self = holder; holder.box = box;',
    mutation: "holder.self.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an existing variable function holder',
    declarations: 'const holder = () => {}; holder.box = box;',
    mutation: "holder.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an existing static class holder',
    declarations: 'class Holder { static box = box; }',
    mutation: "Holder.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an existing namespace variable holder',
    declarations: 'namespace local { export const holder = { box }; }',
    mutation: "local.holder.box.viewer = 'private';",
    shared: false,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('import origins retained by function declaration properties', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  async function boardWith(writer: string, files: Readonly<Record<string, string>> = {}) {
    const app = await application({
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
      'viewer-box.ts': "export const box = { viewer: '' };",
      'viewer-store.ts': writer,
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
      ].join('\n'),
      ...files,
    });
    applications.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    if (board === undefined) throw new Error('No board route was registered.');
    return board;
  }

  it.each(CASES)('$name', async ({ declarations, mutation, shared }) => {
    const board = await boardWith(
      [
        "import { box } from '@/viewer-box';",
        declarations,
        'export function rememberViewer() {',
        mutation,
        '}',
      ].join('\n'),
    );

    expect(board).toMatchObject({ shared });
    expect(board.private !== undefined).toBe(!shared);
  });
});
