import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const IMPORT_BOX = "const { box } = require('@/viewer-box');";
const OWN_BOX = "exports.box = { viewer: '' };";
const CASES = [
  {
    name: 'read-only logical export use',
    holder: `${IMPORT_BOX} exports.box ??= box;`,
    readonly: true,
    shared: true,
  },
  {
    name: 'unrelated logical export member',
    holder: `${IMPORT_BOX} ${OWN_BOX} exports.other ??= box;`,
    shared: true,
  },
  {
    name: 'lexically shadowed exports publication',
    holder: [
      "const { box: importedBox } = require('@/viewer-box');",
      'const exports = {} as { box?: typeof importedBox }; exports.box ??= importedBox;',
      "export const box = { viewer: '' };",
    ].join('\n'),
    shared: true,
  },
  {
    name: 'lexically shadowed module publication',
    holder: [
      "const { box: importedBox } = require('@/viewer-box');",
      'const module = { exports: null as unknown }; module.exports ||= { box: importedBox };',
      "export const box = { viewer: '' };",
    ].join('\n'),
    shared: true,
  },
  {
    name: 'lazy instance field remains uncalled',
    holder: `${IMPORT_BOX} ${OWN_BOX} class Install { current = (exports.box = box); }`,
    shared: true,
  },
  {
    name: 'lazy static method remains uncalled',
    holder: `${IMPORT_BOX} ${OWN_BOX} class Install { static install() { exports.box = box; } }`,
    shared: true,
  },
  {
    name: 'lazy instance method remains uncalled',
    holder: `${IMPORT_BOX} ${OWN_BOX} class Install { install() { exports.box = box; } }`,
    shared: true,
  },
  {
    name: 'static callback remains uncalled',
    holder: `${IMPORT_BOX} ${OWN_BOX} class Install { static install = () => { exports.box = box; }; }`,
    shared: true,
  },
  {
    name: 'static block exports shadow stays local',
    holder: [
      "const { box: importedBox } = require('@/viewer-box');",
      'class Install { static { const exports = {} as { box?: typeof importedBox }; exports.box = importedBox; } }',
      "export const box = { viewer: '' };",
    ].join('\n'),
    shared: true,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('commonjs initialization preserves imported callable origins', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const operation =
      'readonly' in item ? 'void holder.box.viewer;' : "holder.box.viewer = 'private';";
    const app = await application({
      'viewer-box.ts': "export function box() { return 'fixed'; } box.viewer = '';",
      'viewer-holder.ts': item.holder,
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
