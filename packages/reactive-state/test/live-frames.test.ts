import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import type { AuthorityEngine } from '../src/authority/engine.ts';
import { EventStreams } from '../src/cloudflare/stream.ts';
import {
  type ComponentProgram,
  type Json,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../src/program.ts';
import type { RouteRegistration, SharedRenderAnswer } from '../src/routing.ts';
import { forbidden } from '../src/server/index.ts';
import { BOARD_BACK_ENDS, type BoardBackEnd } from './support/back-ends.ts';

/**
 * A route's root that renders for each request, followed by a visitor of no session as by a
 * session: the frame a visitor of none is shown at carries a subscription too, which renders the
 * root again as a visitor of none sees it — for the page's event stream and for its `view` — and
 * says when the visitor may see it no more. A subscription is its own viewer's: a session's is no
 * visitor of none's, nor the other way round. Over projects the authority keeps, and over the test
 * application's in D1, which it follows.
 */

const BUILD = 'b_live_frames';
/** The build a deploy brings: the same programs, of another build. */
const NEXT_BUILD = 'b_live_frames_next';
/** How long a session lasts from its sign-in, as the authority signs one in. */
const SESSION_MS = 86_400_000;
/** The streams visitors of none hold at most, of one subscription as of many. */
const VISITORS = 128;

const HUB = 'components/hub';

/** The project's public hub, of `buildId`: refused where it is not published. */
function hubOf({ store }: BoardBackEnd, buildId = BUILD): ComponentProgram {
  return {
    buildId,
    component: HUB,
    evaluate: async (props: Readonly<Record<string, unknown>>, $: RenderScope) => {
      const project = await store.project(String(props['projectId']));
      if (project?.published !== true) {
        forbidden();
      }
      return $.h('main', null, project.title);
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

const HUB_ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'hubs/[projectId]/page.tsx',
  params: ['projectId'],
  private: 'the hub renders for each request',
  props: { projectId: 'projectId' },
  root: HUB,
  route: '/hubs/[projectId]',
  shared: false,
};

async function engineOf(backEnd: BoardBackEnd, clock?: () => number): Promise<AuthorityEngine> {
  return backEnd.open({
    buildId: BUILD,
    ...(clock !== undefined && { clock }),
    operations: {
      'actions/projects': {
        async publish(id: unknown, published: unknown): Promise<void> {
          await backEnd.store.publish(String(id), published === true);
        },
      },
    },
    programs: [hubOf(backEnd)],
    routes: [HUB_ROUTE],
  });
}

/**
 * The authority of `buildId` over the database `filename` keeps, as a deploy opens one over the
 * database of the build before — the secret its subscriptions are signed with among what it keeps.
 */
async function deployedOver(
  backEnd: BoardBackEnd,
  filename: string,
  buildId: string,
): Promise<AuthorityEngine> {
  return backEnd.open({
    buildId,
    filename,
    programs: [hubOf(backEnd, buildId)],
    routes: [HUB_ROUTE],
  });
}

async function operate(
  engine: AuthorityEngine,
  session: string,
  name: string,
  args: Json[],
): Promise<void> {
  const [module, method] = name.split('#', 2);
  await engine.operate(session, {
    args: args.map((json) => ({ json })),
    build: BUILD,
    module,
    name: method,
    operationId: `op-${randomUUID()}`,
  });
}

/** The route's page's render of the hub for `session`. */
async function routed(
  engine: AuthorityEngine,
  session: string | null,
): Promise<SharedRenderAnswer> {
  return engine.renderShared(session, {
    build: engine.buildId,
    props: { projectId: 'p1' },
    route: HUB_ROUTE.route,
  });
}

describe.each(BOARD_BACK_ENDS)('a root followed by a visitor of none, of $name', (backEnd) => {
  it('hands a visitor of none a subscription, renders the root again with it, and says once the visitor may see it no more', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;

    const { result } = await routed(engine, null);
    const { subscription } = result.frame;

    expect(result.status).toBe('rendered');
    expect(subscription).not.toBe('');
    await expect(engine.watch(null, subscription)).resolves.toMatchObject({ status: 'rendered' });

    const again = await engine.view(null, { subscription, view: {} });

    expect(again.status).toBe('rendered');
    expect(again.frame.subscription).not.toBe('');

    await operate(engine, alice, 'actions/projects#publish', ['p1', false]);

    await expect(engine.watch(null, subscription)).resolves.toMatchObject({ status: 'forbidden' });
  });

  it('refuses a session’s subscription to a request of none, a visitor of none’s to a session, and a session that ended, as before', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    const anonymous = (await routed(engine, null)).result.frame.subscription;
    const own = (await routed(engine, alice)).result.frame.subscription;

    // A request of no session is refused another's as it always was: sign in first.
    await expect(engine.watch(null, own)).rejects.toMatchObject({ status: 401 });
    await expect(engine.watch(alice, anonymous)).rejects.toMatchObject({ status: 403 });
    await expect(engine.watch(alice, own)).resolves.toMatchObject({ status: 'rendered' });

    await engine.logout(alice);

    await expect(engine.watch(alice, own)).rejects.toMatchObject({ status: 401 });
  });

  it('follows a visitor of none whose request still names a session that ended', async () => {
    const engine = await engineOf(backEnd);
    const stale = (await engine.login('alice')).sessionId;
    await engine.logout(stale);

    // The public page rendered for a visitor of none: the cookie of the ended session goes on.
    const { result } = await routed(engine, stale);
    const { subscription } = result.frame;

    expect(subscription).not.toBe('');
    await expect(engine.watch(stale, subscription)).resolves.toMatchObject({ status: 'rendered' });
    await expect(engine.view(stale, { subscription, view: {} })).resolves.toMatchObject({
      status: 'rendered',
    });
    await expect(engine.expiresIn(stale, subscription)).resolves.toBeGreaterThan(0);
  });

  it('tells a visitor of none following a root of the build before a deploy to reload, as it tells a session', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'reactive-live-frames-'));
    onTestFinished(async () => {
      await rm(directory, { force: true, recursive: true });
    });
    const filename = path.join(directory, 'authority.db');
    const before = await deployedOver(backEnd, filename, BUILD);
    const alice = (await before.login('alice')).sessionId;
    const anonymous = (await routed(before, null)).result.frame.subscription;
    const own = (await routed(before, alice)).result.frame.subscription;
    await before.close();
    const after = await deployedOver(backEnd, filename, NEXT_BUILD);
    const reload = { code: 'BUILD_MISMATCH', status: 409 };

    await expect(after.watch(alice, own)).rejects.toMatchObject(reload);
    await expect(after.watch(null, anonymous)).rejects.toMatchObject(reload);
    await expect(after.view(null, { subscription: anonymous, view: {} })).rejects.toMatchObject(
      reload,
    );
  });

  it('refuses a stream a session that expired since the stream’s render, and follows a visitor of none a day', async () => {
    const clock = { now: Date.UTC(2026, 9, 19) };
    const engine = await engineOf(backEnd, () => clock.now);
    const alice = (await engine.login('alice')).sessionId;
    const own = (await routed(engine, alice)).result.frame.subscription;
    const anonymous = (await routed(engine, null)).result.frame.subscription;
    clock.now += SESSION_MS - 1;

    await expect(engine.watch(alice, own)).resolves.toMatchObject({ status: 'rendered' });

    // The session expires between the stream's render and its asking how long the session has.
    clock.now += 1;

    await expect(engine.expiresIn(alice, own)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
      status: 401,
    });
    await expect(engine.expiresIn(alice, anonymous)).resolves.toBe(SESSION_MS);
  });

  it('shows a visitor of none a root of props too long for a subscription, followed by none', async () => {
    const engine = await engineOf(backEnd);

    const { result } = await engine.renderShared(null, {
      build: BUILD,
      props: { note: 'x'.repeat(8000), projectId: 'p1' },
      route: HUB_ROUTE.route,
    });

    expect(result.status).toBe('rendered');
    expect(result.frame.subscription).toBe('');
  });

  it('counts a stream as a visitor’s by its subscription, unless the authority signed it for a session', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    const anonymous = (await routed(engine, null)).result.frame.subscription;
    const own = (await routed(engine, alice)).result.frame.subscription;

    // A session's subscription only its session follows; any other, anybody who holds a copy.
    expect([
      engine.countsAsVisitor(anonymous),
      engine.countsAsVisitor(own),
      engine.countsAsVisitor(`${own}x`),
      engine.countsAsVisitor(''),
    ]).toStrictEqual([true, false, true, true]);

    await engine.logout(alice);

    // Whether the session still lasts is its render's to say: the stream is still a session's.
    expect(engine.countsAsVisitor(own)).toBe(false);
  });

  it('opens streams of one visitor of none’s subscription up to the visitors’ half, and a session’s beside them', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    const anonymous = (await routed(engine, null)).result.frame.subscription;
    const own = (await routed(engine, alice)).result.frame.subscription;
    const streams = new EventStreams(engine);
    const opened: ReadableStream<Uint8Array>[] = [];
    onTestFinished(async () => {
      await Promise.all(opened.map(async (stream) => stream.cancel()));
    });
    // The page's visitors of none all hold this one subscription.
    for (let index = 0; index < VISITORS; index += 1) {
      opened.push(await streams.open(null, anonymous));
    }

    const past = streams.open(null, anonymous);
    onTestFinished(async () => {
      try {
        await (await past).cancel();
      } catch {
        // Refused: there is no stream to cancel.
      }
    });

    await expect(past).rejects.toMatchObject({ code: 'TOO_MANY_LIVE_STREAMS', status: 503 });

    opened.push(await streams.open(alice, own));

    expect(streams.size).toBe(VISITORS + 1);
  });
});
