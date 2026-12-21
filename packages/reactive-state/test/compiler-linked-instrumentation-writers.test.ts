import { symlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  { name: 'a linked side-effect initializer', kind: 'side', linked: true, writing: true },
  { name: 'a linked named-import initializer', kind: 'named', linked: true, writing: true },
  { name: 'a linked read-only side-effect import', kind: 'side', linked: true, writing: false },
  { name: 'a linked read-only named import', kind: 'named', linked: true, writing: false },
  { name: 'an ordinary startup side-effect import', kind: 'side', linked: false, writing: true },
  { name: 'a linked primitive register', kind: 'primitive', linked: true, writing: false },
  { name: 'a linked request error hook', kind: 'request', linked: true, writing: true },
] as const;
type Case = (typeof CASES)[number];

function entryOf(test: Case): string {
  if (test.kind === 'primitive') {
    return "import { box } from './state.js'; export function register() { box.viewer = 'boot'; }";
  }
  const from = test.linked ? './helper.js' : './linked/helper.js';
  if (test.kind === 'request') {
    return `import { trigger } from '${from}'; export function onRequestError() { trigger(); }`;
  }
  return test.kind === 'named'
    ? `import { token } from '${from}'; export function register() { token.ready = true; }`
    : `import '${from}'; export function register() {}`;
}

function probe(test: Case, src: string): string {
  const entry = pathToFileURL(path.join(src, 'instrumentation.js')).href;
  const state = pathToFileURL(path.join(src, 'linked/state.js')).href;
  const helper = pathToFileURL(path.join(src, 'linked/helper.js')).href;
  return [
    `import * as entry from ${JSON.stringify(entry)};`,
    `import { box } from ${JSON.stringify(state)};`,
    ...(test.kind === 'primitive' ? [] : [`import { trigger } from ${JSON.stringify(helper)};`]),
    'entry.register?.();',
    test.kind === 'primitive' ? '' : 'trigger();',
    'process.stdout.write(JSON.stringify(box.viewer));',
  ].join('\n');
}

describe('real imports of linked instrumentation initializers', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (test) => {
    const source = test.linked ? 'linked/instrumentation.js' : 'instrumentation.js';
    const app = await application({
      [source]: entryOf(test),
      'linked/state.js': "export const box = { viewer: '' };",
      'linked/helper.js': [
        "import { box } from './state.js';",
        'const events = new EventTarget();',
        'export const token = { ready: false };',
        "events.addEventListener('viewer', () => {",
        test.writing ? "box.viewer = 'private';" : 'void box.viewer;',
        '});',
        "export function trigger() { events.dispatchEvent(new Event('viewer')); }",
      ].join('\n'),
      'helper.js': 'export const token = { ready: false }; export function trigger() {}',
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/linked/state.js';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        'return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    await makeLink(test, app.src);
    const native = node(probe(test, app.src), app.root);
    const expected = test.kind === 'primitive' ? 'boot' : viewerOf(test);

    expect(native.status).toBe(0);
    expect(native.stderr).toBe('');
    expect(native.stdout).toBe(JSON.stringify(expected));

    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: !test.writing });
  });
});

async function makeLink(test: Case, src: string): Promise<void> {
  if (test.linked) {
    await symlink(
      path.join(src, 'linked/instrumentation.js'),
      path.join(src, 'instrumentation.js'),
    );
  }
}

function viewerOf(test: Case): string {
  return test.writing ? 'private' : '';
}
