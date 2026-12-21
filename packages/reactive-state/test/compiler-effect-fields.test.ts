import { describe, expect, it } from 'vitest';

import { application, output, refusalOf, source } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('a field read by a React effect', () => {
  const { apps, compile } = compilerApplications();

  async function row(effect: string) {
    const file = 'components/todo-row.reactive.tsx';
    const original = await source(file);
    const changed = original
      .replace('const [title]', 'const [title, setTitle]')
      .replace('  return (', () => `  useEffect(() => { ${effect} }, [title]);\n  return (`);
    const app = await application({ [file]: `import { useEffect } from 'react';\n${changed}` });
    apps.push(app);
    return { app, build: compile(app) };
  }

  it('keeps access checks on the authority and reads the live title in the browser', async () => {
    const { app, build } = await row('document.title = title;');

    expect(build.refusals).toStrictEqual([]);

    const server = output(build, app, 'components/todo-row.authority.mts');

    expect(server).toContain('await assertCanReadTodo(user, projectId, id)');
    expect(server).not.toContain('useEffect');

    const client = output(build, app, 'components/todo-row.client.tsx');

    expect(client).toContain('useEffect(() => { document.title = title; }, [title]);');
    expect(client).not.toContain('assertCanReadTodo');
  });

  it('refuses an automatic field write after a commit', async () => {
    const { build } = await row('setTitle("new");');

    expect(refusalOf(build).reason).toContain('The setter is called from the handler');
  });
});
