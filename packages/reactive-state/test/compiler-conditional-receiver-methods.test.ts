import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const WRITER = "class Box { viewer = ''; remember(id: string) { this.viewer = id; } }";
const LITERAL = "{ viewer: '', remember(id: string) { this.viewer = id; } }";
const CASES = [
  {
    name: 'conditional source class instances',
    source: `${WRITER} export const box = true ? new Box() : new Box();`,
    shared: false,
  },
  {
    name: 'conditional source object methods',
    source: `export const box = true ? ${LITERAL} : ${LITERAL};`,
    shared: false,
  },
  {
    name: 'conditional imported class instances',
    source: "import { Box } from '@/box-class'; export const box = true ? new Box() : new Box();",
    shared: false,
  },
  {
    name: 'conditional nested selected receiver',
    source: `${WRITER} export const box = { selected: true ? new Box() : new Box() };`,
    selected: 'box.selected',
    shared: false,
  },
  {
    name: 'direct source class remains a write',
    source: `${WRITER} export const box = new Box();`,
    shared: false,
  },
  {
    name: 'direct source object remains a write',
    source: `export const box = ${LITERAL};`,
    shared: false,
  },
] as const;

/** Source conditional receiver candidates keep method bodies without inferring returned holders. */
describe('conditional source receiver methods', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const selected = 'selected' in item ? item.selected : 'box';
    const call = 'read' in item ? `void ${selected}.viewer` : `${selected}.remember('private')`;
    const app = await application({
      'box-class.ts': `export ${WRITER}`,
      'viewer-box.ts': item.source,
      'viewer-store.ts': `import { box } from '@/viewer-box'; export function rememberViewer() { ${call}; }`,
      'app/api/remember/route.ts':
        "import { rememberViewer } from '@/viewer-store'; export function GET() { rememberViewer(); return new Response(); }",
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; ",
        'export default function Layout({children}: {children: ReactNode}) { return <section data-viewer={',
        `${selected}.viewer}`,
        '>{children}</section>; }',
      ].join(''),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: item.shared });
    expect(board?.private !== undefined).toBe(!item.shared);
  });
});
