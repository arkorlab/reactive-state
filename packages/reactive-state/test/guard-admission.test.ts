import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';
import { describe, expect, it, type MockInstance, onTestFinished, vi } from 'vitest';

import type { CommitEvent, Engine } from '../src/authority/index.ts';
import { Memo } from '../src/authority/memo.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import type { RouteRegistration, SharedRenderAnswer } from '../src/routing.ts';
import { currentUser, forbidden } from '../src/server/index.ts';
import { clientOf, textOf } from './support/frames.ts';
import { orm } from './support/todo-app/db.ts';
import { engineOf } from './support/todo-app/engine.ts';
import { BUILD, counterProgram, INCREMENT } from './support/todo-app/programs.ts';
import { counters, LIMITS, projects } from './support/todo-app/schema.ts';

const ROUTE = '/admitted/[id]';
const OTHER_ROUTE = '/other-admitted/[id]';
const EDIT_ROUTE = '/editable-admitted/[id]';
const COMPONENT = 'components/admitted';
const EDITABLE = 'components/editable-admitted';
const GUARD = 'admitted';
const TIMES = { hour: 3_600_000 };

interface GuardState {
  allowed: boolean;
  once: boolean;
  calls: number;
}

/** The registered route's actual params, shared by its precheck and its root. */
function route(name: string, root: string, shared = false): RouteRegistration {
  return {
    blocking: true,
    guarded: true,
    middleware: [GUARD],
    page: `${name.slice(1)}/page.tsx`,
    params: ['id'],
    props: { id: 'id' },
    root,
    route: name,
    shared,
  };
}

/**
 * A captured once-success permission, with a database dependency outside the root's reads: an
 * engine of the test application's database, made anew for the test's first and the one connected
 * for each after it, closed as the test ends.
 */
async function opened(
  options: {
    readonly state?: GuardState;
    readonly build?: string;
    readonly shared?: boolean;
    readonly filename?: string;
    readonly clock?: () => number;
  } = {},
) {
  const { build = BUILD, shared = false } = options;
  const state = options.state ?? { allowed: true, calls: 0, once: true };
  const view: ComponentProgram = {
    buildId: build,
    component: COMPONENT,
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
    evaluate: async (props: Readonly<Record<string, unknown>>, $: RenderScope) => {
      const [counter] = await orm
        .select()
        .from(counters)
        .where(eq(counters.id, String(props['id'])));
      return $.h('p', null, String(counter?.count ?? 'missing'));
    },
  };
  const engine = await engineOf({
    buildId: build,
    middleware: {
      [GUARD]: {
        buildId: build,
        id: GUARD,
        protocolVersion: PROTOCOL_VERSION,
        guard: async () => {
          await currentUser();
          state.calls += 1;
          if (!state.allowed) forbidden();
          const [project] = await orm.select().from(projects).where(eq(projects.id, 'p1'));
          if (project?.ownerId !== 'alice') forbidden();
          if (state.once) state.allowed = false;
        },
      },
    },
    operations: {
      'actions/admission': {
        async setCount(id: unknown, count: unknown): Promise<void> {
          await orm
            .update(counters)
            .set({ count: Number(count) })
            .where(eq(counters.id, String(id)));
        },
        async setProjectTitle(title: unknown): Promise<void> {
          await orm
            .update(projects)
            .set({ title: String(title) })
            .where(eq(projects.id, 'p1'));
        },
      },
    },
    programs: [
      view,
      { ...view, component: 'components/other-admitted' },
      { ...counterProgram, buildId: build, component: EDITABLE },
    ],
    routes: [
      route(ROUTE, COMPONENT, shared),
      route(OTHER_ROUTE, 'components/other-admitted'),
      route(EDIT_ROUTE, EDITABLE),
    ],
    ...(options.filename !== undefined && { filename: options.filename }),
    ...(options.clock !== undefined && { clock: options.clock }),
  });
  return { close: async (): Promise<void> => engine.close(), engine, state };
}

/** An optional receipt lets unchanged sources reach the duplicated guard, rather than fail setup. */
async function admit(
  engine: Engine,
  session: string | null,
  name = ROUTE,
): Promise<string | undefined> {
  const passed = await engine.guardRoute(session, {
    admit: true,
    route: name,
    url: name.replace('[id]', 'main'),
  });

  expect(passed.kind).toBe('pass');

  return (passed as { readonly admission?: string }).admission;
}

/** The root's existing authority call, carrying admission only on its initial render. */
function render(
  engine: Engine,
  session: string | null,
  admission?: string,
  at: { readonly route?: string; readonly id?: string } = {},
): Promise<SharedRenderAnswer> {
  const { route: name = ROUTE, id = 'main' } = at;
  return engine.renderShared(session, {
    admission,
    build: engine.buildId,
    props: { id },
    route: name,
  });
}

/** A real committed write, independent of the route's initial render. */
async function operate(
  engine: Engine,
  session: string,
  name: string,
  args: readonly unknown[],
): Promise<void> {
  await engine.operate(session, {
    args: args.map((json) => ({ json })),
    build: engine.buildId,
    module: 'actions/admission',
    name,
    operationId: `admission-${name}`,
  });
}

