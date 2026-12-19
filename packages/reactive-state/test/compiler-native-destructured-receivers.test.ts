import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A destructured receiver is the selected value, not the initializer's unrelated own methods. */
const CASES = [
  {
    name: 'an array selected by object destructuring keeps its native push',
    declaration: 'const { list } = { list: shared, push() {} };',
    operation: "list.push('private');",
    shared: false,
  },
  {
    name: 'a renamed selected array keeps its native push',
    declaration: 'const { value: list } = { value: shared, push() {} };',
    operation: "list.push('private');",
    shared: false,
  },
  {
    name: 'an ordinary direct const alias remains a native array',
    declaration: 'const list = shared;',
    operation: "list.push('private');",
    shared: false,
  },
  {
    name: 'a direct literal with its own quiet push stays quiet',
    declaration: 'const list = { shared, push(_value: string) {} };',
    operation: "list.push('private');",
    shared: true,
  },
  {
    name: 'a read of a destructured array stays quiet',
    declaration: 'const { list } = { list: shared, push() {} };',
    operation: 'void list.length;',
    shared: true,
  },
  {
    name: 'a separate lexical receiver does not write the selected array',
    declaration: 'const { list } = { list: shared, push() {} };',
    operation: "const list = { push(_value: string) {} }; list.push('private');",
    shared: true,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('native mutators on destructured receiver bindings', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async ({ declaration, operation, shared }) => {
    const app = await application({
      'viewer-list.ts': 'export const shared: string[] = [];',
      'app/api/remember/route.ts': [
        "import { shared } from '@/viewer-list';",
        declaration,
        `export function GET() { ${operation} return new Response(); }`,
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { shared } from '@/viewer-list';",
        'export default function Layout({children}: {children: ReactNode}) {',
        "return <section data-viewer={shared.join(',')}>{children}</section>;",
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared });
  });
});
