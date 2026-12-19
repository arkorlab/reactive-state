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
  ['an effect', '', "useEffect(() => { void import('@/reader'); }, []);", true],
  [
    'a helper used only by an effect',
    "const read = () => { void import('@/reader'); };",
    'useEffect(read, []);',
    true,
  ],
  [
    'a platform event handler',
    '',
    "return <button onClick={() => { void import('@/reader'); }}>Read</button>;",
    true,
  ],
  ['the client render body', '', "void import('@/reader');", false],
  ['a render-time memo', '', "useMemo(() => { void import('@/reader'); }, []);", false],
  [
    'a helper also used while rendering',
    "const read = () => { void import('@/reader'); };",
    'useEffect(read, []); read();',
    false,
  ],
  [
    'a statically imported module used by an effect',
    "import { viewer } from '@/reader';",
    'useEffect(() => { void viewer; }, []);',
    false,
  ],
  [
    'a callback invoked by a local function',
    'function after(run: () => void) { run(); }',
    "after(() => { void import('@/reader'); });",
    false,
  ],
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('module reads loaded only in the browser', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  it.each(CASES)('follows %s at its execution time', async (_name, declared, body, shared) => {
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'reader.ts': "import { box } from '@/viewer-box'; export const viewer = box.viewer;",
      'app/api/remember/route.ts': [
        "import { box } from '@/viewer-box';",
        "export function GET() { box.viewer = 'private'; return new Response(); }",
      ].join('\n'),
      'reader.client.tsx': [
        "'use client';",
        "import { useEffect, useMemo } from 'react';",
        declared,
        'export default function Reader() {',
        body,
        'return null;',
        '}',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import Reader from '@/reader.client';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        'return <section><Reader />{children}</section>;',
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
