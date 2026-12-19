import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { routeCollisions } from '../src/compiler/app-route.ts';
import { pagesRoutesOf } from '../src/compiler/pages-routes.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Link {
  readonly name: string;
  readonly source: string;
  readonly logical: string;
  readonly link: string;
  readonly target: string;
  readonly specifier: string;
  readonly segments: readonly string[];
}

const LINKS: readonly Link[] = [
  {
    name: 'a linked page file',
    source: 'linked/remember.js',
    logical: 'pages/remember.js',
    link: 'pages/remember.js',
    target: 'linked/remember.js',
    specifier: './state.js',
    segments: ['remember'],
  },
  {
    name: 'a page in a linked directory',
    source: 'linked/nested/remember.js',
    logical: 'pages/alias/remember.js',
    link: 'pages/alias',
    target: 'linked/nested',
    specifier: '../state.js',
    segments: ['alias', 'remember'],
  },
  {
    name: 'a linked pages directory',
    source: 'linked/pages/remember.js',
    logical: 'pages/remember.js',
    link: 'pages',
    target: 'linked/pages',
    specifier: '../state.js',
    segments: ['remember'],
  },
];
const CASES = LINKS.flatMap((link) => {
  return [
    { ...link, writing: true },
    { ...link, writing: false },
  ];
});

describe('the real source of a linked Pages Router writer', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name (writing: $writing)', async (link) => {
    const app = await application({
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/linked/state.js';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        'return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
      'linked/state.js': "export const box = { viewer: '' };",
      [link.source]: [
        `import { box } from '${link.specifier}';`,
        'export default function Page() {',
        link.writing ? "box.viewer = 'private';" : 'return box.viewer;',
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
        `import Page from ${JSON.stringify(pathToFileURL(logical).href)};`,
        `import { box } from ${JSON.stringify(stateUrl)};`,
        'Page(); process.stdout.write(JSON.stringify(box.viewer));',
      ].join('\n'),
      app.root,
    );

    expect(native.stderr).toBe('');
    expect(native.status).toBe(0);
    expect(native.stdout).toBe(JSON.stringify(link.writing ? 'private' : ''));
    expect(pagesRoutesOf(app.appDir)).toContainEqual({ file: logical, segments: link.segments });

    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: !link.writing });
    expect(board?.private !== undefined).toBe(link.writing);
  });

  it('keeps a linked page collision at its logical route', async () => {
    const app = await application({ 'linked/page.js': 'export default function Page() {}' });
    apps.push(app);
    const logical = path.join(app.src, 'pages/api/reactive-state/owned.js');
    await mkdir(path.dirname(logical), { recursive: true });
    await symlink(path.join(app.src, 'linked/page.js'), logical);

    expect(routeCollisions(app.appDir, app.out)).toContainEqual({
      file: logical,
      reason: expect.stringContaining('served under `/api/reactive-state/`'),
    });
  });
});
