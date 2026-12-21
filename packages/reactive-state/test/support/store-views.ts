import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text as column } from 'drizzle-orm/sqlite-core';
import { onTestFinished } from 'vitest';

import type { ExternalChanges, ExternalStore } from '../../src/authority/external.ts';
import type { EngineOptions, Stats } from '../../src/authority/model.ts';
import { Engine } from '../../src/authority/node-engine.ts';
import { PUMP } from '../../src/authority/personal-jobs.ts';
import {
  type ComponentProgram,
  componentRef,
  type OperationReceipt,
  PROTOCOL_VERSION,
  type RenderResult,
} from '../../src/program.ts';
import { requireUser } from '../../src/server/index.ts';
import { followDrizzle, followedDb } from '../../src/sql/index.ts';
import { localD1 } from '../../src/sql/sqlite/local-d1.ts';
import { followInternals, logStore, ownStore, readingThrough } from './follow-store.ts';
import { ManualTimers, START } from './personal-views.ts';

/**
 * The application of the suites of personal views of a table read through a store
 * (`personal-views-external.test.ts`, `personal-views-pump-store.test.ts`,
 * `personal-views-idle.test.ts`): items in D1, of a file in D1's shape here, whose reads note no
 * clock, followed (`followDrizzle`); a root of an item, one of an item beside another's label, a
 * component of its own or a shared child, and one of no table; an engine of the application's
 * own sessions on a clock the test moves, whose log's reads the test counts, fails, holds back or
 * rewrites (`Reads`), and whose pump of personal views wakes as the test says (`ManualTimers`).
 */

const BUILD = 'b_personal_external';
/** The log's interval: long enough that no timer reads it in a test, and two of it under 30 s. */
export const EVERY_MS = 10_000;
/** How long after a read, or an evaluation, began a view is answered of it: two intervals. */
export const FRESH_MS = 2 * EVERY_MS;

/** The application's items, which its own database holds and logs. */
const items = sqliteTable('items', { id: column().primaryKey(), title: column().notNull() });
const DDL = [
  'CREATE TABLE items (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)',
  "INSERT INTO items VALUES ('one', 'first'), ('two', 'second')",
];

