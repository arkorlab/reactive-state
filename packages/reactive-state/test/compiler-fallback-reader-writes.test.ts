import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const READER = [
  "import { box } from '@/viewer-box';",
  'export default function Fallback() { return <aside>{box.viewer}</aside>; }',
].join('\n');
const FIXED = 'export default function Fallback() { return <aside>fixed</aside>; }';
const WRITER = [
  "import { box } from '@/viewer-box';",
  "export function GET() { box.viewer = 'private'; return new Response(); }",
].join('\n');
const LAYOUT = [
  "import type { ReactNode } from 'react';",
  'export default function Layout({ children, aside }: { children: ReactNode; aside?: ReactNode }) {',
  '  return <section>{children}{aside}</section>;',
  '}',
].join('\n');

const CASES = [
  { name: 'an ancestor boundary', file: 'app/boards/not-found.tsx', shared: false },
  { name: 'a root boundary', file: 'app/not-found.tsx', shared: false },
  { name: 'an orphan default', file: 'app/unused/@aside/default.tsx', shared: true },
  { name: 'another route default', file: 'app/projects/@aside/default.tsx', shared: true },
  { name: 'an orphan boundary', file: 'app/boards/unused/not-found.tsx', shared: true },
];

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('the fallback readers of a shared route', () => {
  const { apps, compile } = compilerApplications();

  async function boardWith(files: Readonly<Record<string, string>>): Promise<RouteRegistration> {
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'app/api/remember/route.ts': WRITER,
      'app/layout.tsx': LAYOUT.replace(
        '<section>{children}{aside}</section>',
        '<html><body>{children}{aside}</body></html>',
      ),
      'app/boards/layout.tsx': LAYOUT,
      ...files,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');
    if (board === undefined) throw new Error('The compile registered no board route.');
    return board;
  }

  it.each(CASES)('classifies $name', async ({ file, shared }) => {
    const board = await boardWith({
      [file]: READER,
    });

    expect(board.shared).toBe(shared);
    expect(board.private !== undefined).toBe(!shared);
  });

  it('shares a fallback whose singleton is never written', async () => {
    const board = await boardWith({
      'app/api/remember/route.ts': 'export function GET() { return new Response(); }',
      'app/boards/not-found.tsx': READER,
    });

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });

  it('shares a fallback that reads fixed data', async () => {
    const board = await boardWith({ 'app/boards/not-found.tsx': FIXED });

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });
});
