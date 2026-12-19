import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'the reported direct comma receiver',
    code: '(audit(), box).viewer = userId;',
    shared: false,
  },
  {
    name: 'the reported comma-initialized alias',
    code: 'const held = (audit(), box); held.viewer = userId;',
    shared: false,
  },
  {
    name: 'the final operand of nested sequences',
    code: 'const held = (audit(), (audit(), box)); held.viewer = userId;',
    shared: false,
  },
  {
    name: 'a member selected after a sequence',
    code: 'const held = (audit(), { current: box }); held.current.viewer = userId;',
    shared: false,
  },
  {
    name: 'a discarded left operand keeps its own explicit write',
    code: "const local = { viewer: '' }; (box.viewer = userId, local).viewer = userId;",
    shared: false,
  },
  {
    name: 'reading the final operand stays shared',
    code: 'void (audit(), box).viewer;',
    shared: true,
  },
  {
    name: 'a discarded import is not the written receiver',
    code: "const local = { viewer: '' }; (box, local).viewer = userId;",
    shared: true,
  },
  {
    name: 'a parameter shadows the imported final operand',
    code: "function install(box: { viewer: string }) { (audit(), box).viewer = userId; } install({ viewer: '' });",
    shared: true,
  },
] as const;

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('sequence holders already select their final operand', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': "export function box() { return 'fixed'; } box.viewer = '';",
      'viewer-store.ts': [
        "import { requireUser } from '@arkorlab/reactive-state/server';",
        "import { box } from '@/viewer-box';",
        "function audit() { return 'audited'; }",
        `export async function rememberViewer() { const userId = (await requireUser()).id; ${item.code} }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export async function GET() { await rememberViewer(); return new Response(); }',
      ].join('\n'),
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        'return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
      'components/sequence-reader.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function SequenceReader() { return <p>{box.viewer}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(compiled.manifest?.components['components/sequence-reader']?.shareable === true).toBe(
      item.shared,
    );

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const route = manifest.routes.find((each) => each.route === '/boards/[projectId]');

    expect(route).toMatchObject({ shared: item.shared });
    expect(route?.private !== undefined).toBe(!item.shared);
    expect(route?.private?.includes('writes between calls') ?? false).toBe(!item.shared);
  });
});
