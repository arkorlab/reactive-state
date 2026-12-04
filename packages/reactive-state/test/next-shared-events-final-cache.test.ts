import { writeFileSync } from 'node:fs';

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { signView } from '../src/authority/view-tokens.ts';
import type { AuthorityClient } from '../src/client/index.ts';
import type * as Authority from '../src/next/authority.ts';
import { routeHandlers } from '../src/next/route.ts';
import type { MiddlewareEnvelope, RouteRegistration } from '../src/routing.ts';

const hoisted = vi.hoisted(() => {
  const calls: string[] = [];
  return { calls, sharedEvents: vi.fn(), observations: [] as unknown[] };
});

vi.mock(import('next/headers'), () => ({ cookies }));
vi.mock(import('../src/next/authority.ts'), async (importOriginal) => {
  return {
    ...(await importOriginal<typeof Authority>()),
    authority: () => ({ sharedEvents: hoisted.sharedEvents }) as unknown as AuthorityClient,
  };
});

const ROUTE: RouteRegistration = {
  blocking: true,
  middleware: ['outer', 'inner'],
  page: 'boards/[projectId]/page.tsx',
  params: ['projectId'],
  props: { projectId: 'projectId' },
  root: 'components/board',
  route: '/boards/[projectId]',
  shared: true,
};
const TOKEN = signView('test-view-signing-secret', {
  build: 'b_view',
  epoch: 1,
  generation: 1,
  params: { projectId: 'board-a' },
  route: ROUTE.route,
});
const CONTEXT = { params: Promise.resolve({ path: ['events'] }) };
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
const EVENT = ': open\n\nevent: ready\ndata: {"generation":2,"epoch":1}\n\n';
const PUBLIC = 'public, s-maxage=60, max-age=30';

/** The handlers read their original request instead of ambient Next cookies. */
function cookies(): Promise<never> {
  return Promise.reject(new Error('Routes read the request.'));
}

/** A finite original authority stream never retains a following or a timer after the assertion. */
function eventStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(EVENT));
      controller.close();
    },
  });
}

/** The same view-token URL has request-specific envelope headers for either viewer. */
function request(method: 'GET' | 'HEAD', viewer = 'alice'): Request {
  return new Request(`https://example.test/api/reactive-state/events?view=${TOKEN}`, {
    headers: { 'x-viewer': viewer },
    method,
  });
}

/** A HEAD returns no bytes; a GET retains the authority's exact event payload. */
function eventBody(method: 'GET' | 'HEAD'): string {
  return method === 'GET' ? EVENT : '';
}

/** Authenticated stream reads and finite token-only HEADs keep the existing RPC positions. */
function eventArguments(method: 'GET' | 'HEAD'): readonly [string, true?] {
  return method === 'HEAD' ? [TOKEN, true] : [TOKEN];
}

/** Envelopes run in their existing order and set browser, CDN and request-specific fields last. */
function envelopes(policy = PUBLIC): Readonly<Record<string, MiddlewareEnvelope>> {
  return {
    outer: {
      id: 'outer',
      before: ({ request: asked, params }) => {
        hoisted.calls.push(`before:outer:${String(params['projectId'])}`);
        return { viewer: asked.headers.get('x-viewer') ?? 'alice' };
      },
      after: (locals, response) => {
        hoisted.calls.push('after:outer');
        response.headers.set('cache-control', policy);
        for (const field of CDN_FIELDS) response.headers.set(field, 'public, max-age=60');
        response.headers.set('x-viewer', String(locals['viewer']));
        response.headers.append('set-cookie', `viewer=${String(locals['viewer'])}; Path=/`);
      },
    },
    inner: {
      id: 'inner',
      before: () => {
        hoisted.calls.push('before:inner');
        return {};
      },
      after: () => {
        hoisted.calls.push('after:inner');
      },
    },
  };
}

/** The completed response is observed without reopening or altering its body. */
function observe(name: string, response: Response, body: string): void {
  hoisted.observations.push({
    name,
    status: response.status,
    headers: [...response.headers],
    cookies: response.headers.getSetCookie(),
    bodyNull: response.body === null,
    body,
    calls: [...hoisted.calls],
    rpc: [...hoisted.sharedEvents.mock.calls],
  });
}

/** Public shared-cache fields disappear while envelope headers, cookies and the stream stay intact. */
function expectPrivate(response: Response, viewer: string, policy = 'private, max-age=30'): void {
  expect({
    policy: response.headers.get('cache-control'),
    cdn: CDN_FIELDS.filter((field) => response.headers.has(field)),
    viewer: response.headers.get('x-viewer'),
    cookies: response.headers.getSetCookie(),
    status: response.status,
    type: response.headers.get('content-type'),
  }).toStrictEqual({
    policy,
    cdn: [],
    viewer,
    cookies: [`viewer=${viewer}; Path=/`],
    status: 200,
    type: 'text/event-stream; charset=utf-8',
  });
}

