import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AUTHORITY_UNAVAILABLE,
  type AuthorityClient,
  HTTP_SERVICE_UNAVAILABLE,
  httpClient,
} from '../src/client/index.ts';
import { renderRoot } from '../src/next/index.ts';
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
    refresh: vi.fn<() => void>(),
    notFound: vi.fn<() => never>(() => {
      throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
    }),
  };
});
vi.mock(import('next/headers'), () => ({ headers: () => Promise.resolve(hoisted.requested) }));
vi.mock(import('next/cache'), () => ({ refresh: hoisted.refresh }));
vi.mock(import('next/navigation'), () => {
  return {
    notFound: hoisted.notFound,
    useRouter: () => ({ refresh: hoisted.refresh }) as never,
  };
});
vi.mock(import('../src/next/authority.ts'), () => {
  function refused(status: number, code: string, message: string) {
    return { code, message, ok: false as const, status };
  }

  return {
    authority: () => {
      if (hoisted.client === undefined) throw new Error('Test authority is not open.');
      return hoisted.client;
    },
    requestSession: () => Promise.resolve(hoisted.session),
    refused,
  };
});

const ROOT = 'components/outage-hub';
const CHILD = 'components/outage-secret';
const SECRET = 'PRIVATE_SHARED_CHILD_outage_4c91';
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
  const client = httpClient({ token: authority.token, url: authority.url });
  hoisted.client = client;
  const alice = await authority.engine.login('alice');
  const shared = vi.spyOn(client, 'renderShared');
  const fallback = vi.spyOn(client, 'render');
  const counts = () => ({ guards, children });
  const elements = { actions: {}, build: BUILD, clients: {}, modules: {} };
  const props = { id: 'p2' };
  const update = vi.fn(() => Promise.reject(new Error('The outage cannot invoke an update.')));
  const view = vi.fn(() =>
    Promise.reject(new Error('The outage cannot request an alternate view.')),
  );
  const render = async (sharedRoute?: boolean, build = BUILD) => {
    return renderRoot({
      component: ROOT,
      elements: { ...elements, build },
      props,
      route: ROUTE.route,
      update,
      view,
      ...(sharedRoute !== undefined && { sharedRoute }),
    });
  };
  const warm = async () => {
    hoisted.session = alice.sessionId;
    const answer = await renderRouteRoot({
      component: ROOT,
      elements,
      events: '/api/reactive-state/events',
      live: (result) => Promise.resolve(result.status === 'rendered' ? textOf(result.tree) : null),
      props,
      route: ROUTE.route,
      sharedRoute: false,
    });

    expect(answer).toBe(SECRET);
    expect(children).toBe(1);
    expect((await authority.engine.stats()).childEvaluations).toBeGreaterThan(0);

    hoisted.session = null;
  };
  const stop = async () => {
    await authority.close();
    // Prove the actual HTTP transport observed a stopped authority before asserting renderer policy.
    const probe = await client.renderShared(hoisted.session, {
      build: BUILD,
      props,
      route: ROUTE.route,
    });

    expect(probe).toMatchObject({
      code: AUTHORITY_UNAVAILABLE,
      ok: false,
      status: HTTP_SERVICE_UNAVAILABLE,
    });

    shared.mockClear();
    fallback.mockClear();
  };
  return {
    authority,
    alice: alice.sessionId,
    client,
    counts,
    fallback,
    render,
    shared,
    stop,
    update,
    view,
    warm,
  };
}

async function warmed() {
  const test = await opened();

  await test.warm();

  return test;
}

async function forgedWarm() {
  const test = await warmed();
  hoisted.requested.set(GENERATION_HEADER, 'forged');
  return test;
}

async function authenticated() {
  const test = await opened();
  hoisted.session = test.alice;
  return test;
}

describe('a proved unshared root stays empty while its authority is unavailable', () => {
  afterEach(() => {
    hoisted.client = undefined;
    hoisted.requested = new Headers();
    hoisted.session = null;
    hoisted.notFound.mockClear();
    hoisted.refresh.mockClear();
    vi.restoreAllMocks();
  });

  it.each([
    { name: 'cold anonymous', open: opened },
    { name: 'warmed anonymous', open: warmed },
    { name: 'warmed forged generation', open: forgedWarm },
    { name: 'authenticated', open: authenticated },
  ])('closes the root without retrying: $name', async ({ open }) => {
    const test = await open();
    const before = test.counts();

    await test.stop();

    await expect(test.render(false)).resolves.toBeNull();

    expect(test.shared).toHaveBeenCalledTimes(1);
    expect(test.shared.mock.calls[0]?.[1]).not.toHaveProperty('generation');
    expect(test.fallback).not.toHaveBeenCalled();
    expect(test.counts()).toStrictEqual(before);
    expect({ update: test.update.mock.calls, view: test.view.mock.calls }).toStrictEqual({
      update: [],
      view: [],
    });
    expect(hoisted.notFound).not.toHaveBeenCalled();
    expect(hoisted.refresh).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'shared hint', sharedRoute: true },
    { name: 'omitted hint', sharedRoute: undefined },
  ])('keeps an eligible generation failure visible: $name', async ({ sharedRoute }) => {
    const test = await opened();
    hoisted.requested.set(GENERATION_HEADER, 'forged');

    await test.stop();

    await expect(test.render(sharedRoute)).rejects.toThrow(AUTHORITY_UNAVAILABLE);

    expect(test.shared).toHaveBeenCalledTimes(1);
    expect(test.shared.mock.calls[0]?.[1]).toHaveProperty('generation', 'forged');
    expect(test.fallback).not.toHaveBeenCalled();
    expect(test.counts()).toStrictEqual({ guards: 0, children: 0 });
  });

  it('keeps a real HTTP internal-token refusal visible for an unshared root', async () => {
    const test = await opened();
    const rejected = httpClient({ token: 'wrong-internal-token', url: test.authority.url });
    hoisted.client = rejected;
    const fallback = vi.spyOn(rejected, 'render');

    await expect(test.render(false)).rejects.toThrow('INTERNAL_ONLY');

    expect(fallback).not.toHaveBeenCalled();
    expect(test.counts()).toStrictEqual({ guards: 0, children: 0 });
  });

  it('keeps a real HTTP build mismatch visible for an unshared root', async () => {
    const test = await opened();

    await expect(test.render(false, 'stale-outage-build')).rejects.toThrow('BUILD_MISMATCH');

    expect(test.shared).toHaveBeenCalledTimes(1);
    expect(test.fallback).not.toHaveBeenCalled();
    expect(test.counts()).toStrictEqual({ guards: 0, children: 0 });
  });
});
