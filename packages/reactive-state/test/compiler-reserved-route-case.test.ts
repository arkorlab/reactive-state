/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- The template literal is compiled JSX source. */
import { rm } from 'node:fs/promises';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import { application, type Application, compiledApp, removed } from './fixtures/application.ts';

/** Default case-insensitive delivery rewrites must not take the compiler's reserved endpoint. */
const PAGE = `import Board from '@/components/public-board.reactive';
export default async function Page({ params }: { params: Promise<{ namespace: string }> }) {
  const { namespace } = await params;
  return <Board projectId={namespace} />;
}
`;
const HANDLER = "export function GET() { return new Response('ordinary'); }";
const GUARD = `import { requireUser, type RouteMiddleware } from '@arkorlab/reactive-state/server';
export default (async (_context, next) => { await requireUser(); return next(); }) satisfies RouteMiddleware;
`;

const CASES = [
  {
    what: 'a page below an uppercase reserved prefix',
    directory: 'API/[namespace]/feed',
    name: 'page.tsx',
    refused: true,
  },
  {
    what: 'a handler below an uppercase reserved prefix',
    directory: 'API/[namespace]/feed',
    name: 'route.ts',
    refused: true,
  },
  {
    what: 'the existing lowercase reserved prefix',
    directory: 'api/[namespace]/feed',
    name: 'route.ts',
    refused: true,
  },
  {
    what: 'an unrelated static namespace',
    directory: 'API/trpc/[namespace]',
    name: 'route.ts',
    refused: false,
  },
  {
    what: 'a fully dynamic prefix kept off the reserved endpoint',
    directory: '[section]/[namespace]/feed',
    name: 'route.ts',
    refused: false,
  },
] as const;

describe('reserved segments under delivery rewrite case matching', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map((app) => removed(app)));
  });

  it.each(CASES)('classifies $what', async ({ directory, name, refused }) => {
    const app = await application({
      [`app/${directory}/${name}`]: name === 'page.tsx' ? PAGE : HANDLER,
      'app/middleware.ts': GUARD,
    });
    apps.push(app);
    await rm(path.join(app.appDir, 'boards'), { recursive: true });
    const compiled = compiledApp(app, api);
    const collisions = compiled.refusals.filter((entry) =>
      entry.reason.includes('may be served at a path under `/api/reactive-state/`'),
    );

    expect(collisions).toHaveLength(refused ? 1 : 0);
    expect(compiled.refusals).toHaveLength(refused ? 1 : 0);
  });
});
