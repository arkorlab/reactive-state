import { afterEach, describe, expect, it, vi } from 'vitest';

import { HTTP_SERVICE_UNAVAILABLE } from '../src/client/index.ts';
import { authority } from '../src/next/authority.ts';
import { renderRoot } from '../src/next/index.ts';
import { BUILD } from './support/todo-app/build.ts';

vi.mock(import('next/headers'), () => {
  return {
    cookies: () => {
      return Promise.resolve({
        get: () => {
          /* No session cookie. */
        },
      }) as never;
    },
    headers: () => Promise.resolve(new Headers()),
  };
});
vi.mock(import('next/cache'), () => ({ refresh: vi.fn() }));
vi.mock(import('next/navigation'), () => {
  return {
    notFound: () => {
      throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
    },
    useRouter: () => ({ refresh: vi.fn() }) as never,
  };
});

describe('an unshared root keeps a configuration failure visible', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('keeps an actual503 configuration failure distinct from a transport outage', async () => {
    vi.stubEnv('REACTIVE_ENGINE_URL', '');
    vi.stubEnv('REACTIVE_ENGINE_TOKEN', '');
    const request = { build: BUILD, props: {}, route: '/unshared' };
    const unavailable = await authority().renderShared(null, request);

    expect(unavailable).toMatchObject({
      code: 'AUTHORITY_NOT_CONFIGURED',
      ok: false,
      status: HTTP_SERVICE_UNAVAILABLE,
    });

    await expect(
      renderRoot({
        component: 'components/unconfigured-root',
        elements: { actions: {}, build: BUILD, clients: {}, modules: {} },
        props: {},
        route: request.route,
        sharedRoute: false,
        update: () => Promise.reject(new Error('No update may run.')),
        view: () => Promise.reject(new Error('No view may run.')),
      }),
    ).rejects.toThrow('(503 AUTHORITY_NOT_CONFIGURED)');
  });
});
