import { afterEach, describe, expect, it, vi } from 'vitest';

import { type AuthorityClient, httpClient } from '../src/client/index.ts';
import { renderRouteRoot } from '../src/next/shared-root.ts';
import { type ComponentProgram, componentRef, PROTOCOL_VERSION } from '../src/program.ts';
import { GENERATION_HEADER, type RouteRegistration } from '../src/routing.ts';
import { currentUser, forbidden } from '../src/server/index.ts';
import { textOf } from './support/frames.ts';
import { started } from './support/todo-app/engine.ts';
import { BUILD } from './support/todo-app/programs.ts';

const hoisted = vi.hoisted(() => {
  return {
    client: undefined as AuthorityClient | undefined,
    requested: new Headers(),
    session: null as string | null,
    notFound: vi.fn<() => never>(() => {
      throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
    }),
  };
});
vi.mock(import('next/headers'), () => ({ headers: () => Promise.resolve(hoisted.requested) }));
vi.mock(import('next/navigation'), () => ({ notFound: hoisted.notFound }));
vi.mock(import('../src/next/authority.ts'), () => {
  return {
    authority: () => {
      if (hoisted.client === undefined) throw new Error('Test authority is not open.');
      return hoisted.client;
    },
    requestSession: () => Promise.resolve(hoisted.session),
  };
});

const ROOT = 'components/generation-hint-hub';
const CHILD = 'components/generation-hint-secret';
const SECRET = 'PRIVATE_SHARED_CHILD_d67a';
const ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'hubs/[id]/page.tsx',
  params: ['id'],
  props: { id: 'id' },
  root: ROOT,
  route: '/hubs/[id]',
  shared: false,
};

async function opened() {
  let guards = 0;
  let children = 0;
  const root: ComponentProgram = {
    buildId: BUILD,
    component: ROOT,
    evaluate: async (_props, $) => {
      guards += 1;
      const user = await currentUser();
      if (user?.id !== 'alice') forbidden();
      return $.h('main', null, $.h(componentRef(CHILD), {}));
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
  const child: ComponentProgram = {
    buildId: BUILD,
    component: CHILD,
    evaluate: (_props, $) => {
      children += 1;
      return $.h('p', null, SECRET);
    },
    protocolVersion: PROTOCOL_VERSION,
    shareable: true,
    updaters: {},
    writable: [],
  };
  const authority = await started({ programs: [root, child], routes: [ROUTE] });
  hoisted.client = httpClient({ token: authority.token, url: authority.url });
  const alice = await authority.engine.login('alice');
  const stats = async () => {
    const value = await authority.engine.stats();
    return {
      guards,
      children,
      childEvaluations: value.childEvaluations,
      childReferences: value.childReferences,
    };
  };
  const render = async (sharedRoute?: boolean) => {
    return renderRouteRoot({
      component: ROOT,
      elements: { actions: {}, build: BUILD, clients: {}, modules: {} },
      events: '/api/reactive-state/events',
      live: (result) => Promise.resolve(result.status === 'rendered' ? textOf(result.tree) : null),
      props: { id: 'p2' },
      route: ROUTE.route,
      ...(sharedRoute !== undefined && { sharedRoute }),
    });
  };
  return { authority, alice: alice.sessionId, render, stats };
}

/** The warm case proves the authorized shared child actually rendered before refusing its reuse. */
async function warmed() {
  const test = await opened();
  hoisted.session = test.alice;

  await expect(test.render(false)).resolves.toBe(SECRET);

  return test;
}

describe('a compiler-proved unshared root ignores generation claims', () => {
  afterEach(() => {
    hoisted.client = undefined;
    hoisted.requested = new Headers();
    hoisted.session = null;
    hoisted.notFound.mockClear();
  });

  it.each([
    { name: 'cold', open: opened },
    { name: 'warm', open: warmed },
  ])('rejects private child before or after warming: $name', async ({ open }) => {
    const test = await open();
    const before = await test.stats();
    hoisted.session = null;
    hoisted.requested.set(GENERATION_HEADER, 'forged');

    await expect(test.render(false)).resolves.toBeNull();

    const after = await test.stats();

    expect(after.guards).toBe(before.guards + 1);
    expect(after.children).toBe(before.children);
    expect(after.childEvaluations).toBe(before.childEvaluations);
    expect(after.childReferences).toBe(before.childReferences);
    expect(hoisted.notFound).not.toHaveBeenCalled();
  });

  it('keeps normal authenticated guard behavior with a forged claim', async () => {
    const test = await opened();
    hoisted.session = test.alice;
    hoisted.requested.set(GENERATION_HEADER, 'forged');

    await expect(test.render(false)).resolves.toBe(SECRET);
    await expect(test.stats()).resolves.toMatchObject({ guards: 1, children: 1 });
    expect(hoisted.notFound).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'shared hint', sharedRoute: true },
    { name: 'legacy omitted hint', sharedRoute: undefined },
  ])('keeps generation validation strict for $name', async ({ sharedRoute }) => {
    const test = await opened();
    hoisted.session = test.alice;
    hoisted.requested.set(GENERATION_HEADER, 'forged');

    await expect(test.render(sharedRoute)).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    await expect(test.stats()).resolves.toMatchObject({ guards: 0, children: 0 });
    expect(hoisted.notFound).toHaveBeenCalledExactlyOnceWith();
  });
});
