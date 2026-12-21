import { randomUUID } from 'node:crypto';

import { describe, expect, expectTypeOf, it, onTestFinished, vi } from 'vitest';

import type { AuthorityEngine } from '../src/authority/engine.ts';
import { HOLD, Holds } from '../src/authority/holds.ts';
import type { AuthorityEngineOptions } from '../src/authority/index.ts';
import {
  type ComponentProgram,
  componentRef,
  type Json,
  moduleRef,
  type PartsAnswer,
  PROTOCOL_VERSION,
  type Rendered,
  type RenderedDeferred,
  type RenderResult,
  type RenderScope,
} from '../src/program.ts';
import type { RouteRegistration, SharedRenderAnswer } from '../src/routing.ts';
import { currentUser, forbidden, requireUser } from '../src/server/index.ts';
import { HUB_BACK_ENDS, type HubBackEnd } from './support/back-ends.ts';
import { BUILD as APPLICATION_BUILD } from './support/todo-app/programs.ts';
import { suspendedWorkspaceProgram as suspendedWorkspace } from './support/todo-app/workspace.ts';

/**
 * A session's render in two steps: asked to defer, the authority answers a root without the parts
 * directly inside a `<Suspense>` that the memo holds nothing of for the session — the root's guards
 * run and everything around the boundary rendered, a shared board among it — and renders those
 * parts in the same turn, at the same revision, before anything queued after it, a commit
 * included: the parts come after the answer on the same call (`RenderResult.parts`), never by a
 * request of their own. Against an application of its own: a hub of a project's board and each
 * viewer's own note, inside a `<Suspense>` — over tables the authority keeps, and over the test
 * application's in D1, which it follows (`support/back-ends.ts`).
 */

const BUILD = 'b_deferred';

/** The tables the programs read: those of the back end whose engine the test under way opened. */
const tables: { of: HubBackEnd['store'] | undefined } = { of: undefined };

/** The tables of the test under way. */
function db(): HubBackEnd['store'] {
  if (tables.of === undefined) throw new Error('No engine of the test is open.');
  return tables.of;
}

/** A component as a test writes one: of the build, with no state and no write. */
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

/** What holds the viewer's part back, where a test holds it: released by the test. */
const gate: { held: Promise<void> | undefined } = { held: undefined };

/** A to-do of the board, by its id. */
function itemOf($: RenderScope, todo: { readonly id: string; readonly title: string }): unknown {
  return $.h('li', { key: todo.id }, todo.title);
}

const board = program(
  'components/board',
  async (props, $) => {
    const projectId = String(props['projectId']);
    const project = await db().project(projectId);
    const todos = await db().todos(projectId);
    return $.h(
      'section',
      null,
      $.h('h1', null, project?.title ?? 'none'),
      $.h('ul', null, ...todos.map((todo) => itemOf($, todo))),
    );
  },
  true,
);

/** The viewer's own note of the project, where the viewer has one. */
const personal = program('components/personal', async (props, $) => {
  await gate.held;
  const user = await currentUser();
  if (user === null) {
    return $.h('p', null, 'Sign in');
  }
  const note = await db().note(`${user.id}-${String(props['projectId'])}`);
  return $.h('p', { 'data-user': user.id }, note ?? '');
});

const BOARD = componentRef(board.component);
const PERSONAL = componentRef(personal.component);
const SUSPENSE = moduleRef('react', 'Suspense');

/** The hub: the board, and the viewer's part inside a `<Suspense>`. */
function hubOf(props: Readonly<Record<string, unknown>>, $: RenderScope): unknown {
  const { projectId } = props;
  return $.h(
    'main',
    null,
    $.h(BOARD, { projectId }),
    $.h(SUSPENSE, { fallback: $.h('p', null, 'Loading') }, $.h(PERSONAL, { projectId })),
  );
}

const hub = program('components/hub', hubOf);