describe('the final shared-event envelope cache boundary', () => {
  beforeEach(() => {
    hoisted.calls.length = 0;
    hoisted.sharedEvents.mockReset();
    hoisted.sharedEvents.mockImplementation(() => {
      hoisted.calls.push('authority');
      return Promise.resolve({ ok: true, value: eventStream() });
    });
  });

  afterAll(() => {
    const output = process.env['SHARED_EVENTS_FINAL_CACHE_OBSERVATIONS'];
    if (output !== undefined) writeFileSync(output, JSON.stringify(hoisted.observations, null, 2));
  });

  it.each(['GET', 'HEAD'] as const)(
    'keeps the enveloped %s private after public CDN directives',
    async (method) => {
      const handlers = routeHandlers({ envelopes: envelopes(), routes: [ROUTE] });
      const response = await handlers[method](request(method), CONTEXT);
      const body = await response.text();
      observe(`public-${method}`, response, body);

      expectPrivate(response, 'alice');

      expect(body).toBe(eventBody(method));
      expect(hoisted.sharedEvents).toHaveBeenCalledExactlyOnceWith(...eventArguments(method));
      expect(hoisted.calls).toStrictEqual([
        'authority',
        'before:outer:board-a',
        'before:inner',
        'after:inner',
        'after:outer',
      ]);
      expect(response.body === null).toBe(method === 'HEAD');
    },
  );

  it('preserves quoted browser policy after removing qualified private and public overrides', async () => {
    const policy =
      'private="Set-Cookie, X-Viewer", public, s-maxage=60, no-cache="X-A, X-B", max-age=30, no-transform';
    const { GET: get } = routeHandlers({ envelopes: envelopes(policy), routes: [ROUTE] });
    const response = await get(request('GET'), CONTEXT);
    const body = await response.text();
    observe('quoted-browser-policy', response, body);

    expectPrivate(response, 'alice', 'private, no-cache="X-A, X-B", max-age=30, no-transform');

    expect(body).toBe(EVENT);
    expect(hoisted.sharedEvents).toHaveBeenCalledExactlyOnceWith(TOKEN);
  });

  it('keeps both viewers headers private for the identical view-token URL', async () => {
    const { GET: get } = routeHandlers({ envelopes: envelopes(), routes: [ROUTE] });
    const alice = await get(request('GET', 'alice'), CONTEXT);
    const aliceBody = await alice.text();
    observe('same-token-alice', alice, aliceBody);
    const bob = await get(request('GET', 'bob'), CONTEXT);
    const bobBody = await bob.text();
    observe('same-token-bob', bob, bobBody);

    expectPrivate(alice, 'alice');
    expectPrivate(bob, 'bob');

    expect([aliceBody, bobBody]).toStrictEqual([EVENT, EVENT]);
    expect(hoisted.sharedEvents.mock.calls).toStrictEqual([[TOKEN], [TOKEN]]);
  });

  it.each(['GET', 'HEAD'] as const)(
    'retains the existing no-store %s without envelopes',
    async (method) => {
      const handlers = routeHandlers({ envelopes: {}, routes: [ROUTE] });
      const response = await handlers[method](request(method), CONTEXT);
      const body = await response.text();
      observe(`no-envelope-${method}`, response, body);

      const directives = (response.headers.get('cache-control') ?? '')
        .split(',')
        .map((part) => part.trim());

      expect(directives).toStrictEqual(expect.arrayContaining(['no-store', 'no-transform']));
      expect(directives).not.toContain('public');
      expect(CDN_FIELDS.filter((field) => response.headers.has(field))).toStrictEqual([]);
      expect(body).toBe(eventBody(method));
      expect(hoisted.sharedEvents).toHaveBeenCalledExactlyOnceWith(...eventArguments(method));
    },
  );

  it('keeps a rejected token outside every envelope and retains its terminal stream', async () => {
    hoisted.sharedEvents.mockImplementation(() => {
      hoisted.calls.push('authority');
      return Promise.resolve({ ok: false, code: 'FORBIDDEN', message: 'Forbidden.', status: 403 });
    });
    const { GET: get } = routeHandlers({ envelopes: envelopes(), routes: [ROUTE] });
    const response = await get(request('GET'), CONTEXT);
    const body = await response.text();
    observe('authority-refusal', response, body);

    expect(hoisted.calls).toStrictEqual(['authority']);
    expect(response.headers.get('cache-control')).toBe('no-store, no-transform');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(body).toContain('event: revoked');
    expect(hoisted.sharedEvents).toHaveBeenCalledExactlyOnceWith(TOKEN);
  });

  it('still cancels the opened GET stream once when an after part throws', async () => {
    const cancelled = vi.fn();
    const failure = new Error('The event envelope failed.');
    hoisted.sharedEvents.mockResolvedValue({
      ok: true,
      value: new ReadableStream<Uint8Array>({ cancel: cancelled }),
    });
    const { GET: get } = routeHandlers({
      envelopes: {
        outer: {
          id: 'outer',
          after: () => {
            throw failure;
          },
        },
      },
      routes: [ROUTE],
    });

    await expect(get(request('GET'), CONTEXT)).rejects.toBe(failure);
    expect(cancelled).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(hoisted.sharedEvents).toHaveBeenCalledExactlyOnceWith(TOKEN);
  });
});
