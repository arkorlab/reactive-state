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

function widget(imports: string, declared: string, body: string): string {
  return [
    "'use client';",
    "import { box } from '@/viewer-box';",
    imports,
    "const local = { viewer: '' };",
    'const holders = { current: local };',
    declared,
    'export function Widget({ id }: { id: string }) {',
    body,
    '}',
  ].join('\n');
}

const BROWSER_ALIASES = [
  [
    'an effect callback',
    widget(
      "import { useEffect } from 'react';",
      '',
      'useEffect(() => { holders.current = box; }, []); holders.current.viewer = id; return <p>ready</p>;',
    ),
  ],
  [
    'a renamed effect callback',
    widget(
      "import { useEffect as onMount } from 'react';",
      '',
      'onMount(() => { holders.current = box; }, []); holders.current.viewer = id; return <p>ready</p>;',
    ),
  ],
  [
    'a platform event callback',
    widget(
      '',
      '',
      'holders.current.viewer = id; return <button onClick={() => { holders.current = box; }}>remember</button>;',
    ),
  ],
  [
    'a platform ref callback',
    widget(
      '',
      '',
      'holders.current.viewer = id; return <button ref={() => { holders.current = box; }}>remember</button>;',
    ),
  ],
  [
    'a named helper used only by an effect',
    widget(
      "import { useEffect } from 'react';",
      'function select() { holders.current = box; }',
      'useEffect(() => { select(); }, []); holders.current.viewer = id; return <p>ready</p>;',
    ),
  ],
  [
    'a callback used only by a platform event',
    widget(
      "import { useCallback } from 'react';",
      '',
      'const select = useCallback(() => { holders.current = box; }, []); holders.current.viewer = id; return <button onClick={select}>remember</button>;',
    ),
  ],
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('server member origins beside browser callbacks', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  async function boardWith(source: string): Promise<RouteRegistration> {
    const app = await application({
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
      'app/projects/[projectId]/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { Widget } from '@/ui/widget';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section><Widget id="private" />{children}</section>;',
        '}',
      ].join('\n'),
      'viewer-box.ts': "export const box = { viewer: '' };",
      'ui/widget.tsx': source,
    });
    applications.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    if (board === undefined) throw new Error('No board route was registered.');
    return board;
  }

  it.each(BROWSER_ALIASES)('shares beside an alias installed in %s', async (_name, source) => {
    const board = await boardWith(source);

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });

  it('shares beside a render that only mutates its local initial holder', async () => {
    const board = await boardWith(
      widget('', '', 'holders.current.viewer = id; return <p>ready</p>;'),
    );

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });
});
