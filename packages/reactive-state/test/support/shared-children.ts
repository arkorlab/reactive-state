import { describe, expect, it } from 'vitest';

import type { AuthorityEngine } from '../../src/authority/engine.ts';
import {
  type ComponentProgram,
  componentRef,
  type FieldRef,
  fieldKey,
  type Json,
  type OperationModule,
  PROTOCOL_VERSION,
  type Rendered,
  type RenderedShared,
  type RenderResult,
  type RenderScope,
} from '../../src/program.ts';
import { currentUser, forbidden, requireUser, type User } from '../../src/server/index.ts';

/**
 * Shared children: a component the compile judged alike for every viewer (`shareable`) is rendered
 * once for every session and every root that renders it with the same props — the board of a
 * project, inside a hub that greets its viewer and inside a team's page that admits members alone —
 * its rendering taken again until a commit changes what it read, then given the next generation
 * where it renders otherwise, and the same where it renders alike. A child that reads the session
 * after all is rendered for each session as any component is. Against an application of its own,
 * whose tables a back end holds (`BackEnd`): tables the authority keeps, or the test application's
 * in D1, which the authority follows — on Node and in workerd, of the same cases.
 */

export const BUILD = 'b_children';

/** A project, as the application's components read one. */
interface Project {
  readonly title: string;
  readonly published: boolean;
}

/** A to-do of a project, as the board lists one. */
interface Todo {
  readonly id: string;
  readonly title: string;
}

/**
 * What the application reads and writes of its tables, whichever back end holds them: of a seed of
 * the project `p1`, published, with to-dos of which `t1` and `t2` are two, and of another project,
 * `p2`.
 */
export interface BoardStore {
  /** The project `id`; none where there is none. */
  readonly project: (id: string) => Promise<Project | undefined>;
  /** The to-dos of the project `projectId`, by id. */
  readonly todos: (projectId: string) => Promise<readonly Todo[]>;
  /** The title of the project `p1`, as a state binds it. */
  readonly title: () => FieldRef;
  /** Titles the to-do `id`, as a server operation does. */
  readonly rename: (id: string, title: string) => Promise<void>;
  /** Publishes the project `id`, or takes it back, as a server operation does. */
  readonly publish: (id: string, published: boolean) => Promise<void>;
  /** A project of the seed that is not published. */
  readonly unpublished: string;
}

/** What an engine of the application is opened of, beside its database. */
export interface Registry {
  readonly buildId: string;
  readonly operations: Readonly<Record<string, OperationModule>>;
  readonly programs: readonly ComponentProgram[];
}

/** An authority of a database of its own, as a case opens engines over it. */
interface Authority {
  /**
   * An engine of `registry` over the authority's database, made anew and closed as the case ends:
   * of memory, or — `kept` — one that outlives the engine, which `restarted` opens again.
   */
  readonly engine: (registry: Registry, kept?: boolean) => Promise<AuthorityEngine>;
  /** Closes `engine`, of a database kept, and answers another of `registry` over that database. */
  readonly restarted: (engine: AuthorityEngine, registry: Registry) => Promise<AuthorityEngine>;
}

/**
 * Where the cases run: the application's tables (`store`), and how a case is run with an authority
 * over them (`within`) — as it is on Node, inside a Durable Object in workerd, whose storage an
 * engine reads in the object's own context alone. Each call is an authority of a database of its
 * own, over the same tables.
 */
export interface BackEnd {
  /** What the cases' titles name the back end by. */
  readonly name: string;
  readonly store: BoardStore;
  readonly within: (body: (authority: Authority) => Promise<void>) => Promise<void>;
}

