import 'next/dist/server/node-environment-extensions/date';
import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';
import type { ReactNode } from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AssertedSession } from '../src/asserted.ts';
import type { AuthorityClient } from '../src/client/index.ts';
import type * as Authority from '../src/next/authority.ts';
import {
  keptSessionOf,
  renderRoot,
  requestSession,
  type SessionSource,
  type ViewAnswer,
} from '../src/next/index.ts';
import type { FieldReceipt, RenderResult, Result } from '../src/program.ts';
import { BUILD, frameAt } from './support/page.ts';

/**
 * Where a kept root's entry reads the clock and its session, in Next.js's own stores: the server of
 * Next.js 16.4.6 and 16.5.0 installs a `Date` extension (`server/node-environment.js` →
 * `node-environment-extensions/date.js`) that reports a read of the current time outside any cache
 * as synchronous IO (`io-utils.js`), which aborts a runtime prerender — a link's runtime prefetch
 * (`prerender-runtime`) — and lets the prefetch carry no root. Inside a `'use cache: private'`
 * function, which runs in a work unit of its own (`private-cache`, `createUseCacheStore` in
 * `use-cache-wrapper.js`) and which a runtime prefetch includes, it reads freely; so does the
 * application's session source, whose I/O and clock the entry's private function reads — once a
 * render, a session it keeps none of too, which it hands the render as it read it.
 */

vi.hoisted(() => {
  // As Next.js's server sets it up before any of its modules loads (`node-environment-baseline`).
  const { AsyncLocalStorage } = process.getBuiltinModule('node:async_hooks');
  vi.stubGlobal('AsyncLocalStorage', AsyncLocalStorage);
});

vi.mock(import('next/headers'), () => {
  return {
    // The application's session source reads the request; no cookie of the demo's is asked for.
    cookies: () => Promise.resolve({}) as never,
    headers: () => Promise.resolve(new Headers()),
  };
});
vi.mock(import('../src/next/authority.ts'), async (importOriginal) => {
  // The authority's answer to a request of none: the root's reader is not signed in.
  const render = (): Promise<Result<RenderResult>> => {
    return Promise.resolve({
      ok: true,
      value: { frame: frameAt(3, {}), status: 'unauthenticated', tree: null },
    });
  };
  return {
    ...(await importOriginal<typeof Authority>()),
    authority: () => ({ render }) as unknown as AuthorityClient,
  };
});

const ALICE: AssertedSession = { expires: 4_000_000_000_000, id: 'key-alice', user: 'alice' };
/** An assertion whose `expires` is long past. */
const EXPIRED: AssertedSession = { ...ALICE, expires: 1 };

/** The work units a session source was read in, in order. */
const reads: string[] = [];

interface Tracking {
  syncDynamicErrorWithStack: Error | null;
  syncDynamicErrorWithStackPostMicrotask: boolean;
  dynamicAccesses: unknown[];
  isDebugDynamicAccesses: boolean;
}

/** A runtime prerender's work unit, as `app-render.js` makes one for a link's runtime prefetch. */
interface Prerender {
  readonly controller: AbortController;
  readonly tracking: Tracking;
}

/** Runs `render` as a runtime prerender does, in Next.js's own stores. */
async function prerendered<T>(render: () => Promise<T>): Promise<Prerender & { answer: T }> {
  const controller = new AbortController();
  const tracking: Tracking = {
    dynamicAccesses: [],
    isDebugDynamicAccesses: false,
    syncDynamicErrorWithStack: null,
    syncDynamicErrorWithStackPostMicrotask: false,
  };
  const unit = {
    controller,
    dynamicTracking: tracking,
    phase: 'render',
    type: 'prerender-runtime',
  };
  const work = { route: '/teams/[team]/settings/members' };
  const answer = await workAsyncStorage.run(work as never, () =>
    workUnitAsyncStorage.run(unit as never, render),
  );
  return { answer, controller, tracking };
}

