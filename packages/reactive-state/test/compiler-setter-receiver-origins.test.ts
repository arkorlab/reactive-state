import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'direct imported write in setter',
    holder: 'class Holder {set viewer(id) {box.viewer = id}} export const holder = new Holder();',
    shared: false,
  },
  {
    name: 'quiet setter without retained box',
    holder: 'export const holder = {set viewer(id) {void id}};',
    shared: true,
  },
  {
    name: 'literal setter read only',
    holder: 'export const holder = {box, set viewer(id) {this.box.viewer = id}};',
    read: true,
    shared: true,
  },
  {
    name: 'constructed setter read only',
    holder:
      'class Holder {box = box; set viewer(id) {this.box.viewer = id}} export const holder = new Holder();',
    read: true,
    shared: true,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('source setter receiver origin boundaries', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': "export function box() { return 'fixed'; } box.viewer = '';",
      'holder.ts': `import { box } from '@/viewer-box'; ${item.holder}`,
      'viewer-store.ts': [
        "import { holder } from '@/holder';",
        `export function rememberViewer(id: string) { ${'read' in item ? 'void holder.viewer' : 'holder.viewer = id'}; }`,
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
    apps.push(app);
    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: item.shared });
    expect(board?.private !== undefined).toBe(!item.shared);
  });
});