/** What the authority logs, kept out of the output for the rest of the test: the test reads it. */
function silenced(): MockInstance<(...data: unknown[]) => void> {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {
    // The test asserts what is logged.
  });
  onTestFinished(() => {
    logged.mockRestore();
  });
  return logged;
}

/** A database whose sessions and secret survive the admission's originating authority boot. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'reactive-guard-admission-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return join(directory, 'authority.sqlite');
}

/** A changed receipt or target, prepared outside the assertion that verifies its guard. */
function changedContext(
  changed: string,
  sessions: { readonly alice: string; readonly bob: string },
  admission: string | undefined,
): {
  readonly session: string | null;
  readonly admission: string | undefined;
  readonly route: string;
  readonly id: string;
} {
  let token = admission;
  switch (changed) {
    case 'malformed': {
      token = 'malformed';
      break;
    }
    case 'tampered': {
      token = `${admission ?? ''}x`;
      break;
    }
    case 'empty': {
      token = '';
      break;
    }
    // No default
  }
  let session: string | null = sessions.alice;
  if (changed === 'session') session = sessions.bob;
  else if (changed === 'anonymous') session = null;
  return {
    session,
    admission: token,
    route: changed === 'route' ? OTHER_ROUTE : ROUTE,
    id: changed === 'params' ? 'other' : 'main',
  };
}