/** Runs `fill` in a cache's own work unit, as `'use cache: private'` or `remote` runs its function. */
async function inCache<T>(type: 'cache' | 'private-cache', fill: () => Promise<T>): Promise<T> {
  return workUnitAsyncStorage.run({ phase: 'render', type } as never, fill);
}

/** The application's session source, as an application's reads it: a lookup, and the clock. */
async function sessionSource(): Promise<AssertedSession | null> {
  await new Promise((resolve) => {
    setTimeout(resolve, 1);
  });
  return Date.now() < ALICE.expires ? ALICE : null;
}

/**
 * A session source that checks its sign-in's expiry against the clock as soon as its cookie checks
 * out, with no lookup before it, and answers none of one that expired, as an application's may.
 */
function expiringSource(): AssertedSession | null {
  reads.push(workUnitAsyncStorage.getStore()?.type ?? 'none');
  return Date.now() < EXPIRED.expires ? EXPIRED : null;
}

/** What the root is rendered with, but its session. */
const ROOT = {
  component: 'components/roster',
  elements: { actions: {}, build: BUILD, clients: {}, modules: {}, session: expiringSource },
  expire: (): Promise<void> => Promise.resolve(),
  forget: (): Promise<void> => Promise.resolve(),
  props: {},
  update: (): Promise<Result<FieldReceipt>> => Promise.reject(new Error('Not called here.')),
  view: (): Promise<Result<ViewAnswer>> => Promise.reject(new Error('Not called here.')),
};

/**
 * The entry of a kept root as the compile writes it, its private and remote functions so run: the
 * root rendered as it comes, for the session its private function read, where that keeps none.
 */
async function entry(source: SessionSource): Promise<ReactNode> {
  const { read, session } = await inCache('private-cache', async () => {
    const answered = await requestSession(source);
    return { read: answered, session: keptSessionOf(answered) };
  });
  return session === null
    ? renderRoot({ ...ROOT, session: read })
    : inCache('cache', () => Promise.resolve(`kept for ${session.user}`));
}

describe('a kept root’s entry in a runtime prefetch, with Next.js’s clock', () => {
  beforeEach(() => {
    reads.length = 0;
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('reads its session and the clock inside its private cache, the prefetch not aborted', async () => {
    const { answer, controller, tracking } = await prerendered(() => entry(sessionSource));

    expect(answer).toBe('kept for alice');
    expect(controller.signal.aborted).toBe(false);
    expect(tracking.syncDynamicErrorWithStack).toBeNull();
  });

  it('renders a session it keeps none of as it read it, the clock read inside its private cache alone', async () => {
    const { controller, tracking } = await prerendered(() => entry(expiringSource));

    expect(reads).toStrictEqual(['private-cache']);
    expect(controller.signal.aborted).toBe(false);
    expect(tracking.syncDynamicErrorWithStack).toBeNull();
  });

  it('pin: the same read of the clock outside any cache aborts the prefetch', async () => {
    const { answer, controller, tracking } = await prerendered(() =>
      Promise.resolve(keptSessionOf(ALICE)),
    );

    expect(answer).toBe(ALICE);
    expect(controller.signal.aborted).toBe(true);
    expect(tracking.syncDynamicErrorWithStack?.message).toContain(
      'encountered the unstable value `Date.now()` while prerendering',
    );
  });

  it('pin: a render handed no session reads the source outside any cache, which aborts the prefetch', async () => {
    // What the entry's render would read of a session it keeps none of, were it handed none.
    const { controller, tracking } = await prerendered(() => renderRoot(ROOT));

    expect(reads).toStrictEqual(['prerender-runtime']);
    expect(controller.signal.aborted).toBe(true);
    expect(tracking.syncDynamicErrorWithStack?.message).toContain(
      'encountered the unstable value `Date.now()` while prerendering',
    );
  });
});
