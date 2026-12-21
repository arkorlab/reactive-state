import { cp, mkdir, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { scanApp } from '../src/compiler/route-scan.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const LINKS = [
  {
    name: 'a linked layout file',
    source: 'linked/layout.js',
    logical: 'app/boards/layout.js',
    link: 'app/boards/layout.js',
    target: 'linked/layout.js',
    specifier: './state.js',
    dummy: 'app/boards/state.js',
    member: 'data-viewer',
    directory: false,
  },
  {
    name: 'a layout below a linked directory',
    source: 'linked/shell/layout.js',
    logical: 'app/boards/layout.js',
    link: 'app/boards',
    target: 'linked/shell',
    specifier: '../state.js',
    dummy: 'app/state.js',
    member: 'data-viewer',
    directory: true,
  },
  {
    name: 'a linked access fallback file',
    source: 'linked/not-found.js',
    logical: 'app/boards/not-found.js',
    link: 'app/boards/not-found.js',
    target: 'linked/not-found.js',
    specifier: './state.js',
    dummy: 'app/boards/state.js',
    member: 'children',
    directory: false,
  },
] as const;
const CASES = LINKS.flatMap((link) => {
  return [
    { ...link, writing: true },
    { ...link, writing: false },
  ];
});

/** The route keeps its logical location while its source and relative imports live elsewhere. */
async function createReaderLink(src: string, link: (typeof LINKS)[number]): Promise<string> {
  const linked = path.join(src, link.link);
  if (link.directory) {
    await cp(path.join(src, 'app/boards'), path.join(src, link.target), { recursive: true });
    await rm(linked, { recursive: true });
  } else {
    await mkdir(path.dirname(linked), { recursive: true });
  }
  await symlink(path.join(src, link.target), linked);
  return path.join(src, link.logical);
}

describe('the real source of linked route readers', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name (writing: $writing)', async (link) => {
    const element =
      link.member === 'children'
        ? "React.createElement('aside', null, box.viewer)"
        : "React.createElement('section', { 'data-viewer': box.viewer }, children)";
    const app = await application({
      'linked/state.js': "export function box() { return 'fixed'; } box.viewer = '';",
      [link.dummy]: "export function box() { return 'fixed'; } box.viewer = 'logical-folder';",
      [link.source]: [
        "import React from 'react';",
        `import { box } from '${link.specifier}';`,
        `export default function Reader({ children }) { return ${element}; }`,
      ].join('\n'),
      'app/api/remember/route.js': [
        "import { box } from '../../../linked/state.js';",
        'export function GET() {',
        link.writing ? "box.viewer = 'private';" : 'void box.viewer;',
        'return new Response();',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const logical = await createReaderLink(app.src, link);
    const readerUrl = pathToFileURL(logical).href;
    const handlerUrl = pathToFileURL(path.join(app.src, 'app/api/remember/route.js')).href;

    const native = node(
      [
        `import Reader from ${JSON.stringify(readerUrl)};`,
        `import { GET } from ${JSON.stringify(handlerUrl)};`,
        'GET();',
        'const shown = Reader({ children: null });',
        `process.stdout.write(JSON.stringify(shown.props[${JSON.stringify(link.member)}]));`,
      ].join('\n'),
      app.root,
    );

    expect(native.status).toBe(0);
    expect(native.stderr).toBe('');
    expect(native.stdout).toBe(JSON.stringify(link.writing ? 'private' : ''));
    expect(scanApp(app.appDir, app.out).pages).toContainEqual(
      expect.objectContaining({ file: path.join(app.src, 'app/boards/[projectId]/page.tsx') }),
    );

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: !link.writing });
    expect(board?.private !== undefined).toBe(link.writing);
  });

  it.each([false, true])('a linked page runtime import (writing: %s)', async (writing) => {
    const app = await application({
      'linked/state.js': "export function box() { return 'fixed'; } box.viewer = '';",
      'linked/page.tsx': [
        "import PublicBoard from '@/components/public-board.reactive';",
        "import './state.js';",
        'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
        'const { projectId } = await params;',
        'return <PublicBoard projectId={projectId} />;',
        '}',
      ].join('\n'),
      'app/boards/[projectId]/state.js': "export function box() {} box.viewer = 'logical';",
      'app/api/remember/route.js': [
        "import { box } from '../../../linked/state.js';",
        `export function GET() { ${writing ? "box.viewer = 'private';" : 'void box.viewer;'} return new Response(); }`,
      ].join('\n'),
    });
    apps.push(app);
    const logical = path.join(app.src, 'app/boards/[projectId]/page.tsx');
    await rm(logical);
    await symlink(path.join(app.src, 'linked/page.tsx'), logical);
    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: !writing });
    expect(scanApp(app.appDir, app.out).pages).toContainEqual(
      expect.objectContaining({ file: logical }),
    );
  });

  it('keeps the logical surrounding-file diagnostic', async () => {
    const app = await application({
      'linked/layout.js': [
        "import React from 'react';",
        "export default function Layout({ children }) { return React.createElement('section', { 'data-clock': Date.now() }, children); }",
      ].join('\n'),
    });
    apps.push(app);
    await symlink(
      path.join(app.src, 'linked/layout.js'),
      path.join(app.src, 'app/boards/layout.js'),
    );
    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: false });
    expect(board?.private).toMatch(/^`app\/boards\/layout\.js` reads `/u);
  });
});
