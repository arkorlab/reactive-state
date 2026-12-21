import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'a function call whose result is discarded',
    declaration: "function dormant() { box.viewer = 'private'; }",
    use: 'void dormant();',
    shared: false,
  },
  {
    name: 'a function handed to another local binding',
    declaration: "function dormant() { box.viewer = 'private'; }",
    use: 'const run = dormant; run();',
    shared: false,
  },
  {
    name: 'an exported function whose local value is discarded',
    declaration: "export function dormant() { box.viewer = 'private'; }",
    use: 'void dormant;',
    shared: false,
  },
  {
    name: 'a function selected as an unknown conditional value',
    declaration: "function dormant() { box.viewer = 'private'; }",
    use: "void (request.method === 'GET' ? dormant : () => {});",
    shared: false,
  },
  {
    name: 'a function handed into an object',
    declaration: "function dormant() { box.viewer = 'private'; }",
    use: 'const holder = { dormant }; void holder;',
    shared: false,
  },
] as const;

describe('provably discarded local writer functions', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async ({ declaration, use, shared }) => {
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'app/api/remember/route.ts': [
        "import { box } from '@/viewer-box';",
        declaration,
        'export function GET(request: Request) {',
        use,
        'return new Response();',
        '}',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        'return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared });
  });
});