/** What the probe's part and its caller did, in the order they did it. */
const order: string[] = [];

/**
 * What follows a deferred render's answer, a call queued behind the render and the next turn of
 * the event loop asked for at once, by when the back end answers the part's read. The authority
 * holds its turn one turn between the steps and no longer: of a read answered at once, the queued
 * call is answered before the next turn. A read of D1 is a turn of its own, which the render holds
 * the queue through: the next turn comes while the part reads, and the queued call after it.
 */
const AFTER_THE_ANSWER = {
  'a turn later': ['part evaluated', 'next turn', 'queued call answered'],
  'at once': ['part evaluated', 'queued call answered', 'next turn'],
} as const;

/** A viewer's part that reads the database alone, and says when it is evaluated. */
const probePart = program('components/probe-part', async (props, $) => {
  order.push('part evaluated');
  const user = await currentUser();
  const note = await db().note(`${user?.id ?? ''}-${String(props['projectId'])}`);
  return $.h('p', null, note ?? '');
});

/** What refuses to be read: a value whose every question throws the value itself again. */
const hostile: unknown = new Proxy(
  {},
  {
    get: () => {
      throw hostile;
    },
    getPrototypeOf: () => {
      throw hostile;
    },
    has: () => {
      throw hostile;
    },
  },
);

/** A part that throws `hostile`. */
const hostilePart = program('components/hostile-part', async () => {
  await currentUser();
  throw hostile;
});

/** A root of the hostile part alone, inside a `<Suspense>`. */
const hostileHub = program('components/hostile-hub', (_props, $) =>
  $.h(SUSPENSE, { fallback: null }, $.h(componentRef(hostilePart.component), {})),
);

/** A root of the probe's part alone, inside a `<Suspense>`. */
const probeHub = program('components/probe-hub', (props, $) => {
  const { projectId } = props;
  return $.h(SUSPENSE, { fallback: null }, $.h(componentRef(probePart.component), { projectId }));
});

/** A hub whose boundary holds two viewers' parts, each under a key of its own. */
const keyed = program('components/keyed', (props, $) => {
  const { projectId } = props;
  return $.h(
    SUSPENSE,
    { fallback: null },
    $.h(PERSONAL, { key: 'first', projectId }),
    $.h(PERSONAL, { key: 'second', projectId }),
  );
});

/** A team's hub: members alone — Carol is none — then the same. */
const team = program('components/team', async (props, $) => {
  const user = await requireUser();
  if (user.id === 'carol') {
    forbidden();
  }
  return hubOf(props, $);
});

/** The hub's route, which renders for each request: a visitor of no session's among them. */
const HUB_ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'hubs/[projectId]/page.tsx',
  params: ['projectId'],
  private: 'the hub reads the session',
  props: { projectId: 'projectId' },
  root: hub.component,
  route: '/hubs/[projectId]',
  shared: false,
};

/** A component of nothing: what a crowd of components is made of. */
const leaf = program('components/leaf', (props, $) => $.h('i', null, String(props['n'])));

/** A part of a pair of components: itself, and a leaf. */
const pair = program('components/pair', (props, $) =>
  $.h('b', null, $.h(componentRef(leaf.component), { n: props['n'] })),
);

const LEAF = componentRef(leaf.component);
const PAIR = componentRef(pair.component);
/** Components around the boundary, and pairs inside it: within the limit each, past it together. */
const AROUND = 1200;
const INSIDE = 700;

/** A root of a crowd: leaves around a `<Suspense>`, and pairs inside it, each a part to defer. */
const crowd = program('components/crowd', (_props, $) => {
  return $.h(
    'main',
    null,
    ...Array.from({ length: AROUND }, (_, n) => $.h(LEAF, { key: `a${String(n)}`, n: -n - 1 })),
    $.h(
      SUSPENSE,
      { fallback: null },
      ...Array.from({ length: INSIDE }, (_, n) => $.h(PAIR, { key: `p${String(n)}`, n })),
    ),
  );
});

