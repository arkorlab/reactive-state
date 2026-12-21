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
  ['a nested member', 'this.box.viewer = id;', 'holders.remember(id);', false],
  [
    'every write in a method',
    'this.other.viewer = id; this.box.viewer = id;',
    'holders.remember(id);',
    false,
  ],
  [
    'an unknown member',
    'const key: string = id; this[key].viewer = id;',
    'holders.remember(id);',
    false,
  ],
  ['a computed member', "this['box'].viewer = id;", 'holders.remember(id);', false],
  ['a receiver alias', 'const self = this; self.box.viewer = id;', 'holders.remember(id);', false],
  [
    'a member alias',
    'const current = this.box; current.viewer = id;',
    'holders.remember(id);',
    false,
  ],
  [
    'a binding projection',
    'const { box: current } = this; current.viewer = id;',
    'holders.remember(id);',
    false,
  ],
  ['a native nested mutation', 'this.box.entries.push(id);', 'holders.remember(id);', false],
  ['a helper method', 'this.save(id);', 'holders.remember(id);', false],
  ['a borrowed method', 'this.box.viewer = id;', 'holders.remember.call(holders, id);', false],
  [
    'a reflected method',
    'this.box.viewer = id;',
    'Reflect.apply(holders.remember, holders, [id]);',
    false,
  ],
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('imported members changed through source receiver methods', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  it.each(CASES)('traces %s', async (_name, body, called, shared) => {
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '', entries: [] as string[] };",
      'other-box.ts': "export const box = { viewer: '', entries: [] as string[] };",
      'holder.ts': [
        "import { box } from '@/viewer-box';",
        "import { box as other } from '@/other-box';",
        'export const holders = {',
        "  box, other, viewer: '',",
        `  remember(id: string) { ${body} },`,
        '  save(id: string) { this.box.viewer = id; },',
        '};',
      ].join('\n'),
      'viewer-store.ts': [
        "import { holders } from '@/holder';",
        'export function rememberViewer(id: string) {',
        `  ${called}`,
        '}',
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        "export function GET() { rememberViewer('private'); return new Response(); }",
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
