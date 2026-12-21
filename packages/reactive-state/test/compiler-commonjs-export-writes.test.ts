import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const IMPORT_BOX = "const { box } = require('@/viewer-box');";
const CASES = [
  {
    name: 'a CommonJS whole object retaining an import',
    holder: `${IMPORT_BOX} module.exports = { box };`,
    shared: false,
  },
  {
    name: 'a CommonJS whole imported value',
    holder: `${IMPORT_BOX} module.exports = box;`,
    target: 'holder.viewer',
    shared: false,
  },
  {
    name: 'a named exports property',
    holder: `${IMPORT_BOX} exports.box = box;`,
    shared: false,
  },
  {
    name: 'a module exports property',
    holder: `${IMPORT_BOX} module.exports.box = box;`,
    shared: false,
  },
  {
    name: 'literal bracket export keys',
    holder: `${IMPORT_BOX} module['exports']['box'] = box;`,
    shared: false,
  },
  {
    name: 'a member added after a whole export',
    holder: `${IMPORT_BOX} module.exports = {}; module.exports.box = box;`,
    shared: false,
  },
  {
    name: 'an unknown exported member key',
    holder: `${IMPORT_BOX} const key = process.env['EXPORT_KEY'] ?? 'box'; exports[key] = box;`,
    shared: false,
  },
  {
    name: 'a whole CommonJS namespace re-export',
    holder: "module.exports = require('@/viewer-middle');",
    middle: `${IMPORT_BOX} module.exports = { box };`,
    shared: false,
  },
  {
    name: 'the existing TypeScript export-equals shape',
    holder: `${IMPORT_BOX} export = { box };`,
    shared: false,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('commonjs export holder write origins', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const target = 'target' in item ? item.target : 'holder.box.viewer';
    const written = 'readonly' in item ? `void ${target};` : `${target} = 'private';`;
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'viewer-holder.ts': item.holder,
      ...('middle' in item && { 'viewer-middle.ts': item.middle }),
      'viewer-store.ts': [
        "const holder = require('@/viewer-holder');",
        `export function rememberViewer() { ${written} }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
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
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: item.shared });
    expect(board?.private !== undefined).toBe(!item.shared);
  });
});