/** A component of `n` leaves: what each item of a site renders, many components at once. */
const bunch = program('components/bunch', (props, $) => {
  return $.h(
    'ul',
    null,
    ...Array.from({ length: Number(props['n']) }, (_, n) => $.h(LEAF, { key: String(n), n })),
  );
});

/** The items a list site renders at most: each a bunch of leaves. */
const SITE_ITEMS = 16;
/** Leaves a bunch holds: 16 bunches of them are 1,200 components, rendered as the site is filled. */
const SITE_LEAVES = 74;

/** A client part whose list site renders, at first, `SITE_ITEMS` bunches of `SITE_LEAVES` leaves. */
const sited = program('components/sited', (_props, $) => {
  return $.client({
    props: {},
    sites: {
      d0: {
        each: ({ items }) => {
          return Array.from({ length: items }, (_, key) => {
            return {
              item: key,
              key,
              render: () => $.h(componentRef(bunch.component), { n: SITE_LEAVES }),
            };
          });
        },
        inputs: ['items'],
      },
    },
    slots: {},
    states: { items: SITE_ITEMS },
  });
});

/**
 * A root of a site's crowd: the client part, whose site its first step fills, and `pairs` pairs
 * inside a `<Suspense>`, each a part to defer.
 */
const sitedCrowd = program('components/sited-crowd', (props, $) => {
  const pairs = Array.from({ length: Number(props['pairs']) }, (_, n) =>
    $.h(PAIR, { key: `p${String(n)}`, n }),
  );
  return $.h(
    'main',
    null,
    $.h(componentRef(sited.component), {}),
    $.h(SUSPENSE, { fallback: null }, ...pairs),
  );
});

async function engineOf({ open, store }: HubBackEnd, holds?: Holds): Promise<AuthorityEngine> {
  tables.of = store;
  onTestFinished(() => {
    gate.held = undefined;
    tables.of = undefined;
  });
  return open({
    buildId: BUILD,
    ...(holds !== undefined && { [HOLD]: holds.at }),
    routes: [HUB_ROUTE],
    operations: {
      'actions/notes': {
        async write(id: unknown, value: unknown): Promise<void> {
          await store.write(String(id), String(value));
        },
      },
      'actions/todos': {
        async rename(id: unknown, title: unknown): Promise<void> {
          await store.rename(String(id), String(title));
        },
      },
    },
    programs: [
      board,
      personal,
      hub,
      keyed,
      probePart,
      probeHub,
      hostilePart,
      hostileHub,
      team,
      leaf,
      pair,
      crowd,
      bunch,
      sited,
      sitedCrowd,
    ],
  });
}

/** Runs the server operation `name` (`<module>#<function>`) as `session`, under an id of its own. */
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

/** Each deferred part a tree holds, depth first. */
function deferredIn(tree: Rendered): RenderedDeferred[] {
  if (typeof tree !== 'object' || tree === null) {
    return [];
  }
  if (Array.isArray(tree)) {
    return (tree as readonly Rendered[]).flatMap((child) => deferredIn(child));
  }
  const node = tree as Exclude<Rendered, readonly Rendered[] | boolean | number | string | null>;
  if (node.kind === 'deferred') {
    return [node];
  }
  if (node.kind === 'client' || node.kind === 'shared') {
    return [];
  }
  return node.children.flatMap((child) => deferredIn(child));
}

/** A render of `component` for `session`, asked to defer. */
async function deferring(
  engine: AuthorityEngine,
  session: string | null,
  component: string,
): Promise<RenderResult> {
  return engine.render(session, {
    build: BUILD,
    component,
    defer: true,
    props: { projectId: 'p1' },
  });
}