/** The application's D1, what follows it, and its Drizzle of it. */
async function d1Of() {
  const follow = followDrizzle({ items });
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  const statements = [...DDL, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  const orm = drizzle(follow.client(binding) as never, { schema: { items } });
  return { binding, follow, orm };
}

type Setup = Awaited<ReturnType<typeof d1Of>>;

/** The title of the item `id`, of `setup`'s Drizzle. */
async function titleOf(setup: Setup, id: string): Promise<string> {
  const [item] = await setup.orm.select({ title: items.title }).from(items).where(eq(items.id, id));
  return item?.title ?? '';
}

function programOf(component: string, evaluate: ComponentProgram['evaluate']): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate,
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

/**
 * The roots of `setup`: of the item its props name — whose view it is, and the item's title — and
 * of that item beside the label of the item `two`, a component of its own, which the memo keeps
 * apart from the root, or a shared child, every viewer's (`shared-beside`); and one of its props
 * alone, which reads no table (`plain`).
 */
function programsOf(setup: Setup): readonly ComponentProgram[] {
  const besideOf = (label: string): ComponentProgram['evaluate'] => {
    return async (props, $) => {
      const user = await requireUser();
      const title = await titleOf(setup, String(props['id']));
      return $.h('div', null, `${user.id}: ${title}`, $.h(componentRef(label), { id: 'two' }));
    };
  };
  const label: ComponentProgram['evaluate'] = async (props, $) =>
    $.h('span', null, await titleOf(setup, String(props['id'])));
  return [
    programOf('components/item', async (props, $) => {
      const user = await requireUser();
      return $.h('p', null, `${user.id}: ${await titleOf(setup, String(props['id']))}`);
    }),
    programOf('components/label', label),
    programOf('components/beside', besideOf('components/label')),
    { ...programOf('components/shared-label', label), shareable: true },
    programOf('components/shared-beside', besideOf('components/shared-label')),
    programOf('components/plain', (props, $) => $.h('p', null, String(props['id']))),
  ];
}

/** What the test does to the reads of the log: counts them, fails them, holds them back. */
export interface Reads {
  count: number;
  /** Where a read asked from in the log, each read's first page first. */
  readonly since: number[];
  fail: boolean;
  /** What every read waits for before it reads, where the test holds the reads back. */
  held: Promise<void> | undefined;
  /** What the log's page says otherwise than the log does: a gap, another log. */
  page: ((page: ExternalChanges) => ExternalChanges) | undefined;
}

/** Holds every read of the log back until the returned function is called, as the test ends too. */
export function holdReads(reads: Reads): () => void {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  reads.held = promise;
  const release = () => {
    reads.held = undefined;
    resolve(undefined);
  };
  onTestFinished(release);
  return release;
}

/**
 * A store of the follow's own log, made anew as each authority starts, whose reads the test counts,
 * fails, holds back or rewrites (`Reads`).
 */
function storeOf(setup: Setup, reads: Reads): () => ExternalStore {
  return () => {
    const own = ownStore(setup.follow);
    return logStore(async (since, limit) => {
      reads.count += 1;
      reads.since.push(since);
      await reads.held;
      if (reads.fail) throw new Error('The log could not be read.');
      const page = await own.changes(since, limit);
      return reads.page === undefined ? page : reads.page(page);
    });
  };
}

/** A file for an authority's database, removed as the test ends. */
export async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-external-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

/** The application's database, and what the test does to the reads of its log. */
export interface Application {
  readonly reads: Reads;
  readonly setup: Setup;
}

export async function application(): Promise<Application> {
  const setup = await d1Of();
  const reads: Reads = { count: 0, fail: false, held: undefined, page: undefined, since: [] };
  return { reads, setup };
}

/** An engine of the application, and what a test asks of it (`engineOf`). */
export interface StoreEngine {
  readonly advance: (ms: number) => void;
  /** A render of the item `id` beside the label of `two` that may be answered of what is kept. */
  readonly beside: (session: unknown, id: string) => Promise<RenderResult>;
  readonly clock: { now: number };
  /** Moves the clock on by `ms`, running the pump's timers due on the way, where it has them. */
  readonly elapse: (ms: number) => Promise<void>;
  readonly engine: Engine;
  /** A render of the item `id` that may be answered of what the authority keeps. */
  readonly kept: (session: unknown, id: string) => Promise<RenderResult>;
  /** A render of the root `component`, of the item `id`, that may be answered of what is kept. */
  readonly keptOf: (session: unknown, component: string, id: string) => Promise<RenderResult>;
  readonly operate: (session: unknown, ...args: string[]) => Promise<OperationReceipt>;
  readonly stats: () => Promise<Stats>;
  readonly timers: ManualTimers;
  /** Writes the item's title straight to the application's database: one entry of its log. */
  readonly write: (id: string, title: string) => Promise<void>;
}

/** Where an engine's database is, and the clock it shares with the one opened before it. */
export interface Again {
  readonly filename: string;
  readonly clock: { now: number };
}

/**
 * An engine of the application's own sessions over `app`'s database, on a clock the test moves —
 * whose log was read once, so that it has a place in it — or one opened again over the file of the
 * one before (`again`), sharing its clock, which has read nothing yet; and the renders, operations
 * and writes a test asks of it. Its pump of personal views, and the reads of its log the tail
 * times on Node, run as the test moves the clock on (`elapse`), and not otherwise: of the
 * runtime's timers, a check an answer 20 s after a view's evaluation asks for would run between two
 * of the test's calls, as it may. Its log is read every `everyMs` while anything follows it; of
 * `options` besides, where a test gives any — its report (`diagnosticsEveryMs`).
 */
export async function engineOf(
  { reads, setup }: Application,
  again?: Again,
  everyMs: number = EVERY_MS,
  options: Partial<EngineOptions> = {},
): Promise<StoreEngine> {
  const clock = again?.clock ?? { now: START };
  const timers = new ManualTimers(clock);
  const programs = programsOf(setup);
  const engine = new Engine({
    buildId: BUILD,
    clock: () => clock.now,
    database: readingThrough(followedDb(setup.follow), {
      [followInternals(setup.follow).storeName]: storeOf(setup, reads),
    }),
    externalPollMs: everyMs,
    operations: {
      items: {
        async retitle(id: unknown, title: unknown): Promise<void> {
          await setup.orm
            .update(items)
            .set({ title: String(title) })
            .where(eq(items.id, String(id)));
        },
      },
    },
    programs,
    sessions: 'asserted',
    ...(again !== undefined && { filename: again.filename }),
    [PUMP]: timers,
    ...options,
  } as EngineOptions);
  onTestFinished(async () => {
    await engine.close();
  });
  if (again === undefined) await engine.poke();
  reads.count = 0;
  reads.since.length = 0;
  let operations = 0;
  const render = async (session: unknown, component: string, id: string): Promise<RenderResult> => {
    // The fence a kept root's entry presents, one value throughout (`KeptFence`).
    const root = { build: BUILD, component, kept: { fence: 'kept-fence' }, props: { id } };
    return engine.render(session, root);
  };
  return {
    advance: (ms) => {
      clock.now += ms;
    },
    beside: async (session, id) => render(session, 'components/beside', id),
    clock,
    elapse: async (ms) => timers.elapse(ms),
    engine,
    kept: async (session, id) => render(session, 'components/item', id),
    keptOf: async (session, component, id) => render(session, component, id),
    operate: async (session, ...args) => {
      operations += 1;
      return engine.operate(session, {
        args: args.map((json) => ({ json })),
        build: BUILD,
        module: 'items',
        name: 'retitle',
        operationId: `op-${String(operations)}`,
      });
    },
    stats: async () => engine.stats(),
    timers,
    write: async (id, title) => {
      await setup.binding.prepare('UPDATE items SET title = ? WHERE id = ?').bind(title, id).run();
    },
  };
}
