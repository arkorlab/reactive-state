import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const SAVE = 'save(id: string) { this.box.viewer = id; }';

/**
 * What `remember` runs, the holder's `save`, the module the layout reads, and whether the board
 * stays shared.
 */
interface Case {
  readonly name: string;
  readonly delegate: string;
  /** The holder's `save`, where it is not `SAVE`. */
  readonly save?: string;
  /** The module the layout reads, where it is not `box`. */
  readonly reader?: string;
  readonly shared: boolean;
}

const CASES: readonly Case[] = [
  { name: 'a sibling borrowed through call', delegate: 'this.save.call(this, id);', shared: false },
  {
    name: 'a sibling borrowed through apply',
    delegate: 'this.save.apply(this, [id]);',
    shared: false,
  },
  {
    name: 'a sibling borrowed through Reflect.apply',
    delegate: 'Reflect.apply(this.save, this, [id]);',
    shared: false,
  },
  {
    name: 'a sibling invoked through a named bind wrapper',
    delegate: 'const save = this.save.bind(this); save(id);',
    shared: false,
  },
  {
    name: 'a sibling invoked through an immediate bind wrapper',
    delegate: 'this.save.bind(this)(id);',
    shared: false,
  },
  { name: 'an existing direct sibling call', delegate: 'this.save(id);', shared: false },
  {
    name: 'a different retained receiver is written',
    delegate: 'this.save.call({ box: other }, id);',
    reader: 'other',
    shared: false,
  },
];

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('native wrappers between receiver methods', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const reader = 'reader' in item ? item.reader : 'box';
    const save = 'save' in item ? item.save : SAVE;
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'viewer-other.ts': "export const other = { viewer: '' };",
      'viewer-holder.ts': [
        "import { box } from '@/viewer-box';",
        "import { other } from '@/viewer-other';",
        'export const holder = {',
        '  box,',
        `  remember(id: string) { ${item.delegate} },`,
        `  ${save},`,
        '};',
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { holder } from '@/viewer-holder';",
        "export function GET() { holder.remember('private'); return new Response(); }",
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
  });
});