/** A component as a test writes one: of the build, with no state and no write. */
export function program(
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

/** The application's components and operations, over the tables of `store`. */
function applicationOf(store: BoardStore) {
  /** The project's board: its title and its to-dos, read of the database alone. */
  const board = program(
    'components/board',
    async (props, $) => {
      const projectId = String(props['projectId']);
      const project = await store.project(projectId);
      const todos = await store.todos(projectId);
      return $.h(
        'section',
        null,
        $.h('h1', null, project?.title ?? 'none'),
        $.h('ul', null, ...todos.map((todo) => $.h('li', { key: todo.id }, todo.title))),
      );
    },
    true,
  );

  /** A board that greets its viewer: judged alike by mistake, it reads the session after all. */
  const greeting = program(
    'components/greeting',
    async (_props, $) => {
      const user = await currentUser();
      return $.h('p', null, user?.id ?? 'anonymous');
    },
    true,
  );

  /** A hub: the board, and the viewer's own name beside it. */
  const hub = program('components/hub', async (props, $) => {
    const user = await currentUser();
    return $.h(
      'main',
      null,
      $.h(componentRef(board.component), { projectId: props['projectId'] }),
      $.h('p', null, user?.id ?? 'anonymous'),
    );
  });

  /** A team's page: members alone, then the same board. */
  const team = program('components/team', async (props, $) => {
    await requireUser();
    return $.h('div', null, $.h(componentRef(board.component), { projectId: props['projectId'] }));
  });

  /** A page of the greeting. */
  const lobby = program('components/lobby', (_props, $) =>
    $.h('div', null, $.h(componentRef(greeting.component), {})),
  );

  /** The project's title as a field, which a client part binds for each session. */
  const titleField = program('components/title-field', (_props, $) =>
    $.client({ props: {}, slots: {}, states: { title: store.title() } }),
  );

  /** A card judged alike by mistake: it renders a client part, whose fields each session binds. */
  const titled = program(
    'components/titled',
    (_props, $) => $.h('div', null, $.h(componentRef(titleField.component), {})),
    true,
  );

  /** A page of the card. */
  const desk = program('components/desk', (_props, $) =>
    $.h('main', null, $.h(componentRef(titled.component), {})),
  );

  /**
   * A card for a viewer signed in, judged alike by mistake: it reads the session after all, answered
   * nothing for none, and throws then.
   */
  const signedIn = program(
    'components/signed-in',
    async (_props, $) => {
      let user: User | null = null;
      try {
        user = await currentUser();
      } catch {
        // Whatever kept the session from it, it goes on as for a viewer of none.
      }
      if (user === null) {
        throw new Error('Nobody is signed in.');
      }
      return $.h('p', null, user.id);
    },
    true,
  );

  /** A page of the card for a viewer signed in. */
  const foyer = program('components/foyer', (_props, $) =>
    $.h('div', null, $.h(componentRef(signedIn.component), {})),
  );

  /** A project's public board as a page's root, judged alike: refused where it is not published. */
  const publicBoard = program(
    'components/public-board',
    async (props, $) => {
      const project = await store.project(String(props['projectId']));
      if (project?.published !== true) {
        forbidden();
      }
      return $.h('section', null, project.title);
    },
    true,
  );

  const programs = [
    board,
    greeting,
    hub,
    team,
    lobby,
    titleField,
    titled,
    desk,
    signedIn,
    foyer,
    publicBoard,
  ];
  const operations = {
    'actions/projects': {
      async publish(id: unknown, published: unknown): Promise<void> {
        await store.publish(String(id), published === true);
      },
    },
    'actions/todos': {
      async rename(id: unknown, title: unknown): Promise<void> {
        await store.rename(String(id), String(title));
      },
    },
  };
  return {
    board,
    desk,
    foyer,
    hub,
    lobby,
    publicBoard,
    /**
     * What an engine is opened of, with the to-dos' title and the project's publication written by
     * operations — sharing children unless `shareChildren` says not to, as a measurement compares
     * sharing with: the compile's judgement of each program taken back.
     */
    registry: (shareChildren = true): Registry => {
      return {
        buildId: BUILD,
        operations,
        programs: shareChildren
          ? programs
          : programs.map((each) => ({ ...each, shareable: false })),
      };
    },
    team,
  };
}

/** Each shared child a tree holds, depth first. */
export function sharedIn(tree: Rendered): RenderedShared[] {
  if (typeof tree !== 'object' || tree === null) {
    return [];
  }
  if (Array.isArray(tree)) {
    return (tree as readonly Rendered[]).flatMap((child) => sharedIn(child));
  }
  const node = tree as Exclude<Rendered, readonly Rendered[] | boolean | number | string | null>;
  if (node.kind === 'shared') {
    return [node];
  }
  if (node.kind === 'client' || node.kind === 'deferred') {
    return [];
  }
  return node.children.flatMap((child) => sharedIn(child));
}

export async function renderOf(
  engine: AuthorityEngine,
  session: string,
  component: string,
  props: Readonly<Record<string, Json>>,
): Promise<Rendered> {
  const result = await engine.render(session, { build: BUILD, component, props });

  expect(result.status).toBe('rendered');

  return result.tree;
}

/** What the engine counted of the shared children, and how often it evaluated `component`. */
async function counts(
  engine: AuthorityEngine,
  component: string,
): Promise<Readonly<Record<string, number>>> {
  const stats = (await engine.stats()) as unknown as Record<string, unknown>;
  return {
    board: (stats['evaluationsByComponent'] as Record<string, number>)[component] ?? 0,
    childEvaluations: Number(stats['childEvaluations']),
    childGenerations: Number(stats['childGenerations']),
    childPrivate: Number(stats['childPrivate']),
  };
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
    operationId: `op-${crypto.randomUUID()}`,
  });
}

