import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthorityClient } from '../src/client/index.ts';
import type * as Authority from '../src/next/authority.ts';
import { routeHandlers } from '../src/next/route.ts';
import {
  DELIVERY_KEY_ENV,
  GENERATION_HEADER,
  type MiddlewareEnvelope,
  type PlainRouteRegistration,
  type RouteRegistration,
  routeKeyOf,
} from '../src/routing.ts';

const hoisted = vi.hoisted(() => {
  const client = { gate: vi.fn(), guardRoute: vi.fn() };
  const fetched: Request[] = [];
  const page = { headers: {} as Record<string, string> };
  vi.stubGlobal('fetch', (input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    fetched.push(request);
    return Promise.resolve(
      new Response(request.method === 'HEAD' ? null : 'visitor-page', { headers: page.headers }),
    );
  });
  return { client, fetched, page };
});

vi.mock(import('../src/next/authority.ts'), async (importOriginal) => {
  return {
    ...(await importOriginal<typeof Authority>()),
    authority: () => hoisted.client as unknown as AuthorityClient,
  };
});

const PAGE: RouteRegistration = {
  blocking: false,
  guarded: true,
  middleware: ['', 'inner'],
  page: 'account/page.tsx',
  params: [],
  props: {},
  root: 'components/account',
  route: '/account',
  shared: false,
};
const PLAIN: PlainRouteRegistration = {
  file: 'account/route.ts',
  guarded: true,
  middleware: ['', 'inner'],
  params: [],
  plain: 'handler',
  route: '/account',
};
const CDN_FIELDS = [
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'vercel-cdn-cache-control',
  'netlify-cdn-cache-control',
  'akamai-cache-control',
  'edge-control',
  'surrogate-control',
  'x-accel-expires',
] as const;
const PUBLIC = 'public, s-maxage=60, max-age=30';
const HTTP_REDIRECT = 307;
const HTTP_FORBIDDEN = 403;
const HTTP_UNAVAILABLE = 503;

/** A visitor response made publicly cacheable by the outer envelope's after part. */
function envelopes(policy: string = PUBLIC): Readonly<Record<string, MiddlewareEnvelope>> {
  return {
    '': {
      after: (_locals, response) => {
        response.headers.set('cache-control', policy);
        for (const field of CDN_FIELDS) response.headers.set(field, 'max-age=60');
        response.headers.append('set-cookie', 'visitor=alice; Path=/');
        response.headers.set('x-after', 'outer');
      },
      id: '',
    },
    inner: { id: 'inner' },
  };
}

/** The route's real delivery handler, with the URL its rewrite hands on. */
async function delivered(
  route: RouteRegistration | PlainRouteRegistration = PAGE,
  options: {
    readonly method?: 'GET' | 'HEAD';
    readonly generation?: boolean;
    readonly around?: Readonly<Record<string, MiddlewareEnvelope>>;
  } = {},
): Promise<Response> {
  const handlers = routeHandlers({ envelopes: options.around ?? envelopes(), routes: [route] });
  const request = new Request('http://localhost:3000/account', {
    headers: options.generation === true ? { [GENERATION_HEADER]: 'generation.token' } : {},
    method: options.method ?? 'GET',
  });
  return handlers[options.method ?? 'GET'](request, {
    params: Promise.resolve({ path: ['deliver', routeKeyOf(route.route)] }),
  });
}

/** Shared-cache fields stay absent after every visitor envelope has finished. */
function expectPrivate(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('private, max-age=30');
  expect(CDN_FIELDS.filter((field) => response.headers.has(field))).toStrictEqual([]);
  expect(response.headers.get('x-after')).toBe('outer');
  expect(response.headers.getSetCookie()).toContain('visitor=alice; Path=/');
}

