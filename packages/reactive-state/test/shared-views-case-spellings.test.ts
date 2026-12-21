import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import type { AuthorityEngine } from '../src/authority/engine.ts';
import { paramsOfPath } from '../src/authority/route-registry.ts';
import { type ComponentProgram, PROTOCOL_VERSION } from '../src/program.ts';
import {
  GENERATION_HEADER,
  type MiddlewareProgram,
  type RouteParams,
  type RouteRegistration,
} from '../src/routing.ts';
import { forbidden } from '../src/server/index.ts';
import { UNREAD_BACK_ENDS, type UnreadBackEnd } from './support/back-ends.ts';

const BUILD = 'b_case_spellings';
const ROUTE = '/boards/[projectId]';
type Mode = 'guard-refused' | 'root-refused' | 'responded' | 'shown';

/**
 * A shared board whose guard and root keep the params the gate selected, of an authority over
 * `backEnd`: an application of no database, or the test application's tables in D1, read by
 * neither.
 */
async function open(
  backEnd: UnreadBackEnd,
  mode: Mode = 'shown',
): Promise<{
  readonly engine: AuthorityEngine;
  readonly guards: RouteParams[];
  readonly rendered: string[];
  readonly artifacts: string[];
}> {
  const guards: RouteParams[] = [];
  const rendered: string[] = [];
  const artifacts: string[] = [];
  const root: ComponentProgram = {
    buildId: BUILD,
    component: 'components/case-board',
    evaluate: (props, $) => {
      rendered.push(String(props['projectId']));
      if (mode === 'root-refused') forbidden();
      return $.h('p', null, String(props['projectId']));
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
  const guard: MiddlewareProgram = {
    buildId: BUILD,
    guard: ({ params }) => {
      guards.push(params);
      if (mode === 'guard-refused') forbidden();
      return mode === 'responded'
        ? { body: 'Moved', headers: [['location', '/elsewhere']], status: 307 }
        : undefined;
    },
    id: 'boards',
    protocolVersion: PROTOCOL_VERSION,
  };
  const route: RouteRegistration = {
    blocking: true,
    guarded: true,
    middleware: ['boards'],
    page: 'boards/[projectId]/page.tsx',
    params: ['projectId'],
    props: { projectId: 'projectId' },
    root: root.component,
    route: ROUTE,
    shared: true,
  };
  const engine = await backEnd.open({
    buildId: BUILD,
    middleware: { boards: guard },
    programs: [root],
    routes: [route],
  });
  engine.site(async (path, headers) => {
    artifacts.push(path);
    const answer = await engine.renderShared(null, {
      build: BUILD,
      generation: headers[GENERATION_HEADER],
      props: { projectId: path.split('/').at(-1) ?? '' },
      route: ROUTE,
    });
    return Response.json(answer.result.tree, {
      headers: { 'content-type': headers['rsc'] === '1' ? 'text/x-component' : 'text/html' },
    });
  });
  return { artifacts, engine, guards, rendered };
}

/** The locked Next.js rewrite matcher, including its default case semantics. */
const { getPathMatch } = createRequire(import.meta.url)(
  'next/dist/shared/lib/router/utils/path-match.js',
) as {
  readonly getPathMatch: (
    pattern: string,
    options?: { readonly sensitive: boolean },
  ) => (path: string) => false | Readonly<Record<string, string>>;
};

describe('shared gates at differently cased static route segments', () => {
  it('matches the locked rewrite casing while preserving dynamic param spelling', () => {
    expect(getPathMatch('/boards/:projectId')('/BOARDS/P1')).toStrictEqual({ projectId: 'P1' });
    expect(getPathMatch('/boards/:projectId', { sensitive: true })('/BOARDS/P1')).toBe(false);
    expect(getPathMatch('/k/:projectId')('/K/P1')).toBe(false);
    expect(paramsOfPath('/k/[projectId]', '/K/P1')).toBeUndefined();
  });
});

describe.each(UNREAD_BACK_ENDS)('gates at other casings of a route, of $name', (backEnd) => {
  it.each(['guard-refused', 'root-refused'] as const)(
    'keeps a %s decision for an alternate casing',
    async (mode) => {
      const { artifacts, engine, guards } = await open(backEnd, mode);
      const answer = await engine.gate({
        headers: {},
        method: 'GET',
        route: ROUTE,
        url: '/BOARDS/P1',
      });

      expect(answer).toMatchObject({ kind: 'respond', status: 403 });
      expect(guards).toStrictEqual([{ projectId: 'P1' }]);
      expect(artifacts).toStrictEqual([]);
    },
  );

  it('keeps a terminal guard response for an alternate casing', async () => {
    const { engine, guards } = await open(backEnd, 'responded');

    await expect(
      engine.gate({ headers: {}, method: 'GET', route: ROUTE, url: '/BoArDs/P1' }),
    ).resolves.toMatchObject({ kind: 'respond', status: 307 });
    expect(guards).toStrictEqual([{ projectId: 'P1' }]);
  });

  it('evaluates the cold alternate spelling before passing without canonical artifacts', async () => {
    const { artifacts, engine, guards, rendered } = await open(backEnd);

    await expect(
      engine.gate({ headers: {}, method: 'GET', route: ROUTE, url: '/BOARDS/P1' }),
    ).resolves.toStrictEqual({ kind: 'pass' });
    expect(guards).toStrictEqual([{ projectId: 'P1' }]);
    expect(rendered).toStrictEqual(['P1']);
    expect(artifacts).toStrictEqual([]);
    await expect(engine.stats()).resolves.toMatchObject({ sharedEvaluations: 1, sharedViews: 1 });
  });

  it('keeps canonical refusals', async () => {
    const { engine } = await open(backEnd, 'guard-refused');

    await expect(
      engine.gate({ headers: {}, method: 'GET', route: ROUTE, url: '/boards/P1' }),
    ).resolves.toMatchObject({ kind: 'respond', status: 403 });
  });

  it.each(['/other/P1', '/boards/%E9', '/boards%0A/P1'])(
    'passes a URL that is not a spelling of this route: %s',
    async (url) => {
      const { engine, guards } = await open(backEnd, 'guard-refused');

      await expect(
        engine.gate({ headers: {}, method: 'GET', route: ROUTE, url }),
      ).resolves.toStrictEqual({
        kind: 'pass',
      });
      expect(guards).toStrictEqual([]);
      await expect(engine.stats()).resolves.toMatchObject({ sharedEvaluations: 0 });
    },
  );

  it('does not reuse a ready canonical artifact for the alternate path', async () => {
    const { artifacts, engine, guards } = await open(backEnd);
    const ask = async (url: string) =>
      engine.gate({ headers: {}, method: 'GET', route: ROUTE, url });

    await expect(ask('/boards/P1')).resolves.toMatchObject({ kind: 'respond', status: 200 });

    const before = await engine.stats();
    const made = [...artifacts];
    const checked = guards.length;

    await expect(ask('/BOARDS/P1')).resolves.toStrictEqual({ kind: 'pass' });
    expect(artifacts).toStrictEqual(made);
    expect(guards).toHaveLength(checked);
    expect((await engine.stats()).artifactReads).toBe(before.artifactReads);
  });
});
