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
  { name: 'call literal', called: 'remember.call(...[box, id] as const)', shared: false },
  { name: 'apply literal', called: 'remember.apply(...[box, [id]] as const)', shared: false },
  {
    name: 'Reflect full literal',
    called: 'Reflect.apply(...[remember, box, [id]] as const)',
    shared: false,
  },
  {
    name: 'Reflect receiver spread',
    called: 'Reflect.apply(remember, ...[box, [id]] as const)',
    shared: false,
  },
  {
    name: 'nested tuple',
    called: 'remember.call(...[...[box, id] as const] as const)',
    shared: false,
  },
  {
    name: 'constant tuple alias',
    setup: 'const args = [box, id] as const;',
    called: 'remember.call(...args)',
    shared: false,
  },
  {
    name: 'conditional tuple origin',
    setup: "const args = process.env.WHICH ? [box, id] as const : [{viewer: ''}, id] as const;",
    called: 'remember.call(...args)',
    shared: false,
  },
  {
    name: 'uncertain prefix and later receiver',
    setup: 'const args = process.env.WHICH ? [] as const : [box] as const;',
    called: 'remember.call(...args, box, id)',
    shared: false,
  },
  {
    name: 'Reflect conditional source tuple',
    setup:
      "const args = process.env.WHICH ? [remember, box, [id]] as const : [remember, {viewer: ''}, [id]] as const;",
    called: 'Reflect.apply(...args)',
    shared: false,
  },
  {
    name: 'local source',
    setup: 'function remember(this: {viewer: string}, id: string) { this.viewer = id; }',
    called: 'remember.call(...[box, id] as const)',
    shared: false,
  },
  {
    // Known precision gap: a borrowed call whose arguments come from a spread tuple
    // (`remember.call(...tuple)`, `Reflect.apply(...tuple)`) cannot be placed, so the compile
    // refuses the route although the receiver is a fresh object or the source is quiet.
    name: 'later ordinary argument is not the receiver',
    called: "remember.call(...[{viewer: ''}, box] as const)",
    shared: false,
  },
  {
    name: 'an imported receiver and local source tuple',
    imported: true,
    called: 'Reflect.apply(...tuple)',
    shared: false,
  },
  {
    // Known precision gap: a borrowed call whose arguments come from a spread tuple
    // (`remember.call(...tuple)`, `Reflect.apply(...tuple)`) cannot be placed, so the compile
    // refuses the route although the receiver is a fresh object or the source is quiet.
    name: 'an imported quiet source tuple',
    imported: true,
    quiet: true,
    called: 'Reflect.apply(...tuple)',
    shared: false,
  },
];

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('borrowed receivers selected through argument spreads', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  it.each(CASES)('$name', async (test) => {
    const { called, shared } = test;
    const body = 'quiet' in test ? 'void this.viewer; void id;' : 'this.viewer = id;';
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'remember.ts': `export default function (this: { viewer: string }, id: string) { ${body} }`,
      'tuple.ts': [
        "import { box } from '@/viewer-box';",
        `export const tuple = [function (this: { viewer: string }, id: string) { ${body} }, box, ['private']] as const;`,
      ].join('\n'),
      'viewer-store.ts': [
        ...('imported' in test ? ["import { tuple } from '@/tuple';"] : []),
        "import remember from '@/remember';",
        "import { box } from '@/viewer-box';",
        `export function rememberViewer(id: string) { ${'setup' in test ? test.setup : ''} ${called}; }`,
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
