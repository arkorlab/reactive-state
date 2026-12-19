import { describe, expect, it } from 'vitest';

import type { AssertedSession } from '../src/asserted.ts';
import type { EngineOptions } from '../src/authority/model.ts';
import {
  type ComponentProgram,
  componentRef,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../src/program.ts';
import type { RouteRegistration } from '../src/routing.ts';
import { opened } from './support/todo-app/engine.ts';

/**
 * A shared child that reads the clock by a date of no argument — which binds no render to the
 * request, so the child stays every viewer's — times each session's render that takes it, kept or
 * evaluated, as evaluating it in the render would: the render's view is timed, counted of its
 * root, and not kept for the user. A child of a date of a value times nothing. A rendering the
 * memo kept of a render every visitor shares, which a child's render takes, times it too.
 */

const BUILD = 'b_untracked_children';
const START = 1_000_000;

function program(
  component: string,
  evaluate: (props: Readonly<Record<string, unknown>>, $: RenderScope) => unknown,
  shareable = false,
): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    ...(shareable && { shareable: true }),
    updaters: {},
    writable: [],
  };
}

/** The time it is rendered at, as a library makes it: a shared child of a date of no argument. */
const stamp = program(
  'components/stamp',
  (_props, $) => $.h('time', null, new Date().toISOString()),
  true,
);
/** A date of a value, shared: no read of the clock. */
const epoch = program(
  'components/epoch',
  (_props, $) => $.h('time', null, new Date(0).toISOString()),
  true,
);
/** A board of the stamp, and one of the epoch. */
const board = program('components/board', (_props, $) =>
  $.h('main', null, $.h(componentRef(stamp.component), {})),
);
const calendar = program('components/calendar', (_props, $) =>
  $.h('main', null, $.h(componentRef(epoch.component), {})),
);

/** The stamp, as a route every visitor shares renders it at `/stamp`. */
const stampRoute: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'stamp/page.tsx',
  params: [],
  props: {},
  root: stamp.component,
  route: '/stamp',
  shared: true,
};

/**
 * An engine of the components — of what `options` give — over the test application's database,
 * which they read nothing of.
 */
async function app(options: Partial<EngineOptions> = {}) {
  const engine = await opened({
    buildId: BUILD,
    programs: [stamp, epoch, board, calendar],
    routes: [stampRoute],
    ...options,
  });
  const render = async (session: unknown, root: ComponentProgram, kept = false) => {
    const asked = { build: BUILD, component: root.component, props: {} };
    return engine.render(session, kept ? { ...asked, kept: true } : asked);
  };
  return { engine, render };
}

describe('a shared child that reads a date of no argument', () => {
  it('times each session’s render that takes it, and stays every viewer’s', async () => {
    const { engine, render } = await app();
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;

    await render(alice, board);
    await render(bob, board);
    const stats = await engine.stats();

    expect({
      evaluations: stats.childEvaluations,
      private: stats.childPrivate,
      references: stats.childReferences,
    }).toStrictEqual({ evaluations: 1, private: 0, references: 2 });
    expect(stats.follow.timed).toStrictEqual({ [board.component]: { 'new Date()': 2 } });
  });

  it('times nothing of a date of a value', async () => {
    const { engine, render } = await app();
    const alice = (await engine.login('alice')).sessionId;

    await render(alice, calendar);
    await render(alice, calendar);

    expect((await engine.stats()).follow.timed).toStrictEqual({});
  });

  it('keeps no view of the user’s that takes it', async () => {
    let now = START;
    const { engine, render } = await app({ clock: () => now, sessions: 'asserted' });
    const alice: AssertedSession = { expires: START + 3_600_000, id: 'k-alice', user: 'alice' };

    await render(alice, board, true);
    await render(alice, board, true);
    now += 1;
    await render(alice, calendar, true);
    await render(alice, calendar, true);
    const stats = await engine.stats();

    expect({
      answers: stats.personalAnswers,
      timed: stats.follow.timed,
      views: stats.personalViews,
    }).toStrictEqual({ answers: 1, timed: { [board.component]: { 'new Date()': 2 } }, views: 1 });
  });

  it('times the render that takes it of a rendering a shared route’s render kept', async () => {
    const { engine, render } = await app();
    const alice = (await engine.login('alice')).sessionId;
    const shared = await engine.renderShared(null, { build: BUILD, props: {}, route: '/stamp' });

    await render(alice, board);
    const stats = await engine.stats();

    expect(shared.kind).toBe('shared');
    expect(stats.memoHits).toBeGreaterThan(0);
    expect(stats.follow.timed).toStrictEqual({ [board.component]: { 'new Date()': 1 } });
  });
});