describe('the final visitor delivery cache boundary', () => {
  beforeEach(() => {
    hoisted.client.gate.mockReset();
    hoisted.client.guardRoute.mockReset();
    hoisted.client.guardRoute.mockResolvedValue({ ok: true, value: { kind: 'pass' } });
    hoisted.fetched.length = 0;
    hoisted.page.headers = { 'cache-control': 'public, s-maxage=120' };
    vi.stubEnv(DELIVERY_KEY_ENV, 'the-build-delivery-key_0123456789');
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    { name: 'session page', route: PAGE },
    { name: 'guarded plain handler', route: PLAIN },
  ])('keeps the $name private after its envelope', async ({ route }) => {
    const response = await delivered(route);
    expectPrivate(response);

    await expect(response.text()).resolves.toBe('visitor-page');
    expect(hoisted.fetched).toHaveLength(1);
    expect(hoisted.client.guardRoute).toHaveBeenCalledTimes(1);
    expect(hoisted.client.gate).not.toHaveBeenCalled();
  });

  it('keeps a shared artifact private after its visitor envelope', async () => {
    hoisted.client.gate.mockResolvedValue({
      ok: true,
      value: { body: btoa('artifact'), headers: [], kind: 'respond', status: 200 },
    });
    const response = await delivered({ ...PAGE, shared: true });
    expectPrivate(response);

    await expect(response.text()).resolves.toBe('artifact');
    expect(hoisted.fetched).toHaveLength(0);
    expect(hoisted.client.gate).toHaveBeenCalledTimes(1);
  });

  it('keeps a guard response private after an enclosing envelope', async () => {
    hoisted.client.guardRoute.mockResolvedValue({
      ok: true,
      value: {
        body: null,
        by: 'inner',
        headers: [
          ['location', '/sign-in'],
          ['set-cookie', 'guard=1; Path=/'],
        ],
        kind: 'respond',
        status: HTTP_REDIRECT,
      },
    });
    const response = await delivered();
    expectPrivate(response);

    expect(response.status).toBe(HTTP_REDIRECT);
    expect(response.headers.get('location')).toBe('/sign-in');
    expect(response.headers.getSetCookie()).toContain('guard=1; Path=/');
    expect(response.body).toBeNull();
    expect(hoisted.fetched).toHaveLength(0);
  });

  it('keeps HEAD headers private without adding a body', async () => {
    const response = await delivered(PAGE, { method: 'HEAD' });
    expectPrivate(response);

    expect(response.body).toBeNull();
    expect(hoisted.fetched).toHaveLength(1);
  });

  it('preserves public generation policy and skips visitor envelopes', async () => {
    hoisted.client.gate.mockResolvedValue({ ok: true, value: { generation: true, kind: 'pass' } });
    const response = await delivered({ ...PAGE, shared: true }, { generation: true });

    expect(response.headers.get('cache-control')).toBe('public, s-maxage=120');
    expect(response.headers.has('x-after')).toBe(false);
    expect(hoisted.fetched).toHaveLength(1);
    expect(hoisted.client.gate).toHaveBeenCalledTimes(1);
    expect(hoisted.client.guardRoute).not.toHaveBeenCalled();
  });

  it('retains the page boundary when no envelope changes it', async () => {
    const response = await delivered(PAGE, { around: {} });

    expect(response.headers.get('cache-control')).toBe('private');
    await expect(response.text()).resolves.toBe('visitor-page');
  });

  it.each([
    { name: 'refusal', answer: { ok: true, value: { kind: 'refused' } }, status: HTTP_FORBIDDEN },
    {
      name: 'unavailable authority',
      answer: { ok: false, status: HTTP_UNAVAILABLE },
      status: HTTP_UNAVAILABLE,
    },
  ])('retains $name without running after parts', async ({ answer, status }) => {
    hoisted.client.guardRoute.mockResolvedValue(answer);
    const response = await delivered();

    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.has('x-after')).toBe(false);
    expect(hoisted.fetched).toHaveLength(0);
  });

  it('preserves quoted browser directives from an already private envelope', async () => {
    const response = await delivered(PAGE, {
      around: {
        '': {
          id: '',
          after: (_locals, answer) => {
            answer.headers.set('cache-control', 'private, no-cache="X-A, X-B", max-age=30');
          },
        },
      },
    });

    expect(response.headers.get('cache-control')).toBe('private, no-cache="X-A, X-B", max-age=30');
  });
});
