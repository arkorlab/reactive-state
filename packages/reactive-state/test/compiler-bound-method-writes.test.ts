import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'an invoked bound imported method',
    writes: "const remember = box.remember.bind(box); remember('private');",
    shared: false,
  },
  {
    name: 'an invoked bracket-bound imported method',
    writes: "const remember = box['remember']['bind'](box); remember('private');",
    shared: false,
  },
  {
    name: 'an imported function bound to the receiver',
    writes: "const bound = remember.bind(box); bound('private');",
    shared: false,
  },
  {
    name: 'a local function bound to the receiver',
    setup: 'function local(this: {viewer: string}, id: string) { this.viewer = id; }',
    writes: "const bound = local.bind(box); bound('private');",
    shared: false,
  },
  {
    name: 'a prebound source argument',
    writes: "const bound = box.remember.bind(box, 'private'); bound();",
    shared: false,
  },
  {
    name: 'a known spread bound receiver',
    writes:
      "const args = [box, 'private'] as const; const bound = box.remember.bind(...args); bound();",
    shared: false,
  },
  {
    name: 'a possible receiver after an unknown spread',
    writes:
      "const args = [] as unknown[]; const bound = box.remember.bind(...args, box, 'private'); bound();",
    shared: false,
  },
  {
    name: 'a bound method applied to another retained receiver',
    writes: "const bound = box.remember.bind(other); bound('private');",
    reader: 'other',
    shared: false,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('native bound source method receiver writes', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('traces $name', async (item) => {
    const setup = 'setup' in item ? item.setup : '';
    const reader = 'reader' in item ? item.reader : 'box';
    const app = await application({
      'viewer-box.ts': [
        'export const box = {',
        "  viewer: '',",
        '  remember(id: string) { this.viewer = id; },',
        '  quiet(_id: string) {},',
        '  *generate(id: string) { this.viewer = id; yield id; },',
        '};',
      ].join('\n'),
      'viewer-other.ts': "export const other = { viewer: '' };",
      'viewer-mutator.ts':
        'export function remember(this: {viewer: string}, id: string) { this.viewer = id; }',
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        "import { other } from '@/viewer-other';",
        "import { remember } from '@/viewer-mutator';",
        setup,
        `export function rememberViewer() { ${item.writes} }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        `import { ${reader} } from '@/viewer-${reader}';`,
        'export default function Layout({children}: {children: ReactNode}) {',
        `  const shown = ${reader}.viewer;`,
        '  return <section data-viewer={shown}>{children}</section>;',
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
