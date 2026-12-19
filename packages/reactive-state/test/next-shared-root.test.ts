import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AuthorityClient } from '../src/client/index.ts';
import type * as Authority from '../src/next/authority.ts';
import { registerProjectedElements } from '../src/next/generated-elements.ts';
import type { Elements } from '../src/next/render.ts';
import { renderRouteRoot } from '../src/next/shared-root.ts';
import { GENERATION_HEADER, type SharedRenderRequest } from '../src/routing.ts';

/**
 * A route's page as it renders its root (`renderRouteRoot`): what it asks the authority for — the
 * route, its props, the build, and where the site serves its routes as Next.js compiled the build
 * (`basePath`, `trailingSlash`), which Next.js writes into the module and the suite stands in for
 * with the environment. The request's cookie and headers, and the authority, are stood in for.
 */

/** A header of the request, its name and its value. */
type Header = [string, string];

const hoisted = vi.hoisted(() => ({ headers: [] as Header[], requests: [] as unknown[] }));

vi.mock(import('next/headers'), () => {
  return {
    // No cookie: no session.
    cookies: () => Promise.resolve(new Map()) as never,
    headers: () => Promise.resolve(new Headers(hoisted.headers)),
  };
});
vi.mock(import('../src/next/authority.ts'), async (importOriginal) => {
  return {
    ...(await importOriginal<typeof Authority>()),
    authority: () => {
      return {
        renderShared: (_session: unknown, request: SharedRenderRequest) => {
          hoisted.requests.push(request);
          // The route renders no shared way: the page renders nothing of it here.
          return Promise.resolve({
            code: 'UNKNOWN_ROUTE',
            message: 'There is no such route.',
            ok: false,
            status: 404,
          });
        },
      } as unknown as AuthorityClient;
    },
  };
});

const ELEMENTS: Elements = { actions: {}, build: 'b_site', clients: {}, modules: {} };
/** A shell route's root's: the compile's cached component of its shell handed in beside them. */
const SHELL_ELEMENTS: Elements = { ...ELEMENTS, shellOuter: () => null };

/** What the page asks the authority for, as it renders p1's board. */
async function asked(elements = ELEMENTS, session?: string): Promise<unknown> {
  hoisted.requests.length = 0;
  await renderRouteRoot({
    component: 'components/board',
    elements,
    events: '/api/reactive-state/events',
    live: () => Promise.reject(new Error('Not called here.')),
    props: { projectId: 'p1' },
    route: '/boards/[projectId]',
    session,
  });
  return hoisted.requests[0];
}

describe('a route’s page, rendering its root', () => {
  it('requests the generated transfer shape on the same call that can return a session render', async () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', ELEMENTS.build);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const elements: Elements = { ...ELEMENTS, modules: { entry: 'div' }, clients: {} };
    registerProjectedElements(elements, { modules: { entry: 'div' }, clients: {} });

    await expect(asked(elements, 's')).resolves.toMatchObject({ projection: elements.build });
    await expect(asked({ ...elements }, 's')).resolves.not.toHaveProperty('projection');
    await expect(asked(elements)).resolves.toMatchObject({ projection: elements.build });
  });

  it('tells the authority where the site serves its routes, as Next.js compiled the build', async () => {
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    await expect(asked()).resolves.toStrictEqual({
      build: 'b_site',
      props: { projectId: 'p1' },
      route: '/boards/[projectId]',
      site: { basePath: '', trailingSlash: false },
    });

    vi.stubEnv('__NEXT_ROUTER_BASEPATH', '/docs');
    vi.stubEnv('__NEXT_TRAILING_SLASH', 'true');

    await expect(asked()).resolves.toMatchObject({
      site: { basePath: '/docs', trailingSlash: true },
    });

    // `skipTrailingSlashRedirect`, as Next.js compiles it in: each path served at either form.
    vi.stubEnv('__NEXT_MANUAL_TRAILING_SLASH', 'true');

    await expect(asked()).resolves.toMatchObject({
      site: { basePath: '/docs', skipTrailingSlashRedirect: true, trailingSlash: true },
    });
  });

  it('renders a shell route’s root for the request, whatever generation a header names', async () => {
    onTestFinished(() => {
      hoisted.headers.length = 0;
    });
    // A capture's token, replayed: a shell's generation renders inside its cached component alone.
    hoisted.headers.push([GENERATION_HEADER, 'replayed.token']);

    await expect(asked()).resolves.toMatchObject({ generation: 'replayed.token' });
    await expect(asked(SHELL_ELEMENTS)).resolves.not.toHaveProperty('generation');
  });
});
