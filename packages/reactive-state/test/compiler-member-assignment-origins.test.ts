import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly declared: string;
  readonly target: string;
  readonly body?: string;
  readonly shared?: boolean;
}

const HOLDER = "const holders = { current: { viewer: '' } };";
const CASES: readonly Case[] = [
  {
    name: 'an object assignment member target',
    declared: `${HOLDER} ({ current: holders.current } = { current: box });`,
    target: 'holders.current',
  },
  {
    name: 'an array assignment member target',
    declared: `${HOLDER} [holders.current] = [box];`,
    target: 'holders.current',
  },
  {
    name: 'a nested object assignment member target',
    declared: `${HOLDER} ({ outer: { current: holders.current } } = { outer: { current: box } });`,
    target: 'holders.current',
  },
  {
    name: 'a source alias supplying the selected member',
    declared: `${HOLDER} const source = { current: box }; ({ current: holders.current } = source);`,
    target: 'holders.current',
  },
  {
    name: 'a default of an object assignment member target',
    declared: `${HOLDER} ({ missing: holders.current = box } = {});`,
    target: 'holders.current',
  },
  {
    name: 'a default of an outer assignment pattern',
    declared: `${HOLDER} ({ outer: { current: holders.current } = { current: box } } = {});`,
    target: 'holders.current',
  },
  {
    name: 'a default of an array assignment member target',
    declared: `${HOLDER} [holders.current = box] = [];`,
    target: 'holders.current',
  },
  {
    name: 'a computed assignment key',
    declared: `${HOLDER} ({ ['current']: holders.current } = { current: box });`,
    target: 'holders.current',
  },
  {
    name: 'an alias of the assigned member',
    declared: `${HOLDER} ({ current: holders.current } = { current: box }); const held = holders.current;`,
    target: 'held',
  },
  {
    name: 'a same-named holder in a different function',
    declared: 'const holders = { current: box };',
    target: 'holders.current',
    body: `${HOLDER} ({ current: holders.current } = { current: { viewer: '' } }); holders.current.viewer = 'private';`,
    shared: true,
  },
  {
    name: 'a class static-block this assignment',
    declared: 'class Holders { static { this.current = box; } }',
    target: 'Holders.current',
  },
  {
    name: 'an anonymous class static-block this assignment',
    declared: 'const Holders = class { static { this.current = box; } };',
    target: 'Holders.current',
  },
  {
    name: 'a static-block super assignment with the derived receiver',
    declared:
      "class Base { static current = { viewer: '' }; } class Holders extends Base { static { super.current = box; } }",
    target: 'Holders.current',
  },
  {
    name: 'a nested static-block this member target',
    declared:
      "class Holders { static holder = { current: { viewer: '' } }; static { this.holder.current = box; } }",
    target: 'Holders.holder.current',
  },
  {
    name: 'a static-block alias read through this',
    declared: 'class Holders { static { this.current = box; this.alias = this.current; } }',
    target: 'Holders.alias',
  },
  {
    name: 'a static-block lexical arrow target',
    declared: 'class Holders { static { const set = () => { this.current = box; }; set(); } }',
    target: 'Holders.current',
  },
];

describe('imports retained by assigned member targets', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async ({ declared, target, body, shared = false }) => {
    const changed = body ?? `${target}.viewer = 'private';`;
    const app = await application({
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        'return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
      'viewer-box.ts': "export const box = { viewer: '' };",
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        declared,
        `export function rememberViewer() { ${changed} }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared });
    expect(board?.private !== undefined).toBe(!shared);
  });
});
