import { describe, expect, it, vi } from 'vitest';

import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../src/program.ts';
import { GATE_ACCEPT_HEADER, GATE_SHELL, type RouteRegistration } from '../src/routing.ts';
import { opened } from './support/todo-app/engine.ts';

/**
 * A session's render of a root asked to defer the parts inside a `<Suspense>`, which its second step
 * renders in the same turn: the whole view is timed of what either step read untracked, by the first
 * such read, and counted once of its root — one render, one count, whatever each step read. A
 * shell's probe of its parts for a visitor of no session, as the shell is evaluated, serves no
 * render: what the parts read there is counted of nothing.
 */

const BUILD = 'b_timed_parts';
const SUSPENSE = moduleRef('react', 'Suspense');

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

/** A part of the visitor's own: the time it is rendered at, as a library makes it. */
const stampPart = program('components/stamp-part', (_props, $) =>
  $.h('time', null, new Date().toISOString()),
);
/** A part that reads nothing untracked. */
const plainPart = program('components/plain-part', (_props, $) => $.h('p', null, 'plain'));

/** `part` inside a `<Suspense>`, which a render asked to defer leaves to its second step. */
function suspended($: RenderScope, part: ComponentProgram): unknown {
  return $.h(
    SUSPENSE,
    { fallback: $.h('p', null, 'pending') },
    $.h(componentRef(part.component), {}),
  );
}

/** A root that reads nothing untracked itself, and defers the stamp. */
const quietRoot = program('components/quiet-root', (_props, $) =>
  $.h('main', null, suspended($, stampPart)),
);
/** A root that reads chance itself, and defers the stamp. */
const drawnRoot = program('components/drawn-root', (_props, $) => {
  // eslint-disable-next-line sonarjs/pseudo-random -- exercises tracking, not a security value
  const drawn = Math.random();
  return $.h('main', null, String(drawn), suspended($, stampPart));
});
/** A root that reads chance itself, and defers a part that reads nothing. */
const plainRoot = program('components/plain-root', (_props, $) => {
  // eslint-disable-next-line sonarjs/pseudo-random -- exercises tracking, not a security value
  const drawn = Math.random();
  return $.h('main', null, String(drawn), suspended($, plainPart));
});

/** A shell route's root, whose element is the hub's contents. */
const hub = program('components/hub', (props, $) =>
  $.h(componentRef('components/hub-contents'), { projectId: String(props['projectId']) }),
);
/** The hub's contents: a heading every visitor's, and the stamp, each visitor's own. */
const hubContents = program('components/hub-contents', (_props, $) =>
  $.h('main', null, $.h('h1', null, 'hub'), suspended($, stampPart)),
);
const HUB: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'hubs/[projectId]/page.tsx',
  params: ['projectId'],
  props: { projectId: 'projectId' },
  root: hub.component,
  route: '/hubs/[projectId]',
  shared: false,
  shell: { child: hubContents.component, props: { projectId: 'projectId' } },
};

/**
 * An engine of the components, over the test application's database, which they read nothing of —
 * whose site captures no page — and a session of it.
 */
async function app() {
  const engine = await opened({
    buildId: BUILD,
    // The shell is evaluated behind the gate's answer at once, not after the page's render.
    pageWaitMs: 0,
    programs: [stampPart, plainPart, quietRoot, drawnRoot, plainRoot, hub, hubContents],
    routes: [HUB],
  });
  engine.site(() => Promise.resolve(new Response('no capture', { status: 422 })));
  const { sessionId } = await engine.login('alice');
  /** The session's render of `root`, deferring its parts, and its second step's answer. */
  const deferred = async (root: ComponentProgram) => {
    const result = await engine.render(sessionId, {
      build: BUILD,
      component: root.component,
      defer: true,
      props: {},
    });
    return { first: result, parts: await result.parts };
  };
  const timed = async () => (await engine.stats()).follow.timed;
  return { deferred, engine, timed };
}

describe('a session’s render that defers parts which read untracked', () => {
  it('is timed of what a part read, counted once', async () => {
    const { deferred, timed } = await app();

    const { parts } = await deferred(quietRoot);

    expect(parts).toMatchObject({ ok: true });
    await expect(timed()).resolves.toStrictEqual({ [quietRoot.component]: { 'new Date()': 1 } });
  });

  it('is timed of what its first step read, counted once, by that first read', async () => {
    const { deferred, timed } = await app();

    const { parts } = await deferred(drawnRoot);

    expect(parts).toMatchObject({ ok: true });
    await expect(timed()).resolves.toStrictEqual({ [drawnRoot.component]: { 'Math.random()': 1 } });
  });

  it('is timed of its first step, its parts reading nothing', async () => {
    const { deferred, timed } = await app();

    const { first, parts } = await deferred(plainRoot);

    expect(first.parts).toBeDefined();
    expect(parts).toMatchObject({ ok: true });
    await expect(timed()).resolves.toStrictEqual({ [plainRoot.component]: { 'Math.random()': 1 } });
  });
});

describe('a shell’s probe of its parts for a visitor of no session', () => {
  it('counts nothing timed of what the parts read', async () => {
    const { engine, timed } = await app();

    await engine.gate(
      {
        headers: { [GATE_ACCEPT_HEADER]: GATE_SHELL },
        method: 'GET',
        route: HUB.route,
        url: '/hubs/p1',
      },
      null,
    );
    // The probe rendered the stamp, as a visitor's resume would.
    await vi.waitFor(async () => {
      const stats = await engine.stats();

      expect(stats.shellEvaluations).toBeGreaterThan(0);
      expect(stats.evaluationsByComponent[stampPart.component]).toBeGreaterThan(0);
    });

    await expect(timed()).resolves.toStrictEqual({});
  });
});
