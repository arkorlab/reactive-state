import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const GUARD = `import { requireUser, type RouteMiddleware } from '@arkorlab/reactive-state/server';
export default (async (_context, next) => { await requireUser(); return await next(); }) satisfies RouteMiddleware;
`;
const SIDE_ROOT = `import { useReactiveState } from '@arkorlab/reactive-state';
export default function Sidebar({ projectId }: { projectId: string }) {
  const [selected, setSelected] = useReactiveState<string>(projectId);
  return <section><button onClick={() => setSelected('next')}>{String(selected)}</button></section>;
}
`;
const FRAME = `import Sidebar from '@/components/sidebar.reactive';
export default function SidebarFrame() { return <Sidebar projectId="p1" />; }
`;
const FALLBACK = `import Sidebar from '@/components/sidebar.reactive';
export default function Missing() { return <Sidebar projectId="p1" />; }
`;
const OWN_PAGE = [
  "import Sidebar from '@/components/sidebar.reactive';",
  'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
  '  const { projectId } = await params;',
  '  return <Sidebar projectId={projectId} />;',
  '}',
  '',
].join('\n');

/** The direct root stays registered while an ordinary sibling component reaches another root. */
const PAGE = [
  "import PublicBoard from '@/components/public-board.reactive';",
  "import SidebarFrame from '@/controls/sidebar-frame';",
  'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
  '  const { projectId } = await params;',
  '  return <><PublicBoard projectId={projectId} /><SidebarFrame /></>;',
  '}',
  '',
].join('\n');

interface Case {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  readonly at?: string;
  readonly guarded?: false;
}

const REFUSALS: readonly Case[] = [
  {
    name: 'registered page additional indirect root',
    files: { 'app/boards/[projectId]/page.tsx': PAGE },
    at: 'app/boards/[projectId]/page.tsx',
  },
  {
    name: 'registered page additional barrel root',
    files: {
      'app/boards/[projectId]/page.tsx': PAGE,
      'controls/sidebar-frame.tsx': "export { default } from '@/controls/sidebar-inner';",
      'controls/sidebar-inner.tsx': FRAME,
    },
    at: 'app/boards/[projectId]/page.tsx',
  },
  {
    name: 'segment not-found root',
    files: { 'app/boards/[projectId]/not-found.tsx': FALLBACK },
    at: 'app/boards/[projectId]/not-found.tsx',
  },
  {
    name: 'ancestor not-found root',
    files: { 'app/boards/not-found.tsx': FALLBACK },
    at: 'app/boards/not-found.tsx',
  },
  {
    name: 'indirect not-found root',
    files: {
      'app/boards/[projectId]/not-found.tsx':
        "import SidebarFrame from '@/controls/sidebar-frame'; export default SidebarFrame;",
    },
    at: 'app/boards/[projectId]/not-found.tsx',
  },
  {
    name: 'additional root under another registered chain',
    files: {
      'app/boards/[projectId]/page.tsx': PAGE,
      'app/sidebar/[projectId]/page.tsx': OWN_PAGE,
    },
    at: 'app/boards/[projectId]/page.tsx',
  },
];

const PINS: readonly Case[] = [
  { name: 'canonical guarded page', files: {} },
  {
    name: 'unguarded additional page root',
    files: { 'app/boards/[projectId]/page.tsx': PAGE },
    guarded: false,
  },
  {
    name: 'additional root registered under the same chain',
    files: {
      'app/boards/[projectId]/page.tsx': PAGE,
      'app/boards/sidebar/[projectId]/page.tsx': OWN_PAGE,
    },
  },
  {
    name: 'ordinary wrapper reads the root as a type alone',
    files: {
      'app/boards/[projectId]/page.tsx': PAGE,
      'controls/sidebar-frame.tsx': `import type Sidebar from '@/components/sidebar.reactive';
export default function SidebarFrame(_props: { preview?: Parameters<typeof Sidebar>[0] }) { return <p>ordinary</p>; }
`,
    },
  },
  {
    name: 'unguarded not-found root',
    files: { 'app/boards/[projectId]/not-found.tsx': FALLBACK },
    guarded: false,
  },
  {
    name: 'orphan not-found root',
    files: { 'app/boards/unused/not-found.tsx': FALLBACK },
  },
  {
    name: 'private-folder not-found root',
    files: { 'app/boards/_private/not-found.tsx': FALLBACK },
  },
  {
    name: 'handler-only not-found root',
    files: {
      'app/service/middleware.ts': GUARD,
      'app/service/route.ts': 'export function GET() { return new Response(); }',
      'app/service/not-found.tsx': FALLBACK,
    },
  },
  {
    name: 'not-found root already registered under the same chain',
    files: {
      'app/boards/[projectId]/not-found.tsx': FALLBACK,
      'app/boards/sidebar/[projectId]/page.tsx': OWN_PAGE,
    },
  },
  {
    name: 'global not-found bypasses the guarded page tree',
    files: {
      'app/global-not-found.tsx': `import Sidebar from '@/components/sidebar.reactive';
export default function GlobalMissing() { return <html lang="en"><body><Sidebar projectId="p1" /></body></html>; }
`,
    },
  },
];

describe('guard association for every rendered page and fallback root', () => {
  const { apps, compile } = compilerApplications();

  async function compileCase(item: Case) {
    const app = await application({
      'components/sidebar.reactive.tsx': SIDE_ROOT,
      'controls/sidebar-frame.tsx': FRAME,
      ...(item.guarded !== false && { 'app/boards/middleware.ts': GUARD }),
      ...item.files,
    });
    apps.push(app);
    return compile(app);
  }

  it.each(REFUSALS)('refuses $name', async (item) => {
    const compiled = await compileCase(item);

    expect(compiled.refusals).toHaveLength(1);
    expect(compiled.refusals[0]?.fileName).toBe(item.at);
    expect(compiled.refusals[0]?.reason).toMatch(
      /the guard would be left out where the root renders|rendered under two chains of route middleware/u,
    );
  });

  it.each(PINS)('preserves $name', async (item) => {
    expect((await compileCase(item)).refusals).toStrictEqual([]);
  });
});
