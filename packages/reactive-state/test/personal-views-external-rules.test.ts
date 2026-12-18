import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text as column } from 'drizzle-orm/sqlite-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import { Engine } from '../src/authority/node-engine.ts';
import {
  type ComponentProgram,
  componentRef,
  PROTOCOL_VERSION,
  type RenderResult,
} from '../src/program.ts';
import { requireUser } from '../src/server/index.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { localD1 } from '../src/sql/sqlite/local-d1.ts';
import { followInternals, logStore, ownStore, readingThrough } from './support/follow-store.ts';
import { clientOf } from './support/frames.ts';
import { asserted, counted, shown, START } from './support/personal-views.ts';

/**
 * Two rules of a kept view of a table read through a store, each of what a commit does not mark:
 *
 * - a field's write to a row marks, in its commit, what read the row by the keys its condition
 *   names, and the rest — a read of it by another of its table's keys — only as the log is read
 *   after it, which its receipt waits for a second at most: so the write holds every user's views
 *   to that read (`writeOf`);
 * - a view's own evaluation is as current as its start only where it took nothing kept from before
 *   it — of the memo, or a shared child's rendering — which is as current as the last read of the
 *   logs that would have marked it (`keptRender`).
 */

const BUILD = 'b_personal_external_rules';
const EVERY_MS = 10_000;
const FRESH_MS = 2 * EVERY_MS;
const SET_TITLE = 'u_title';
const EDITOR = 'components/editor';
/** How long a render that waits for the log is given before the test says it waits. */
const WAITING_MS = 50;

/** The application's items, by their id and by their slug, both keys of the table. */
const items = sqliteTable('items', {
  id: column().primaryKey(),
  slug: column().notNull().unique(),
  title: column().notNull(),
});
const DDL = [
  'CREATE TABLE items (id TEXT PRIMARY KEY NOT NULL, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL)',
  "INSERT INTO items VALUES ('one', 'a', 'first')",
];

/** A component as the test writes one. */
function program(
  component: string,
  evaluate: ComponentProgram['evaluate'],
  more: Partial<ComponentProgram> = {},
): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
    ...more,
  };
}

/**
 * The application's D1, a store of its log whose reads the test holds back, and an engine of the
 * application's own sessions on a clock the test moves, whose log was read once.
 */
async function opened() {
  const follow = followDrizzle({ items });
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  const statements = [...DDL, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  const orm = drizzle(follow.client(binding) as never, { schema: { items } });
  const reads = { count: 0, held: undefined as Promise<void> | undefined };
  const db = readingThrough(followedDb(follow), {
    [followInternals(follow).storeName]: () => {
      const own = ownStore(follow);
      return logStore(async (since, limit) => {
        reads.count += 1;
        await reads.held;
        return own.changes(since, limit);
      });
    },
  });
  /** The title of the item `one`, read by its id. */
  const titleById = async () => {
    const [item] = await orm.select().from(items).where(eq(items.id, 'one'));
    return item?.title ?? '';
  };
  const child = program('components/child', async (_props, $) => $.h('p', null, await titleById()));
  const sharedChild = program(
    'components/shared-child',
    async (_props, $) => $.h('p', null, await titleById()),
    { shareable: true },
  );
  const programs = [
    child,
    sharedChild,
    // The item's title, read by its slug: no key the editor's condition names.
    program('components/by-slug', async (props, $) => {
      const user = await requireUser();
      const [item] = await orm
        .select()
        .from(items)
        .where(eq(items.slug, String(props['slug'])));
      return $.h('p', null, `${user.id}: ${item?.title ?? ''}`);
    }),
    // The item's title bound to a state, by its id: what writes the row.
    program(
      EDITOR,
      (_props, $) => {
        const row = db.items.where(eq(items.id, 'one'));
        return $.client({ props: {}, slots: {}, states: { title: row.title } });
      },
      { updaters: { [SET_TITLE]: { keys: ['title'], kind: 'set' } }, writable: ['title'] },
    ),
    ...['p1', 'p2'].map((name) =>
      program(`components/${name}`, (_props, $) => $.h(componentRef(child.component), {})),
    ),
    ...['s1', 's2'].map((name) =>
      program(`components/${name}`, (_props, $) => $.h(componentRef(sharedChild.component), {})),
    ),
  ];
  const clock = { now: START };
  const engine = new Engine({
    buildId: BUILD,
    clock: () => clock.now,
    database: db,
    externalPollMs: EVERY_MS,
    programs,
    sessions: 'asserted',
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  reads.count = 0;
  const kept = async (
    session: unknown,
    component: string,
    props: Readonly<Record<string, string>> = {},
  ): Promise<RenderResult> => {
    const root = { build: BUILD, component: `components/${component}`, kept: true, props };
    return engine.render(session, root);
  };
  return {
    advance: (ms: number) => {
      clock.now += ms;
    },
    binding,
    engine,
    /** Holds every read of the log back until the returned function is called. */
    holdReads: () => {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      reads.held = promise;
      const release = () => {
        reads.held = undefined;
        resolve(undefined);
      };
      onTestFinished(release);
      return release;
    },
    kept,
    reads,
    /** Writes the item's title straight to the application's database: one entry of its log. */
    write: async (title: string) => {
      await binding.prepare("UPDATE items SET title = ? WHERE id = 'one'").bind(title).run();
    },
  };
}

/** Settles with `'waiting'` a while after: what a render that waits loses a race to. */
async function aWhile(): Promise<'waiting'> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve('waiting');
    }, WAITING_MS);
  });
}