/** The cases of an authority's one engine, which run wherever the back end does. */
export function sharedChildrenCases({ name, store, within }: BackEnd): void {
  const { board, desk, foyer, hub, lobby, publicBoard, registry, team } = applicationOf(store);

  describe(`shared children, of ${name}`, () => {
    it('renders a shareable child once for every session and every root that renders it with its props', async () => {
      await within(async (authority) => {
        const engine = await authority.engine(registry());
        const alice = (await engine.login('alice')).sessionId;
        const bob = (await engine.login('bob')).sessionId;

        const hubs = [
          await renderOf(engine, alice, hub.component, { projectId: 'p1' }),
          await renderOf(engine, bob, hub.component, { projectId: 'p1' }),
          await renderOf(engine, alice, team.component, { projectId: 'p1' }),
        ];

        const refs = hubs.map((tree) => sharedIn(tree));

        expect(refs.map((each) => each.length)).toStrictEqual([1, 1, 1]);

        const [first] = refs[0] ?? [];
        for (const [ref] of refs) {
          expect(ref).toMatchObject({ child: first?.child, generation: first?.generation });
        }

        expect(first?.tree).toMatchObject({ kind: 'element', type: 'section' });
        await expect(counts(engine, board.component)).resolves.toMatchObject({
          board: 1,
          childEvaluations: 1,
        });

        // Another project's board is another child.
        const other = sharedIn(await renderOf(engine, bob, hub.component, { projectId: 'p2' }));

        expect(other[0]?.child).not.toBe(first?.child);
        await expect(counts(engine, board.component)).resolves.toMatchObject({
          board: 2,
          childEvaluations: 2,
        });
      });
    });

    it('gives a child its next generation where a commit changes what it renders, and keeps it where it renders alike', async () => {
      await within(async (authority) => {
        const engine = await authority.engine(registry());
        const alice = (await engine.login('alice')).sessionId;
        const [before] = sharedIn(
          await renderOf(engine, alice, hub.component, { projectId: 'p1' }),
        );

        await operate(engine, alice, 'actions/projects#publish', ['p1', false]);
        const [alike] = sharedIn(await renderOf(engine, alice, hub.component, { projectId: 'p1' }));

        expect(alike?.generation).toBe(before?.generation);
        await expect(counts(engine, board.component)).resolves.toMatchObject({
          board: 2,
          childEvaluations: 2,
        });

        await operate(engine, alice, 'actions/todos#rename', ['t1', 'Listed']);
        const [after] = sharedIn(
          await renderOf(engine, alice, team.component, { projectId: 'p1' }),
        );

        expect(after?.child).toBe(before?.child);
        expect(after?.generation).toBeGreaterThan(before?.generation ?? 0);
        expect(JSON.stringify(after?.tree)).toContain('Listed');
        await expect(counts(engine, board.component)).resolves.toMatchObject({
          board: 3,
          childEvaluations: 3,
        });
      });
    });

    it('renders a child for each session where its render reads the session, whatever the compile judged', async () => {
      await within(async (authority) => {
        const engine = await authority.engine(registry());
        const alice = (await engine.login('alice')).sessionId;
        const bob = (await engine.login('bob')).sessionId;

        const forAlice = await renderOf(engine, alice, lobby.component, {});
        const forBob = await renderOf(engine, bob, lobby.component, {});

        expect(sharedIn(forAlice)).toStrictEqual([]);
        expect(JSON.stringify(forAlice)).toContain('alice');
        expect(JSON.stringify(forBob)).toContain('bob');
        expect(JSON.stringify(forBob)).not.toContain('alice');
        await expect(counts(engine, board.component)).resolves.toMatchObject({ childPrivate: 1 });
      });
    });

    it('renders a child for each session where its rendering holds a client part, whatever the compile judged', async () => {
      await within(async (authority) => {
        const engine = await authority.engine(registry());
        const alice = (await engine.login('alice')).sessionId;
        const bob = (await engine.login('bob')).sessionId;

        const forAlice = await renderOf(engine, alice, desk.component, {});
        const forBob = await renderOf(engine, bob, desk.component, {});

        expect(sharedIn(forAlice)).toStrictEqual([]);
        expect(sharedIn(forBob)).toStrictEqual([]);
        expect(JSON.stringify(forBob)).toContain(fieldKey(store.title()));
        await expect(counts(engine, board.component)).resolves.toMatchObject({ childPrivate: 1 });
      });
    });

    it('renders a child for each session where it read the session and then threw, whatever the compile judged', async () => {
      await within(async (authority) => {
        const engine = await authority.engine(registry());
        const alice = (await engine.login('alice')).sessionId;

        const tree = await renderOf(engine, alice, foyer.component, {});

        expect(sharedIn(tree)).toStrictEqual([]);
        expect(JSON.stringify(tree)).toContain('alice');
        await expect(counts(engine, board.component)).resolves.toMatchObject({ childPrivate: 1 });
      });
    });

    it.each([true, false])(
      'refuses a session a root refuses, rendered and followed alike, whether the compile judged it alike for every viewer (%s) or not',
      async (sharing) => {
        await within(async (authority) => {
          const engine = await authority.engine(registry(sharing));
          const alice = (await engine.login('alice')).sessionId;
          const boardOf = async (projectId: string): Promise<RenderResult> => {
            return engine.render(alice, {
              build: BUILD,
              component: publicBoard.component,
              props: { projectId },
            });
          };

          const unpublished = await boardOf(store.unpublished);

          expect({ status: unpublished.status, tree: unpublished.tree }).toStrictEqual({
            status: 'forbidden',
            tree: null,
          });

          const published = await boardOf('p1');

          expect(published.status).toBe('rendered');

          await operate(engine, alice, 'actions/projects#publish', ['p1', false]);

          await expect(engine.watch(alice, published.frame.subscription)).resolves.toMatchObject({
            status: 'forbidden',
          });
        });
      },
    );

    it('renders every child for each session where sharing is off, as a measurement compares it with', async () => {
      await within(async (authority) => {
        const engine = await authority.engine(registry(false));
        const alice = (await engine.login('alice')).sessionId;
        const bob = (await engine.login('bob')).sessionId;

        expect(
          sharedIn(await renderOf(engine, alice, hub.component, { projectId: 'p1' })),
        ).toStrictEqual([]);
        expect(
          sharedIn(await renderOf(engine, bob, hub.component, { projectId: 'p1' })),
        ).toStrictEqual([]);
        await expect(counts(engine, board.component)).resolves.toMatchObject({
          board: 2,
          childEvaluations: 0,
        });
      });
    });

    it('keys a child by the database it renders the records of: another database’s first generation is no other’s', async () => {
      const seen: (RenderedShared | undefined)[] = [];
      for (const user of ['alice', 'bob']) {
        await within(async (authority) => {
          const engine = await authority.engine(registry());
          const session = (await engine.login(user)).sessionId;
          seen.push(
            sharedIn(await renderOf(engine, session, hub.component, { projectId: 'p1' }))[0],
          );
        });
      }
      const [one, two] = seen;

      expect(one?.generation).toBe(two?.generation);
      expect(one?.child).not.toBe(two?.child);
      expect(one?.digest).toBe(two?.digest);
    });

    it('gives a child the generation it was given before the authority restarted, where it renders alike', async () => {
      await within(async (authority) => {
        const first = await authority.engine(registry(), true);
        const alice = (await first.login('alice')).sessionId;
        const [kept] = sharedIn(await renderOf(first, alice, hub.component, { projectId: 'p1' }));
        await operate(first, alice, 'actions/todos#rename', ['t2', 'Synced']);
        const [renamed] = sharedIn(
          await renderOf(first, alice, hub.component, { projectId: 'p1' }),
        );

        const again = await authority.restarted(first, registry());
        const bob = (await again.login('bob')).sessionId;
        const [restarted] = sharedIn(
          await renderOf(again, bob, hub.component, { projectId: 'p1' }),
        );

        expect(restarted?.generation).toBe(renamed?.generation);
        expect(renamed?.generation).not.toBe(kept?.generation);

        // A change after the restart is given a generation no rendering of the database had.
        await operate(again, bob, 'actions/todos#rename', ['t2', 'Synced again']);
        const [next] = sharedIn(await renderOf(again, bob, hub.component, { projectId: 'p1' }));

        expect(next?.generation).toBeGreaterThan(renamed?.generation ?? 0);
      });
    });
  });
}
