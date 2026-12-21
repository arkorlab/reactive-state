import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { routeCollisions } from '../src/compiler/app-route.ts';
import { scanApp } from '../src/compiler/route-scan.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const LINKS = [
  {
    name: 'a linked App handler file',
    source: 'linked/handler.js',
    logical: 'app/api/linked/route.js',
    link: 'app/api/linked/route.js',
    target: 'linked/handler.js',
    specifier: './state.js',
    declaration: 'export function GET()',
    result: 'return new Response(box.viewer);',
    exportName: 'GET',
    entries: 'handlers',
  },
  {
    name: 'an App handler below a linked directory',
    source: 'linked/api/route.js',
    logical: 'app/api/alias/route.js',
    link: 'app/api/alias',
    target: 'linked/api',
    specifier: '../state.js',
    declaration: 'export function GET()',
    result: 'return new Response(box.viewer);',
    exportName: 'GET',
    entries: 'handlers',
  },
  {
    name: 'a linked App page file',
    source: 'linked/page.js',
    logical: 'app/other/page.js',
    link: 'app/other/page.js',
    target: 'linked/page.js',
    specifier: './state.js',
    declaration: 'export default function Page()',
    result: 'return box.viewer;',
    exportName: 'default',
    entries: 'pages',
  },
] as const;
const CASES = LINKS.flatMap((link) => {
  return [
    { ...link, writing: true },
    { ...link, writing: false },
  ];
});

describe('the real source of linked App Router writers', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name (writing: $writing)', async (link) => {
    const app = await application({
      'linked/state.js': "export const box = { viewer: '' };",
      [link.source]: [
        `import { box } from '${link.specifier}';`,
        `${link.declaration} {`,
        link.writing ? "box.viewer = 'private';" : 'void box.viewer;',
        link.result,
        '}',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/linked/state.js';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        'return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const logical = path.join(app.src, link.logical);
    const linked = path.join(app.src, link.link);
    await mkdir(path.dirname(linked), { recursive: true });
    await symlink(path.join(app.src, link.target), linked);

    const stateUrl = pathToFileURL(path.join(app.src, 'linked/state.js')).href;
    const native = node(
      [
        `import * as entry from ${JSON.stringify(pathToFileURL(logical).href)};`,
        `import { box } from ${JSON.stringify(stateUrl)};`,
        `entry[${JSON.stringify(link.exportName)}]();`,
        'process.stdout.write(JSON.stringify(box.viewer));',
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);
    expect(native.stderr).toBe('');
    expect(native.stdout).toBe(JSON.stringify(link.writing ? 'private' : ''));
    expect(scanApp(app.appDir, app.out)[link.entries]).toContainEqual(
      expect.objectContaining({ file: logical }),
    );

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: !link.writing });
  });

  it('keeps a linked handler collision at its logical route', async () => {
    const app = await application({
      'linked/handler.js': 'export function GET() { return new Response(); }',
    });
    apps.push(app);
    const logical = path.join(app.src, 'app/api/reactive-state/owned/route.js');
    await mkdir(path.dirname(logical), { recursive: true });
    await symlink(path.join(app.src, 'linked/handler.js'), logical);

    expect(routeCollisions(app.appDir, app.out)).toContainEqual({
      file: logical,
      reason: expect.stringContaining('served under `/api/reactive-state/`'),
    });
  });
});
