import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const IMPORT_BOX = "const { box } = require('@/viewer-box');";
const OWN_BOX = "exports.box = { viewer: '' };";
const CASES = [
  {
    name: 'read-only namespace publication remains shared',
    holder: `${IMPORT_BOX} namespace Publish { module.exports = { box }; }`,
    readonly: true,
    shared: true,
  },
  {
    name: 'namespace own exports binding stays local',
    holder: `${IMPORT_BOX} ${OWN_BOX} namespace Publish { const exports = {} as { box?: typeof box }; exports.box = box; }`,
    shared: true,
  },
  {
    name: 'namespace own module binding stays local',
    holder: `${IMPORT_BOX} ${OWN_BOX} namespace Publish { const module = { exports: {} }; module.exports = { box }; }`,
    shared: true,
  },
  {
    name: 'namespace own native name retains its ordinary method',
    holder: `${IMPORT_BOX} ${OWN_BOX} namespace Publish { const Object = { assign(...args: unknown[]) {} }; Object.assign(exports, { box }); }`,
    shared: true,
  },
  {
    name: 'uncalled namespace function stays deferred',
    holder: `${IMPORT_BOX} ${OWN_BOX} namespace Publish { export function install() { exports.box = box; } }`,
    shared: true,
  },
  {
    name: 'ambient namespace retains only its declared types',
    holder: `${IMPORT_BOX} ${OWN_BOX} declare namespace Publish { const retained: typeof box; }`,
    shared: true,
  },
  {
    name: 'nested ambient namespace retains only declared types',
    holder: `${IMPORT_BOX} ${OWN_BOX} declare namespace Publish { namespace Nested { const retained: typeof box; } }`,
    shared: true,
  },
  {
    name: 'external module declaration retains only its declared types',
    holder: `${IMPORT_BOX} ${OWN_BOX} declare module 'external-holder' { export const retained: typeof box; }`,
    shared: true,
  },
  {
    name: 'type-only namespace contributes no runtime publication',
    holder: `${IMPORT_BOX} ${OWN_BOX} namespace Publish { export type Retained = typeof box; }`,
    shared: true,
  },
  {
    name: 'declaration file contributes no runtime publication',
    holder: [
      "import type { box } from '@/viewer-box';",
      'declare namespace Publish { const retained: typeof box; }',
      'declare const holder: { box: { viewer: string } };',
      'export = holder;',
    ].join('\n'),
    declaration: true,
    shared: true,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('commonjs runtime namespace publications preserve imported callable origins', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const operation =
      'readonly' in item ? 'void holder.box.viewer;' : "holder.box.viewer = 'private';";
    const holderFile = 'declaration' in item ? 'viewer-holder.d.ts' : 'viewer-holder.ts';
    const app = await application({
      'viewer-box.ts': "export function box() { return 'fixed'; } box.viewer = '';",
      [holderFile]: item.holder,
      'viewer-store.ts': [
        "const holder = require('@/viewer-holder');",
        `export function rememberViewer() { ${operation} }`,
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
