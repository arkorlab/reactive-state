import { describe, expect, it, onTestFinished } from 'vitest';

import { Engine } from '../src/authority/index.ts';
import {
  type ComponentProgram,
  componentRef,
  PROTOCOL_VERSION,
  type Rendered,
  type RenderedShared,
  type RenderScope,
} from '../src/program.ts';
import { boolean, database, table, text } from '../src/server/index.ts';
import { textOf } from './support/frames.ts';

/**
 * A shared child's rendering is kept, and every session and every root that renders the child takes
 * the one kept: it is evaluated again only once a commit changes what it read, and it is given a new
 * generation only where it then renders as it did not. Against an application of its own: a title
 * that reads a project and renders its name alone, in two roots, and the writes that follow.
 */

const BUILD = 'b_shared_children_reuse';

const db = database(
  {
    notes: table({ body: text({ maxLength: 200 }) }),
    projects: table({ starred: boolean(), title: text({ maxLength: 200 }) }),
  },
  {
    seed: {
      notes: { n1: { body: 'First' } },
      projects: { p1: { starred: false, title: 'Development' } },
    },
  },
);

/** The root a render of the page is asked for: `page` and `other` each render the one child. */
const ROOTS = ['components/page', 'components/other'] as const;

/** A component as a test writes one: of `build`, with no state and no write. */
function program(
  component: string,
  evaluate: ComponentProgram['evaluate'],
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

/** The shared child a tree holds, where it holds one. */
function sharedIn(tree: Rendered): RenderedShared | undefined {
  if (typeof tree !== 'object' || tree === null) {
    return undefined;
  }
  if (Array.isArray(tree)) {
    for (const item of tree as readonly Rendered[]) {
      const found = sharedIn(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  const node = tree as Exclude<Rendered, readonly Rendered[]>;
  if (typeof node !== 'object' || node === null) {
    return undefined;
  }
  if (node.kind === 'shared') {
    return node;
  }
  return node.kind === 'element' || node.kind === 'fragment' ? sharedIn(node.children) : undefined;
}

/** An authority of the application, and how many times its shared child was evaluated. */
function application() {
  let evaluations = 0;
  let viewers = 0;
  let writes = 0;
  const title = program(
    'components/title',
    async (props: Readonly<Record<string, unknown>>, $: RenderScope) => {
      evaluations += 1;
      const project = await db.projects.get(String(props['projectId']));
      return $.h('h1', null, project?.title ?? 'none');
    },
    true,
  );
  const roots = [
    program(ROOTS[0], (_props, $) =>
      $.h('main', null, $.h(componentRef(title.component), { projectId: 'p1' })),
    ),
    program(ROOTS[1], (_props, $) =>
      $.h('aside', null, $.h(componentRef(title.component), { projectId: 'p1' })),
    ),
  ];
  const engine = new Engine({
    buildId: BUILD,
    database: db,
    operations: {
      'actions/notes': {
        async edit(id: unknown, body: unknown): Promise<void> {
          await db.transaction(async () => {
            await db.notes.update(String(id), { body: String(body) });
          });
        },
      },
      'actions/projects': {
        async rename(id: unknown, name: unknown): Promise<void> {
          await db.transaction(async () => {
            await db.projects.update(String(id), { title: String(name) });
          });
        },
        async star(id: unknown): Promise<void> {
          await db.transaction(async () => {
            await db.projects.update(String(id), { starred: true });
          });
        },
      },
    },
    programs: [title, ...roots],
  });
  onTestFinished(async () => {
    await engine.close();
  });

  /**
   * What a session of its own is shown of the child, by `root`: of props of its own, which the root
   * ignores, so that no root's rendering kept for another session stands in for the child's.
   */
  async function shown(root: (typeof ROOTS)[number] = ROOTS[0]) {
    const session = (await engine.login('alice')).sessionId;
    viewers += 1;
    const { status, tree } = await engine.render(session, {
      build: BUILD,
      component: root,
      props: { viewer: viewers },
    });
    const shared = sharedIn(tree);

    expect(status).toBe('rendered');

    if (shared === undefined) {
      throw new Error('The render holds no shared child.');
    }
    const { digest, generation, tree: child } = shared;

    return { digest, generation, text: textOf(child) };
  }

  /** A write a session makes of the module's operation, with its arguments. */
  async function write(module: string, name: string, ...args: readonly string[]): Promise<void> {
    const session = (await engine.login('bob')).sessionId;
    writes += 1;
    await engine.operate(session, {
      args: args.map((json) => ({ json })),
      build: BUILD,
      module,
      name,
      operationId: `write-${String(writes)}`,
    });
  }

  /** What the authority counts of the shared children. */
  async function counted() {
    const { childEvaluations, childGenerations, childPrivate, childReferences } =
      await engine.stats();

    return { childEvaluations, childGenerations, childPrivate, childReferences };
  }

  return { counted, evaluations: () => evaluations, shown, write };
}

describe('the rendering a shared child keeps', () => {
  it('is evaluated once for every session and every root that renders the child', async () => {
    const { counted, evaluations, shown } = application();

    const first = await shown();
    const second = await shown();
    const third = await shown(ROOTS[1]);

    expect(first.text).toBe('Development');
    // One rendering, handed to two sessions of the one root and to a session of the other.
    expect(second).toStrictEqual(first);
    expect(third).toStrictEqual(first);
    expect(evaluations()).toBe(1);
    await expect(counted()).resolves.toStrictEqual({
      childEvaluations: 1,
      childGenerations: 1,
      childPrivate: 0,
      childReferences: 3,
    });
  });

  it('is kept through a commit to what the child did not read', async () => {
    const { counted, evaluations, shown, write } = application();

    const before = await shown();

    await write('actions/notes', 'edit', 'n1', 'Second');

    const after = await shown(ROOTS[1]);

    expect(after).toStrictEqual(before);
    expect(evaluations()).toBe(1);
    await expect(counted()).resolves.toStrictEqual({
      childEvaluations: 1,
      childGenerations: 1,
      childPrivate: 0,
      childReferences: 2,
    });
  });

  it('is rendered again, once, after a commit to the row the child read, and given a new generation', async () => {
    const { counted, evaluations, shown, write } = application();

    const before = await shown();

    await write('actions/projects', 'rename', 'p1', 'Shipping');

    const after = await shown();
    const other = await shown(ROOTS[1]);

    expect(after.text).toBe('Shipping');
    expect(after.generation).toBeGreaterThan(before.generation);
    expect(after.digest).not.toBe(before.digest);
    expect(other).toStrictEqual(after);
    expect(evaluations()).toBe(2);
    await expect(counted()).resolves.toStrictEqual({
      childEvaluations: 2,
      childGenerations: 2,
      childPrivate: 0,
      childReferences: 3,
    });
  });

  it('keeps its generation after a commit to what it read that left it rendering as it did', async () => {
    const { counted, evaluations, shown, write } = application();

    const before = await shown();

    // The child reads the project and renders its title alone: starring it changes the former.
    await write('actions/projects', 'star', 'p1');

    const after = await shown();

    expect(after).toStrictEqual(before);
    expect(evaluations()).toBe(2);
    await expect(counted()).resolves.toMatchObject({ childEvaluations: 2, childGenerations: 1 });
  });
});
