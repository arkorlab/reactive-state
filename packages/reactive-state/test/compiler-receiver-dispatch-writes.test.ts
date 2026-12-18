import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const WRITE = 'remember(id: string) { this.box.viewer = id; }';
const CASES = [
  {
    name: 'a string helper call',
    receiver:
      "export const holder = { box, remember(id: string) { this['save'](id); }, save(id: string) { this.box.viewer = id; } };",
    shared: false,
  },
  {
    name: 'a template helper call',
    receiver:
      'export const holder = { box, remember(id: string) { this[`save`](id); }, save(id: string) { this.box.viewer = id; } };',
    shared: false,
  },
  {
    name: 'an aliased receiver helper',
    receiver:
      "export const holder = { box, remember(id: string) { const self = this; self['save'](id); }, save(id: string) { this.box.viewer = id; } };",
    shared: false,
  },
  {
    name: 'a later spread writer',
    receiver: `const changes = { box, ${WRITE} }; export const holder = { box, remember() {}, ...changes };`,
    shared: false,
  },
  {
    name: 'an inline spread writer',
    receiver: `export const holder = { box, ...{ box, ${WRITE} } };`,
    shared: false,
  },
  {
    name: 'a nested spread writer',
    receiver: `const first = { box, ${WRITE} }; const changes = { ...first }; export const holder = { box, remember() {}, ...changes };`,
    shared: false,
  },
  {
    name: 'a quiet spread method',
    receiver: 'const changes = { remember() {} }; export const holder = { box, ...changes };',
    shared: true,
  },
  {
    name: 'an opaque later spread',
    receiver: `function changes() { return { box, ${WRITE} }; } export const holder = { box, remember() {}, ...changes() };`,
    shared: false,
  },
  {
    name: 'a pattern installed method',
    receiver:
      'export const holder = { box, remember() {} }; ({ next: holder.remember } = { next: function(id: string) { this.box.viewer = id; } });',
    shared: false,
  },
  {
    name: 'an array pattern installed method',
    receiver:
      'export const holder = { box, remember() {} }; [holder.remember] = [function(id: string) { this.box.viewer = id; }];',
    shared: false,
  },
  {
    name: 'an unknown selected nested receiver',
    receiver: `export const holder = { current: { box, remember() {} } }; const key: string = 'next'; ({ [key]: holder.current } = { next: { box, ${WRITE} } });`,
    called: 'holder.current.remember',
    shared: false,
  },
  {
    name: 'a reordered selected nested receiver',
    receiver: `export const holder = { current: { box, remember() {} } }; const sources = [{ box, remember() {} }, { box, ${WRITE} }]; sources.reverse(); [holder.current] = sources;`,
    called: 'holder.current.remember',
    shared: false,
  },
];

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('source receiver dispatch through literal keys and spreads', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('traces $name', async ({ receiver, shared, called = 'holder.remember' }) => {
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'holder.ts': ["import { box } from '@/viewer-box';", receiver].join('\n'),
      'app/api/remember/route.ts': [
        "import { holder } from '@/holder';",
        `export function GET() { ${called}('private'); return new Response(); }`,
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

    expect(board).toMatchObject({ shared });
    expect(board?.private !== undefined).toBe(!shared);
  });
});
