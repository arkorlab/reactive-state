import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly declared?: string;
  readonly parameters?: string;
  readonly body: string;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'a function var with a later imported initializer',
    body: "var current = { viewer: '' }; var current = box; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a module var with a later imported initializer',
    declared: "var current = { viewer: '' }; var current = box;",
    body: "current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a var redeclared inside an ordinary block',
    body: "var current = { viewer: '' }; { var current = box; } current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a classic for initializer redeclaring a var',
    body: "var current = { viewer: '' }; for (var current = box; false;) {} current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a parameter redeclared by multiple vars',
    parameters: 'current',
    body: "var current; var current = box; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an imported parameter default copied to a body var',
    parameters: 'current = box',
    body: "var current; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an object-pattern var redeclaration',
    body: "var current; var { box: current } = { box }; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an array-pattern var redeclaration',
    body: "var current; var [current] = [box]; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a var redeclaration binding default',
    body: "var current; var { missing: current = box } = {}; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an alias of a redeclared var',
    body: "var current; var current = box; const held = current; held.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a redeclared var that is only read',
    body: 'var current; var current = box; return current.viewer;',
    shared: true,
  },
  {
    name: 'vars in another function with the same name',
    declared: 'var current = box;',
    body: "function local() { var current = { viewer: '' }; var current = { viewer: '' }; current.viewer = 'private'; } local();",
    shared: true,
  },
  {
    name: 'a block-scoped local shadow',
    declared: 'var current = box;',
    body: "{ let current = { viewer: '' }; current.viewer = 'private'; }",
    shared: true,
  },
  {
    name: 'an ordinary imported parameter default',
    parameters: 'current = box',
    body: "current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a first var initializer redeclaring a parameter',
    parameters: 'current',
    body: "var current = box; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an uninitialized redeclaration retaining the first import',
    body: "var current = box; var current; current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'only fresh values in repeated var declarations',
    body: "var current = { viewer: '' }; var current = { viewer: '' }; current.viewer = 'private';",
    shared: true,
  },
];

describe('import origins assigned by var redeclaration initializers', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async ({ body, declared = '', parameters = '', shared }) => {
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
        `export function rememberViewer(${parameters}) { ${body} }`,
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