describe('a route precheck admitted on its initial render', () => {
  it.each([false, true])(
    'reuses one successful evaluation for a session root (shared candidate: %s)',
    async (shared) => {
      const { engine, state } = await opened({ shared });
      const { sessionId } = await engine.login('alice');
      const admission = await admit(engine, sessionId);
      const shown = await render(engine, sessionId, admission);

      expect(shown).toMatchObject({ kind: 'session', result: { status: 'rendered' } });
      expect(textOf(shown.result.tree)).toBe('0');
      expect(state.calls).toBe(1);
      expect(admission).toBeTypeOf('string');
      expect(JSON.stringify(shown)).not.toContain(admission);
    },
  );

  it('keeps optional currentUser guards working for an anonymous admitted root', async () => {
    const { engine, state } = await opened();
    const admission = await admit(engine, null);

    await expect(render(engine, null, admission)).resolves.toMatchObject({
      kind: 'session',
      result: { status: 'rendered' },
    });
    expect(state.calls).toBe(1);
  });

  it('asks a later delivery for fresh permission', async () => {
    const { engine, state } = await opened();
    const { sessionId } = await engine.login('alice');
    const admission = await admit(engine, sessionId);

    await expect(render(engine, sessionId, admission)).resolves.toMatchObject({
      result: { status: 'rendered' },
    });
    await expect(
      engine.guardRoute(sessionId, { admit: true, route: ROUTE, url: '/admitted/main' }),
    ).resolves.toStrictEqual({ kind: 'refused' });
    expect(state.calls).toBe(2);
  });

  it('preserves ordinary passes and guards direct renders without admission', async () => {
    const { engine, state } = await opened();
    const { sessionId } = await engine.login('alice');

    await expect(
      engine.guardRoute(sessionId, { route: ROUTE, url: '/admitted/main' }),
    ).resolves.toStrictEqual({ kind: 'pass' });
    await expect(render(engine, sessionId)).resolves.toMatchObject({
      result: { status: 'forbidden' },
    });
    expect(state.calls).toBe(2);
  });

  it.each(['route', 'params', 'session', 'anonymous', 'malformed', 'tampered', 'empty'] as const)(
    'rechecks an admission with changed %s',
    async (changed) => {
      const { engine, state } = await opened();
      const alice = (await engine.login('alice')).sessionId;
      const bob = (await engine.login('bob')).sessionId;
      const admission = await admit(engine, alice);
      const changedRequest = changedContext(changed, { alice, bob }, admission);

      await expect(
        render(engine, changedRequest.session, changedRequest.admission, changedRequest),
      ).resolves.toMatchObject({ result: { status: 'forbidden' } });
      expect(state.calls).toBe(2);
    },
  );

  it('rechecks after a successful commit', async () => {
    const { engine, state } = await opened();
    const { sessionId } = await engine.login('alice');
    const admission = await admit(engine, sessionId);
    await operate(engine, sessionId, 'setCount', ['main', 1]);

    await expect(render(engine, sessionId, admission)).resolves.toMatchObject({
      result: { status: 'forbidden' },
    });
    expect(state.calls).toBe(2);
  });

  it('rechecks after a commit of the log whose follow-up fails', async () => {
    const { engine, state } = await opened({ clock: () => 0 });
    const { sessionId } = await engine.login('alice');
    const admission = await admit(engine, sessionId);
    const before = await engine.stats();
    const logged = silenced();
    // The memo's follow-up of the commit of what the log told of the write fails: neither the memo
    // nor what is told of the commit after it — the shared children, the shared views, the
    // listeners — hears.
    const failed = vi.spyOn(Memo.prototype, 'evict').mockImplementationOnce(() => {
      throw new Error('postcommit follow-up');
    });
    onTestFinished(() => {
      failed.mockRestore();
    });
    await operate(engine, sessionId, 'setCount', ['main', 1]);
    failed.mockRestore();
    const shown = await render(engine, sessionId, admission);

    expect(admission).toBeTypeOf('string');
    expect({ calls: state.calls, status: shown.result.status }).toStrictEqual({
      calls: 2,
      status: 'forbidden',
    });
    expect({ commits: (await engine.stats()).commits, revision: engine.revision() }).toStrictEqual({
      commits: before.commits + 1,
      revision: before.revision + 1,
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('postcommit follow-up'));
  });

  it('keeps an admission across a write the database refused', async () => {
    const { engine, state } = await opened({ clock: () => 0 });
    const { sessionId } = await engine.login('alice');
    const admission = await admit(engine, sessionId);
    const before = await engine.stats();

    // Past the counter's CHECK: the statement is refused, and writes nothing.
    await expect(
      operate(engine, sessionId, 'setCount', ['main', LIMITS.count.max + 1]),
    ).rejects.toMatchObject({ status: 422 });

    const shown = await render(engine, sessionId, admission);

    expect(admission).toBeTypeOf('string');
    expect({
      calls: state.calls,
      status: shown.result.status,
      text: textOf(shown.result.tree),
    }).toStrictEqual({ calls: 1, status: 'rendered', text: '0' });
    expect({ commits: (await engine.stats()).commits, revision: engine.revision() }).toStrictEqual({
      commits: before.commits,
      revision: before.revision,
    });
    await expect(
      engine.guardRoute(sessionId, { admit: true, route: ROUTE, url: '/admitted/main' }),
    ).resolves.toStrictEqual({ kind: 'refused' });
    expect(state.calls).toBe(2);
  });

  it('rechecks an expired admission while its session remains valid', async () => {
    const clock = { now: Date.UTC(2026, 9, 19) };
    const { engine, state } = await opened({ clock: () => clock.now });
    const { sessionId } = await engine.login('alice');
    const admission = await admit(engine, sessionId);
    clock.now += TIMES.hour;

    await expect(render(engine, sessionId, admission)).resolves.toMatchObject({
      result: { status: 'forbidden' },
    });
    expect(state.calls).toBe(2);
  });

  it.each([BUILD, 'b_after_restart'])(
    'rechecks after an authority restart under %s',
    async (build) => {
      const filename = await databaseFile();
      const first = await opened({ filename });
      const { sessionId } = await first.engine.login('alice');
      const admission = await admit(first.engine, sessionId);
      await first.close();
      const { engine, state } = await opened({
        build,
        filename,
        state: { allowed: false, calls: 0, once: true },
      });

      await expect(render(engine, sessionId, admission)).resolves.toMatchObject({
        result: { status: 'forbidden' },
      });
      expect(state.calls).toBe(1);
    },
  );

  it('rechecks a view refresh without carrying admission in the subscription', async () => {
    const { engine, state } = await opened();
    const { sessionId } = await engine.login('alice');
    const initial = await render(engine, sessionId, await admit(engine, sessionId));

    expect(initial.result.status).toBe('rendered');
    await expect(
      engine.view(sessionId, { subscription: initial.result.frame.subscription, view: {} }),
    ).resolves.toMatchObject({ status: 'forbidden' });
    expect(state.calls).toBe(2);
  });

  it('rechecks an event subscription and rebuilds guard database dependencies', async () => {
    const { engine, state } = await opened();
    const { sessionId } = await engine.login('alice');
    const initial = await render(engine, sessionId, await admit(engine, sessionId));

    expect(initial.result.status).toBe('rendered');

    state.allowed = true;
    state.once = false;
    const watched = await engine.watch(sessionId, initial.result.frame.subscription);

    expect(state.calls).toBe(2);

    const events: CommitEvent[] = [];
    onTestFinished(
      engine.onCommit((event) => {
        events.push(event);
      }),
    );
    await operate(engine, sessionId, 'setProjectTitle', ['new title']);
    await operate(engine, sessionId, 'setCount', ['other', 1]);

    expect(events).toHaveLength(2);
    expect(watched.dependsOn(events[0]!)).toBe(true);
    expect(watched.dependsOn(events[1]!)).toBe(false);
  });

  it('replays the guard for a field update without carrying admission in the binding', async () => {
    const { engine, state } = await opened();
    const { sessionId } = await engine.login('alice');
    const initial = await render(engine, sessionId, await admit(engine, sessionId, EDIT_ROUTE), {
      route: EDIT_ROUTE,
    });

    expect(initial.result.status).toBe('rendered');

    const { binding } = clientOf(initial.result.tree, EDITABLE).part.states['count'] as {
      readonly binding: string;
    };

    await expect(
      engine.update(sessionId, {
        binding,
        operationId: 'admitted-write',
        captures: { by: 1 },
        updaterId: INCREMENT,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(state.calls).toBe(2);
  });
});
