import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, type Application, compiledApp, removed } from './fixtures/application.ts';

/** A selected collection cannot carry guard mutations into its independently initialized envelope. */
const FILE = 'app/boards/[projectId]/middleware.ts';
const CHANGE =
  'const project = await requirePublishedProject(params.projectId); decision.allowed = project.title.length > 0;';

function middleware(before: string, header: string): string {
  return `import type { RouteMiddleware } from '@arkorlab/reactive-state/server';
import { requirePublishedProject } from '@/publication';
export default (async ({ params }, next) => {
  ${before}
  const response = await next();
  response.headers.set('X-Decision', ${header});
  return response;
}) satisfies RouteMiddleware<{ projectId: string }>;
`;
}

describe('collections selected by shared middleware binding patterns', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    for (const app of apps) await removed(app);
    api[Symbol.dispose]();
  });

  async function compile(before: string, header: string) {
    const app = await application({ [FILE]: middleware(before, header) });
    apps.push(app);
    return compiledApp(app, api);
  }

  it.each([
    ['object member', `const { decision } = { decision: { allowed: false } }; ${CHANGE}`],
    ['renamed member', `const { choice: decision } = { choice: { allowed: false } }; ${CHANGE}`],
    [
      'nested member',
      `const { holder: { decision } } = { holder: { decision: { allowed: false } } }; ${CHANGE}`,
    ],
    ['array element', `const [decision] = [{ allowed: false }]; ${CHANGE}`],
    ['written default', `const { decision = { allowed: false } } = {}; ${CHANGE}`],
    [
      'whole alias',
      'const { decision } = { decision: { allowed: false } }; const alias = decision; const project = await requirePublishedProject(params.projectId); alias.allowed = project.title.length > 0;',
    ],
    ['existing direct binding', `const decision = { allowed: false }; ${CHANGE}`],
  ])('refuses a selected mutable collection: %s', async (_label, before) => {
    const compiled = await compile(before, 'String(decision.allowed)');

    expect(compiled.refusals).toHaveLength(1);
    expect(compiled.refusals[0]?.reason).toContain('A constant both the guard and the host read');
  });

  it.each([
    [
      'one-part selected mutation',
      `const { decision } = { decision: { allowed: false } }; ${CHANGE} if (!decision.allowed) return new Response('Denied', { status: 403 });`,
      "'unchanged'",
    ],
    [
      'primitive array selection',
      'const [allowed] = [false]; await requirePublishedProject(params.projectId);',
      'String(allowed)',
    ],
  ])('preserves selected readonly and primitive values: %s', async (_label, before, header) => {
    const compiled = await compile(before, header);

    expect(compiled.refusals).toStrictEqual([]);
  });
});
