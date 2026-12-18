import { describe, expect, it } from 'vitest';

import { application } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const GUARD = `import { requireUser, type RouteMiddleware } from '@arkorlab/reactive-state/server';
export default (async (_context, next) => { await requireUser(); return next(); }) satisfies RouteMiddleware;
`;
const ROOT = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  'export default function Panel({ projectId }: { projectId: string }) {',
  '  const [selected, setSelected] = useReactiveState<string>(projectId);',
  "  return <button onClick={() => setSelected('next')}>{selected}</button>;",
  '}',
  '',
].join('\n');
const DEFAULT = `import Panel from '@/components/slot-panel.reactive';
export default function Default() { return <Panel projectId="p1" />; }
`;
const OWN_PAGE = [
  "import Panel from '@/components/slot-panel.reactive';",
  'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
  '  const { projectId } = await params;',
  '  return <Panel projectId={projectId} />;',
  '}',
  '',
].join('\n');
const LAYOUT = [
  "import type { ReactNode } from 'react';",
  'export default function Layout({ children, panel }: { children: ReactNode; panel: ReactNode }) {',
  '  return <main>{children}{panel}</main>;',
  '}',
  '',
].join('\n');
const FILE = 'app/secure/@panel/default.tsx';

/** A stable part of each refusal a row may expect, by its kind. */
const REFUSALS = {
  /** The guard association check: a root rendered without its guard, or under two chains. */
  association:
    /the guard would be left out where the root renders|rendered under two chains of route middleware/u,
  /** The unsupported-slot rule: a file under route middleware that no route places. */
  placement: /no rewrite places it exactly/u,
} as const;

interface Case {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  readonly guarded?: false;
  readonly refused: boolean;
  /** The kind of the refusal, where it is not the guard association's. */
  readonly kind?: keyof typeof REFUSALS;
  /** Where the refusal is, where it is not `FILE`. */
  readonly at?: string;
  /**
   * Refused by main's conservative policy (7c844cfe5), which refuses a slot default under route
   * middleware by the unsupported-slot rule (`placement`) wherever the association check has not
   * refused it first; compiler-route-parallel-default-roots pins the same shapes refused
   * (`same-chain-registered-default`, `guarded-type-only-slot-default`,
   * `guarded-plain-slot-default`). A default-only slot's own wrapper is refused first, by the
   * association check, which counts it around the default, though Next.js loads the default alone.
   */
  readonly conservativeUnsupportedSlotPolicy?: true;
}

const CASES: readonly Case[] = [
  {
    name: 'active server default renders an unregistered root',
    files: { [FILE]: DEFAULT },
    refused: true,
  },
  {
    name: 'active server default reaches a root through a local wrapper',
    files: {
      [FILE]: "import PanelFrame from '@/controls/slot-panel-frame'; export default PanelFrame;",
      'controls/slot-panel-frame.tsx': DEFAULT,
    },
    refused: true,
  },
  {
    name: 'active default renders a root owned by another middleware chain',
    files: { [FILE]: DEFAULT, 'app/elsewhere/[projectId]/page.tsx': OWN_PAGE },
    refused: true,
  },
  {
    name: 'unguarded active default retains its existing behavior',
    files: { [FILE]: DEFAULT },
    guarded: false,
    refused: false,
  },
  {
    name: 'active default root is registered under the same chain',
    files: {
      [FILE]: DEFAULT,
      'app/middleware.ts': GUARD,
      'app/registered/[projectId]/page.tsx': OWN_PAGE,
    },
    guarded: false,
    refused: true,
    kind: 'placement',
    conservativeUnsupportedSlotPolicy: true,
  },
  {
    name: 'default-only slot wrapper renders an unregistered root',
    files: {
      [FILE]: 'export default function Default() { return null; }',
      'app/secure/@panel/layout.tsx': DEFAULT,
    },
    refused: true,
    at: 'app/secure/@panel/layout.tsx',
    conservativeUnsupportedSlotPolicy: true,
  },
  {
    name: 'an orphan slot default runs nowhere',
    files: { 'app/unused/@panel/default.tsx': DEFAULT },
    refused: false,
  },
  {
    name: 'active default imports only its root type',
    files: {
      [FILE]: `import type Panel from '@/components/slot-panel.reactive';
export default function Default(_props: { preview?: Parameters<typeof Panel>[0] }) { return <p>ordinary</p>; }
`,
    },
    refused: true,
    kind: 'placement',
    conservativeUnsupportedSlotPolicy: true,
  },
  {
    name: 'active default reads its root in the browser only',
    files: {
      [FILE]: `'use client';
import { useEffect } from 'react';
import Panel from '@/components/slot-panel.reactive';
export default function Default() { useEffect(() => { void Panel; }, []); return <p>ordinary</p>; }
`,
    },
    refused: true,
    kind: 'placement',
    conservativeUnsupportedSlotPolicy: true,
  },
];

describe('guard association of active server slot defaults', () => {
  const { apps, compile } = compilerApplications();

  async function compileCase(row: Case) {
    const app = await application({
      'components/slot-panel.reactive.tsx': ROOT,
      'app/secure/page.tsx': 'export default function Page() { return <p>ordinary page</p>; }',
      'app/secure/layout.tsx': LAYOUT,
      ...(row.guarded !== false && { 'app/secure/middleware.ts': GUARD }),
      ...row.files,
    });
    apps.push(app);
    return compile(app);
  }

  it.each(CASES.filter((row) => row.refused))('refuses $name', async (row) => {
    const compiled = await compileCase(row);

    expect(compiled.refusals).toHaveLength(1);
    expect(compiled.refusals[0]?.fileName).toBe(row.at ?? FILE);
    expect(compiled.refusals[0]?.reason).toMatch(REFUSALS[row.kind ?? 'association']);
  });

  it.each(CASES.filter((row) => !row.refused))('preserves $name', async (row) => {
    expect((await compileCase(row)).refusals).toStrictEqual([]);
  });
});
