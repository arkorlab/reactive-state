import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'object binding exported instance',
    declaration: 'export const { box } = {box: new Box()};',
    shared: false,
  },
  {
    name: 'renamed binding exported instance',
    declaration: 'export const { held: box } = {held: new Box()};',
    shared: false,
  },
  {
    name: 'array binding exported instance',
    declaration: 'export const [box] = [new Box()];',
    shared: false,
  },
  {
    name: 'nested binding exported instance',
    declaration: 'export const { held: {box} } = {held: {box: new Box()}};',
    shared: false,
  },
  {
    name: 'binding default exported instance',
    declaration: 'export const {box = new Box()} = {};',
    shared: false,
  },
  {
    name: 'export list selects destructured binding',
    declaration: 'const {held} = {held: new Box()}; export {held as box};',
    shared: false,
  },
  {
    name: 'attached method on pattern binding',
    declaration: [
      'export const {box} = {box: function box(){}};',
      "box.viewer = ''; box.remember = function(id: string){ this.viewer = id; };",
    ].join('\n'),
    shared: false,
  },
  {
    name: 'ordinary exported instance pin',
    declaration: 'export const box = new Box();',
    shared: false,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('destructured exported receiver declarations', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': [
        "class Box { viewer = ''; remember(id: string) { this.viewer = id; } }",
        "class Quiet { viewer = ''; remember(id: string) { void id; } }",
        item.declaration,
      ].join('\n'),
      'viewer-store.ts': [
        "import {box} from '@/viewer-box';",
        `export function rememberViewer(id: string) { ${'read' in item ? 'void box.viewer' : 'box.remember(id)'}; }`,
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