describe('a field’s write to a row', () => {
  it('has the writer’s next kept render of the row, read by another key, wait for the read after it, though that read was late for the receipt', async () => {
    const { engine, holdReads, kept } = await opened();
    const alice = asserted();
    await kept(alice, 'by-slug', { slug: 'a' });
    const editor = await engine.render(alice, { build: BUILD, component: EDITOR, props: {} });
    const { title } = clientOf(editor.tree, EDITOR).part.states;
    const binding = title !== undefined && 'binding' in title ? title.binding : undefined;
    const release = holdReads();

    // The write's answer waits a second for the read of the log, which is held back past it.
    await engine.update(alice, {
      binding,
      operationId: 'write-1',
      updaterId: SET_TITLE,
      value: 'written by a field',
    });
    const waiting = kept(alice, 'by-slug', { slug: 'a' });
    const raced = await Promise.race([waiting, aWhile()]);
    release();

    expect(raced).toBe('waiting');
    expect(shown(await waiting)).toContain('alice: written by a field');
  });
});

describe('a kept view of what its evaluation took kept from before it', () => {
  it.each([
    ['the memo', 'p1', 'p2'],
    ['a shared child', 's1', 's2'],
  ])('is current as of the last read, not of its own start: of %s', async (_, first, second) => {
    const { advance, kept, reads, write } = await opened();
    const alice = asserted();
    await kept(alice, first);
    await write('written by the application');
    advance(FRESH_MS + 1);

    // Evaluated: what the first root kept of the child, of before the write, is taken.
    const taken = await kept(alice, second);
    const before = reads.count;
    const again = await kept(alice, second);

    expect(shown(taken)).toContain('first');
    expect(reads.count - before).toBe(1);
    expect(shown(again)).toContain('written by the application');
  });
});

describe('a reader expireKept was asked of, after a write straight to the database', () => {
  it('is shown the write past a shared child’s rendering of before it, which the memo’s eviction leaves', async () => {
    const { engine, holdReads, kept, write } = await opened();
    const alice = asserted();
    await kept(alice, 's1');
    await write('written by the application');
    const release = holdReads();

    engine.expireKept({ session: alice });
    const waiting = kept(alice, 's1');
    const raced = await Promise.race([waiting, aWhile()]);
    release();

    expect(raced).toBe('waiting');
    expect(shown(await waiting)).toContain('written by the application');
  });
});

describe('the counts of such a render', () => {
  it('count one read and one evaluation', async () => {
    const { advance, engine, kept, write } = await opened();
    const alice = asserted();
    await kept(alice, 'p1');
    await write('written by the application');
    advance(FRESH_MS + 1);
    await kept(alice, 'p2');
    const before = await engine.stats();

    await kept(alice, 'p2');

    expect(
      counted(before, await engine.stats(), ['personalAnswers', 'personalReads', 'renders']),
    ).toStrictEqual({ personalAnswers: 0, personalReads: 1, renders: 1 });
  });
});
