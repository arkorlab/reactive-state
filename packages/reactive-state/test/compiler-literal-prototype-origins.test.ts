import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'a literal prototype retaining an imported object',
    declared: 'const holders = { __proto__: { box } };',
    write: "holders.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a quoted prototype setter',
    declared: "const holders = { '__proto__': { box } };",
    write: "holders.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a named literal prototype',
    declared: 'const base = { box }; const holders = { __proto__: base };',
    write: "holders.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'nested literal prototype links',
    declared: 'const holders = { __proto__: { __proto__: { box } } };',
    write: "holders.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'an alias of a literal holder',
    declared: 'const holders = { __proto__: { box } }; const current = holders;',
    write: "current.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a destructured inherited reference',
    declared: 'const holders = { __proto__: { box } }; const { box: current } = holders;',
    write: "current.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a computed __proto__ data property',
    declared: "const holders = { ['__proto__']: { box } };",
    write: "holders.__proto__.box.viewer = 'private';",
    shared: false,
  },
  {
    name: 'a shorthand __proto__ data property',
    declared: 'const __proto__ = { box }; const holders = { __proto__ };',
    write: "holders.__proto__.box.viewer = 'private';",
    shared: false,
  },
] as const;

describe('import origins inherited through literal prototypes', () => {
  const { apps, compile } = compilerApplications();

  async function boardWith(writer: string, extra: Readonly<Record<string, string>> = {}) {
    const app = await application({
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
      'viewer-box.ts': "export const box = { viewer: '' };",
      'viewer-store.ts': writer,
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
      ].join('\n'),
      ...extra,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    if (board === undefined) throw new Error('No board route was registered.');
    return board;
  }

  it.each(CASES)('$name', async ({ declared, write, shared }) => {
    const board = await boardWith(
      [
        "import { box } from '@/viewer-box';",
        declared,
        `export function rememberViewer() { ${write} }`,
      ].join('\n'),
    );

    expect(board).toMatchObject({ shared });
    expect(board.private !== undefined).toBe(!shared);
  });
});
