import { describe, expect, it } from 'vitest';

import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('compiled generation claim eligibility', () => {
  const { apps, compile } = compilerApplications();

  it('emits explicit false only for a proved unshared registered root', async () => {
    const app = await application({
      'components/session-panel.reactive.tsx': [
        "import { currentUser } from '@arkorlab/reactive-state/server';",
        'export default async function SessionPanel({ projectId }: { projectId: string }) {',
        '  const viewer = await currentUser();',
        '  return <p>{viewer?.id ?? ""}:{projectId}</p>;',
        '}',
      ].join('\n'),
      'app/unshared/[projectId]/page.tsx': [
        "import SessionPanel from '@/components/session-panel.reactive';",
        'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
        '  const { projectId } = await params;',
        '  return <SessionPanel projectId={projectId} />;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(
      compiled.manifest?.routes.find((route) => route.route === '/unshared/[projectId]'),
    ).toMatchObject({ shared: false });
    expect(output(compiled, app, 'components/session-panel.root.tsx')).toMatch(
      /sharedRoute:\s*false/u,
    );
  });

  it('leaves a proved shared root eligible for its signed generation', async () => {
    const app = await application();
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(
      compiled.manifest?.routes.find((route) => route.route === '/boards/[projectId]'),
    ).toMatchObject({ shared: true });
    expect(output(compiled, app, 'components/public-board.root.tsx')).not.toMatch(
      /sharedRoute:\s*false/u,
    );
  });
});