/** The route's page's render of the hub for `session`, asked to defer. */
async function routed(
  engine: AuthorityEngine,
  session: string | null,
): Promise<SharedRenderAnswer> {
  return engine.renderShared(session, {
    build: BUILD,
    defer: true,
    props: { projectId: 'p1' },
    route: HUB_ROUTE.route,
  });
}

async function evaluations(engine: AuthorityEngine, component: string): Promise<number> {
  const stats = (await engine.stats()) as unknown as Record<string, unknown>;
  return (stats['evaluationsByComponent'] as Record<string, number>)[component] ?? 0;
}

/** The parts a render deferred, as they come after its answer; a failure where none came. */
async function partsOf(result: RenderResult): Promise<PartsAnswer> {
  const answered = await result.parts;
  if (answered === undefined) {
    throw new Error('The render deferred nothing.');
  }
  if (!answered.ok) {
    throw new Error(`The parts did not come: ${answered.code}.`);
  }
  return answered.value;
}

describe.each(HUB_BACK_ENDS)('a session’s render in two steps, of $name', (backEnd) => {
  it('answers the root without the part it is not ready with, and the part after it, on the same call', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    const release = Promise.withResolvers<undefined>();
    gate.held = release.promise;

    // The viewer's part is held back: the rest is answered all the same.
    const result = await deferring(engine, alice, hub.component);
    const shown = JSON.stringify(result.tree);

    expect(result.status).toBe('rendered');
    expect(result.frame.deferred).toBe(true);
    expect(shown).toContain(backEnd.title);
    expect(shown).toContain('Loading');
    expect(shown).not.toContain('Alice’s note');

    release.resolve(undefined);
    const { parts } = await partsOf(result);

    expect(Object.keys(parts)).toStrictEqual(deferredIn(result.tree).map(({ part }) => part));
    expect(JSON.stringify(parts)).toContain('Alice’s note');
  });

  it('answers before its second step begins, a part that reads the database alone among it: the answer goes out first', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    order.length = 0;

    const result = await deferring(engine, alice, probeHub.component);
    order.push('answer seen');
    await partsOf(result);

    // SQLite reads yield nothing: without a turn of the event loop between the steps, Node sends a
    // written line, and workerd an RPC's answer, only once the second step is over.
    expect(order).toStrictEqual(['answer seen', 'part evaluated']);
  });

  it('holds its turn one turn of the event loop between the steps, and no longer: a call queued behind it is answered before the next', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    order.length = 0;

    const result = await deferring(engine, alice, probeHub.component);
    // Asked for at once, the call waits in the queue for the render's second step.
    const queued = (async (): Promise<void> => {
      await engine.stats();
      order.push('queued call answered');
    })();
    setImmediate(() => {
      order.push('next turn');
    });
    await Promise.all([partsOf(result), queued]);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    // A timer of no delay is a millisecond at least in Node, which every call queued behind the
    // render would wait out with nothing running.
    expect(order).toStrictEqual(AFTER_THE_ANSWER[backEnd.reads]);
  });

  it('hands the parts over with the frame of the whole, at the revision the rest was rendered at', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;

    const result = await deferring(engine, alice, hub.component);
    const { frame } = await partsOf(result);

    expect(frame.revision).toBe(result.frame.revision);
    expect(frame.deferred).toBeUndefined();

    // The frame of the whole is the one a render of it whole is shown at.
    const whole = await engine.render(alice, {
      build: BUILD,
      component: hub.component,
      props: { projectId: 'p1' },
    });

    expect(frame.digest).toBe(whole.frame.digest);
    expect(frame.fields).toStrictEqual(whole.frame.fields);
    expect(deferredIn(whole.tree)).toStrictEqual([]);
  });

  it('puts a part it deferred in a client part’s slot, and fills that part’s sites as a render of the whole does', async () => {
    const engine = await backEnd.application([suspendedWorkspace]);
    const alice = (await engine.login('alice')).sessionId;
    const root = {
      build: APPLICATION_BUILD,
      component: suspendedWorkspace.component,
      props: { projectId: 'p1' },
    };

    const first = await engine.render(alice, { ...root, defer: true });

    expect(first.frame.deferred).toBe(true);

    const { frame, parts } = await partsOf(first);

    expect(JSON.stringify(parts)).toContain('確定した集計');

    const whole = await engine.render(alice, root);

    expect(frame.digest).toBe(whole.frame.digest);
  });

  it('stands each part it defers under the key its component was rendered with, as the whole render does', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;

    const result = await deferring(engine, alice, keyed.component);

    expect(deferredIn(result.tree).map(({ key }) => key)).toStrictEqual(['first', 'second']);
  });

  it('defers nothing of a render of no session, nor of one not asked to', async () => {
    const engine = await engineOf(backEnd);
    const bob = (await engine.login('bob')).sessionId;

    // A visitor of no session: the route's page renders the root for it, whole.
    const anonymous = await routed(engine, null);

    expect(anonymous.result.frame.deferred).toBeUndefined();
    expect(anonymous.result.parts).toBeUndefined();
    expect(JSON.stringify(anonymous.result.tree)).toContain('Sign in');

    const plain = await engine.render(bob, {
      build: BUILD,
      component: hub.component,
      props: { projectId: 'p1' },
    });

    expect(plain.parts).toBeUndefined();
    expect(JSON.stringify(plain.tree)).toContain('Bob’s note');
  });

  it('defers nothing of a part the memo holds', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;

    const first = await deferring(engine, alice, hub.component);

    expect(first.frame.deferred).toBe(true);
    expect(Object.keys((await partsOf(first)).parts)).not.toHaveLength(0);

    // The part is held by the memo now: the next render is answered whole.
    const again = await deferring(engine, alice, hub.component);

    expect(again.frame.deferred).toBeUndefined();
    expect(again.parts).toBeUndefined();
    expect(JSON.stringify(again.tree)).toContain('Alice’s note');
    await expect(evaluations(engine, personal.component)).resolves.toBe(1);
  });

  it('defers the part of a route’s page’s render for a session, as of any render', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;

    const answer = await routed(engine, alice);

    expect(answer.kind).toBe('session');
    expect(answer.result.frame.deferred).toBe(true);

    const { parts } = await partsOf(answer.result);

    expect(JSON.stringify(parts)).toContain('Alice’s note');
  });

  it('renders the parts before a commit asked for meanwhile: they are of the revision the rest was rendered at', async () => {
    const holds = new Holds();
    const engine = await engineOf(backEnd, holds);
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;

    holds.hold('parts');
    const result = await deferring(engine, bob, hub.component);
    await holds.reached('parts');
    // A to-do of the board renamed, and Bob's own note written, while his part is still to come.
    const renamed = operate(engine, alice, 'actions/todos#rename', ['t1', 'Listed']);
    const written = operate(engine, bob, 'actions/notes#write', ['bob-p1', 'Bob’s later note']);
    holds.release('parts');
    const { frame, parts } = await partsOf(result);
    await Promise.all([renamed, written]);

    expect(frame.revision).toBe(result.frame.revision);
    expect(JSON.stringify(parts)).toContain('Bob’s note');
    expect(JSON.stringify(parts)).not.toContain('Bob’s later note');

    const after = await deferring(engine, bob, hub.component);

    expect(after.frame.revision).toBeGreaterThan(result.frame.revision);
  });

  it('defers nothing of a root its guard refuses, whose parts it never renders', async () => {
    const engine = await engineOf(backEnd);
    const carol = (await engine.login('carol')).sessionId;

    const result = await deferring(engine, carol, team.component);

    expect(result.status).toBe('forbidden');
    expect(result.frame.deferred).toBeUndefined();
    expect(result.parts).toBeUndefined();
    await expect(evaluations(engine, personal.component)).resolves.toBe(0);
    await expect(evaluations(engine, board.component)).resolves.toBe(0);
  });

  it('holds both steps of a render to one limit of components, the parts answered a fault past it', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {
      // The fault is logged where the authority logs; the test reads what it said.
    });
    onTestFinished(() => {
      logged.mockRestore();
    });

    const result = await deferring(engine, alice, crowd.component);

    expect(result.frame.deferred).toBe(true);
    await expect(result.parts).resolves.toStrictEqual({
      code: 'INTERNAL_ERROR',
      message: 'Internal error',
      ok: false,
      status: 500,
    });
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/more than 2000 components/u));
  });

  it('holds both steps to one limit with the components a site of the first renders, past it and within it', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {
      // The fault is logged where the authority logs; the test reads what it said.
    });
    onTestFinished(() => {
      logged.mockRestore();
    });
    // Each for a session of its own, whose memo holds none of the other's pairs.
    const sitedOf = async (session: string, pairs: number): Promise<RenderResult> => {
      return engine.render(session, {
        build: BUILD,
        component: sitedCrowd.component,
        defer: true,
        props: { pairs },
      });
    };

    // The root, the part and 1,200 components at its site, with 450 pairs deferred: 1,652 in the
    // first step, and 2,102 in all.
    const past = await sitedOf(alice, 450);
    // With 350 pairs, 1,902 in all: within the limit, as the whole render of it is.
    const within = await sitedOf(bob, 350);

    expect(past.frame.deferred).toBe(true);
    await expect(past.parts).resolves.toMatchObject({ code: 'INTERNAL_ERROR', ok: false });
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/more than 2000 components/u));
    expect(within.frame.deferred).toBe(true);
    await expect(within.parts).resolves.toMatchObject({ ok: true });
  });

  it('settles the parts as a fault whatever a part throws, a value that refuses every question among it', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {
      // The fault is logged where the authority logs; the test reads what it answered.
    });
    onTestFinished(() => {
      logged.mockRestore();
    });

    const result = await deferring(engine, alice, hostileHub.component);
    const settled = await Promise.race([
      result.parts,
      new Promise((resolve) => {
        setTimeout(() => {
          resolve('still to come');
        }, 2000);
      }),
    ]);

    expect(settled).toMatchObject({ code: 'INTERNAL_ERROR', ok: false });
  });

  it('holds a render where a test says: before it renders anything, and before its parts', async () => {
    const holds = new Holds();
    const engine = await engineOf(backEnd, holds);
    const alice = (await engine.login('alice')).sessionId;
    const bob = (await engine.login('bob')).sessionId;

    // Before anything: nothing of the root is answered while it is held.
    holds.hold('outer');
    let answered = false;
    const held = (async (): Promise<RenderResult> => {
      const result = await deferring(engine, alice, hub.component);
      answered = true;
      return result;
    })();
    await holds.reached('outer');

    expect(answered).toBe(false);

    holds.release('outer');
    await partsOf(await held);

    // Before the parts: the rest is answered all the same, the parts once released.
    holds.hold('parts');
    const parted = await deferring(engine, bob, hub.component);
    await holds.reached('parts');
    holds.release('parts');

    await expect(partsOf(parted)).resolves.toBeDefined();
  });

  it('refuses an asking to defer that is not `true`', async () => {
    const engine = await engineOf(backEnd);
    const alice = (await engine.login('alice')).sessionId;

    await expect(
      engine.render(alice, {
        build: BUILD,
        component: hub.component,
        defer: randomUUID(),
        props: { projectId: 'p1' },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ROOT', status: 400 });
  });

  it('takes nothing among the options an application opens it with that keeps its work after an answer', () => {
    // A host that lets work go once it answered — a Durable Object — hands the engine what keeps it
    // under a symbol of the engine's own: no application says it.
    expectTypeOf<AuthorityEngineOptions>().not.toHaveProperty('keep');
  });
});
