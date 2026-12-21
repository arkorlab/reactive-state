import { describe, expect, it } from 'vitest';

import type { AuthorityEngineOptions } from '../src/authority/index.ts';
import {
  type ComponentProgram,
  componentRef,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../src/program.ts';
import type { MiddlewareProgram, RouteRegistration } from '../src/routing.ts';
import { currentUser, requireUser } from '../src/server/index.ts';
import { opened } from './support/todo-app/engine.ts';

/**
 * A session's render that reads what no commit announces the change of — the clock, as a library
 * reads it for the application — is timed: the view the authority assembles says by what, and its
 * `follow` stats count it of the root, by the read's name. A component the memo hands a render, whose
 * rendering such a read made, times the render that takes it as it timed the one that evaluated it,
 * its parents' renderings with it. The framework's own clock — the one it judges a session's expiry
 * by, as the code reads the session's user — times nothing, whichever clock the engine was given. A
 * render every visitor shares is as it was: a date of no argument there binds it to no request, and
 * no shared render is counted timed.
 */

const BUILD = 'b_timed';

/** A component as a test writes one: of the build, with no state and no write. */
function program(
  component: string,
  evaluate: (props: Readonly<Record<string, unknown>>, $: RenderScope) => unknown,
): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

/** The time it is rendered at, as a library makes it: a date of no argument. */
const stamp = program('components/stamp', (_props, $) =>
  $.h('time', null, new Date().toISOString()),
);
/** A date of a value: no read of the clock. */
const epoch = program('components/epoch', (_props, $) =>
  $.h('time', null, new Date(0).toISOString()),
);
/** A board of the stamp. */
const board = program('components/board', (_props, $) =>
  $.h('main', null, $.h(componentRef(stamp.component), {})),
);
/** Another root of the same stamp. */
const wall = program('components/wall', (_props, $) =>
  $.h('section', null, $.h(componentRef(stamp.component), {})),
);
/** A root that reads the clock as the platform answers it, by `Date.now()`. */
const clock = program('components/clock', (_props, $) => $.h('p', null, String(Date.now())));
/** A root of the session's user alone, as `requireUser()` answers it. */
const whoami = program('components/whoami', async (_props, $) =>
  $.h('p', null, (await requireUser()).id),
);
/** A root of the session's user or of none, as `currentUser()` answers it. */
const maybe = program('components/maybe', async (_props, $) =>
  $.h('p', null, (await currentUser())?.id ?? 'none'),
);
/** A root of the user and of the time by the platform's clock. */
const stamped = program('components/stamped', async (_props, $) =>
  $.h('p', null, `${(await requireUser()).id} at ${String(Date.now())}`),
);
/** A root of the user and of chance. */
const drawn = program('components/drawn', async (_props, $) => {
  const { id } = await requireUser();
  // eslint-disable-next-line sonarjs/pseudo-random -- exercises tracking, not a security value
  return $.h('p', null, `${id} drew ${String(Math.random())}`);
});
/** A component that reads the clock and then chance: what it is timed by is the first. */
const twice = program('components/twice', (_props, $) => {
  const at = Date.now();
  // eslint-disable-next-line sonarjs/pseudo-random -- exercises tracking, not a security value
  return $.h('p', null, `${String(at)} ${String(Math.random())}`);
});
/** A root of `twice`, which takes it from the memo once another root rendered it. */
const shelf = program('components/shelf', (_props, $) =>
  $.h('aside', null, $.h(componentRef(twice.component), {})),
);
/** A root of a route whose middleware's guard reads the user, and which reads nothing itself. */
const guarded = program('components/guarded', (_props, $) => $.h('p', null, 'guarded'));
/** The guard of `guarded`'s route: the user's, as `requireUser()` answers it. */
const signedIn: MiddlewareProgram = {
  buildId: BUILD,
  guard: async () => {
    await requireUser();
  },
  id: 'signed-in',
  protocolVersion: PROTOCOL_VERSION,
};

/** A route every visitor shares of `root`, at `/<name>`. */
function route(name: string, root: ComponentProgram): RouteRegistration {
  return {
    blocking: true,
    middleware: [],
    page: `${name}/page.tsx`,
    params: [],
    props: {},
    root: root.component,
    route: `/${name}`,
    shared: true,
  };
}

/** An hour, which an asserted session lasts. */
const HOUR_MS = 3_600_000;

/** The route of `guarded`, under the middleware of `signedIn`, of a param its props give. */
const GUARDED: RouteRegistration = {
  blocking: true,
  guarded: true,
  middleware: [signedIn.id],
  page: 'guarded/[id]/page.tsx',
  params: ['id'],
  props: { id: 'id' },
  root: guarded.component,
  route: '/guarded/[id]',
  shared: false,
};

/**
 * An engine of the components — of the clock and the sessions `options` give, where they give
 * them, over the test application's database, which they read nothing of — a session of it, demo
 * or asserted, and a render of a root for the session.
 */
async function app(options: Pick<AuthorityEngineOptions, 'clock' | 'sessions'> = {}) {
  const engine = await opened({
    buildId: BUILD,
    middleware: { [signedIn.id]: signedIn },
    programs: [
      stamp,
      epoch,
      board,
      wall,
      clock,
      whoami,
      maybe,
      stamped,
      drawn,
      guarded,
      twice,
      shelf,
    ],
    routes: [route('stamp', stamp), route('epoch', epoch), route('clock', clock), GUARDED],
    ...options,
  });
  const session =
    options.sessions === 'asserted'
      ? { expires: Date.now() + HOUR_MS, id: 'k-alice', user: 'alice' }
      : (await engine.login('alice')).sessionId;
  const render = (root: ComponentProgram, props: Readonly<Record<string, string>> = {}) =>
    engine.render(session, { build: BUILD, component: root.component, props });
  const timed = async () => (await engine.stats()).follow.timed;
  return { engine, render, timed };
}

describe('a session’s render that reads untracked', () => {
  it('is counted timed of its root, by the read', async () => {
    const { render, timed } = await app();

    await render(stamp);
    await render(clock);

    await expect(timed()).resolves.toStrictEqual({
      [clock.component]: { 'Date.now()': 1 },
      [stamp.component]: { 'new Date()': 1 },
    });
  });

  it('is not counted timed of a date of a value', async () => {
    const { render, timed } = await app();

    await render(epoch);

    await expect(timed()).resolves.toStrictEqual({});
  });

  it('times a render that takes the rendering from the memo, as evaluating it would', async () => {
    const { engine, render, timed } = await app();

    await render(board);
    const before = await engine.stats();
    // The board again, of its own rendering the memo keeps, and another root of the same stamp.
    await render(board);
    await render(wall);
    const after = await engine.stats();

    expect(after.memoHits - before.memoHits).toBe(2);
    expect(after.evaluationsByComponent[stamp.component]).toBe(1);
    expect(after.evaluationsByComponent[board.component]).toBe(1);
    await expect(timed()).resolves.toStrictEqual({
      [board.component]: { 'new Date()': 2 },
      [wall.component]: { 'new Date()': 1 },
    });
  });

  it('times a render that takes the rendering from the memo by its first read, as before', async () => {
    const { engine, render, timed } = await app();

    await render(twice);
    // The same root again, and another root of it, each taking its rendering from the memo.
    await render(twice);
    await render(shelf);

    expect((await engine.stats()).evaluationsByComponent[twice.component]).toBe(1);
    await expect(timed()).resolves.toStrictEqual({
      [shelf.component]: { 'Date.now()': 1 },
      [twice.component]: { 'Date.now()': 2 },
    });
  });
});

describe('a session’s render of the session’s user', () => {
  it.each([whoami, maybe])('is not timed of $component, of a demo session', async (root) => {
    const { render, timed } = await app();

    await expect(render(root)).resolves.toMatchObject({ status: 'rendered' });
    await expect(timed()).resolves.toStrictEqual({});
  });

  it('is not timed of the user alone, of an asserted session', async () => {
    const { render, timed } = await app({ sessions: 'asserted' });

    await render(whoami);
    await render(maybe);

    await expect(timed()).resolves.toStrictEqual({});
  });

  it('is not timed of a guard that reads the user', async () => {
    const { render, timed } = await app();

    await expect(render(guarded, { id: 'g1' })).resolves.toMatchObject({ status: 'rendered' });
    await expect(timed()).resolves.toStrictEqual({});
  });

  it('is not timed of the user by a clock the engine is given, which reads the platform’s', async () => {
    const { render, timed } = await app({ clock: () => Date.now() });

    await render(whoami);

    await expect(timed()).resolves.toStrictEqual({});
  });

  it('is not timed of the user by a clock the engine is given, which reads `performance.now()`', async () => {
    const { render, timed } = await app({
      clock: () => Math.floor(performance.timeOrigin + performance.now()),
    });

    await render(whoami);

    await expect(timed()).resolves.toStrictEqual({});
  });

  it('is timed of what the application reads beside the user, by its own read', async () => {
    const { render, timed } = await app();

    await render(drawn);
    await render(stamped);

    await expect(timed()).resolves.toStrictEqual({
      [drawn.component]: { 'Math.random()': 1 },
      [stamped.component]: { 'Date.now()': 1 },
    });
  });

  it('is timed of what the application reads beside the user, of an asserted session', async () => {
    const { render, timed } = await app({ sessions: 'asserted' });

    await render(drawn);

    await expect(timed()).resolves.toStrictEqual({ [drawn.component]: { 'Math.random()': 1 } });
  });
});

describe('a render every visitor shares that reads untracked, as before', () => {
  it('stays every visitor’s of a date of no argument, counted timed nowhere', async () => {
    const { engine, timed } = await app();

    const answer = await engine.renderShared(null, { build: BUILD, props: {}, route: '/stamp' });

    expect(answer.kind).toBe('shared');
    await expect(timed()).resolves.toStrictEqual({});
  });

  it('is the request’s of a read of the clock', async () => {
    const { engine } = await app();

    const answer = await engine.renderShared(null, { build: BUILD, props: {}, route: '/clock' });

    expect(answer.kind).toBe('session');
  });
});
