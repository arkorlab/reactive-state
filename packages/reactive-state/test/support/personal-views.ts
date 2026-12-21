import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { onTestFinished } from 'vitest';

import type { AssertedSession } from '../../src/asserted.ts';
import { AuthorityEngine } from '../../src/authority/engine.ts';
import { Engine } from '../../src/authority/index.ts';
import type { AuthorityEngineOptions, EngineOptions, Stats } from '../../src/authority/model.ts';
import { PUMP, type PumpTimers, TAIL } from '../../src/authority/personal-jobs.ts';
import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  type OperationModule,
  type OperationReceipt,
  PROTOCOL_VERSION,
  type RenderResult,
  type RenderScope,
} from '../../src/program.ts';
import { forbidden, refuse, requireUser } from '../../src/server/index.ts';
import { followDrizzle, followedDb } from '../../src/sql/index.ts';
import type { D1Binding } from '../../src/sql/sqlite/client.ts';
import { ownD1 } from './own-d1.ts';
import { IDLE_POLL_MS } from './todo-app/build.ts';

/**
 * The application of the personal views' suites (`personal-views*.test.ts`): tables of Drizzle in a
 * D1 of the test's own (`ownD1`), which the authority follows — notes, and the grants that let a
 * user see a guarded root — roots of them and of nothing, a root that binds a field, one that reads
 * the clock, one that refuses, one of a body too large to keep and one that defers a part, and the
 * roots the pump's suite renders behind commits: one that waits for the test (`gate`), one that
 * faults or gains a field of what a note says, one of what nothing notes (`unnoted`), and one
 * whose access that decides (`moduleGuarded`); an engine of the application's own sessions on a
 * clock the test moves, whose pump of personal views wakes only as the test moves that clock on
 * (`ManualTimers`), and the renders, operations and stats a test reads.
 *
 * A read is a statement of the application's Drizzle: of a note by its id, which names its row; of
 * the grants by their user, which names no key, so that it depends on the table. An operation's
 * statement writes the D1, and the authority is told of it as it reads the log after the
 * operation, before the operation answers (`committedRevision: null`). It reads the log otherwise
 * where a kept render waits for a read, or `expireKept` begins one (`personal-fresh.ts`), and when
 * the test says so (`engine.poke()`): never on a timer while a test runs (`IDLE_POLL_MS`). An
 * engine opened again in the same test — over its file, after a restart — is of the same D1.
 */

export const BUILD = 'b_personal';
export const START = 1_000_000;
const HOUR = 3_600_000;

/** Who may see the guarded root: a row of the user's, its id made by the operation. */
const grants = sqliteTable('grants', {
  id: text().primaryKey(),
  user: text().notNull().default(''),
});

/** What each root reads: a note's text, by its id. */
const notes = sqliteTable('notes', {
  id: text().primaryKey(),
  text: text().notNull().default(''),
});

/** The seed, under its ids: the notes `a`, `b`, `f` and `g`, of their letters; no grant. */
const SEED: readonly string[] = [
  "INSERT INTO notes (id, text) VALUES ('a', 'A'), ('b', 'B'), ('f', 'F'), ('g', 'G')",
];

/** The D1 the application reads and writes through: the test's own, while it runs. */
const connection: { binding?: D1Binding | undefined } = {};

/** What the authority follows of the tables: their log, of the store `personal`. */
const follow = followDrizzle({ grants, notes }, { store: 'personal' });
const orm = drizzle(follow.client(() => connection.binding) as never, {
  schema: { grants, notes },
});
const db = followedDb(follow);

/** Makes the test's D1, connected until the test ends, unless the test made it already. */
async function connectOnce(): Promise<void> {
  if (connection.binding !== undefined) {
    return;
  }
  connection.binding = await ownD1(follow, [grants, notes], SEED);
  onTestFinished(() => {
    connection.binding = undefined;
  });
}

/** The text of the note `id`; none of a note there is not. */
async function textOf(id: string): Promise<string | undefined> {
  const [read] = await orm.select({ text: notes.text }).from(notes).where(eq(notes.id, id));
  return read?.text;
}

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

/** A note by its id, and whose view it is. */
export const note = program('components/note', async (props, $) => {
  const user = await requireUser();
  const read = await textOf(String(props['id']));
  return $.h('p', null, `${user.id}: ${read ?? ''}`);
});

/** A root of no read: its number. */
export const numbered = program('components/numbered', (props, $) =>
  $.h('p', null, String(props['n'])),
);

/** A note's text bound to a field: what each session's frame carries. */
export const field = program('components/field', (_props, $) =>
  $.client({ props: {}, slots: {}, states: { text: db.notes.where(eq(notes.id, 'a')).text } }),
);

/** The time it is rendered at: a read no commit announces the change of. */
export const clocked = program('components/clocked', (_props, $) =>
  $.h('p', null, String(Date.now())),
);

/** What a grant of the user's lets the user see, and forbidden otherwise. */
export const guarded = program('components/guarded', async (_props, $) => {
  const user = await requireUser();
  const granted = await orm.select({ id: grants.id }).from(grants).where(eq(grants.user, user.id));
  if (granted.length === 0) {
    forbidden();
  }
  return $.h('p', null, `granted to ${user.id}`);
});

/** The note `a`, refused once it says `refuse`. */
export const refusing = program('components/refusing', async (_props, $) => {
  const read = await textOf('a');
  if (read === 'refuse') {
    refuse('NOTE_REFUSED');
  }
  return $.h('p', null, read ?? '');
});

/** Text of `size` characters. */
export const sized = program('components/sized', (props, $) =>
  $.h('p', null, 'x'.repeat(Number(props['size']))),
);

/** The note `a` inside a `<Suspense>`, which a render may defer. */
export const suspended = program('components/suspended', (_props, $) => {
  const part = $.h(componentRef(note.component), { id: 'a' });
  return $.h(moduleRef('react', 'Suspense'), { fallback: 'Loading' }, part);
});

/** What `gated` waits for before it answers: open unless the test closes it. */
class Gate {
  #held: PromiseWithResolvers<undefined> | undefined;
  /** How many evaluations reached the gate. */
  reached = 0;

  /** What an evaluation awaits. */
  async passed(): Promise<void> {
    this.reached += 1;
    await this.#held?.promise;
  }

  /** Holds every evaluation that reaches the gate from now on, until `open`. */
  close(): void {
    this.#held = Promise.withResolvers<undefined>();
  }

  /** Lets every evaluation held at the gate go on, and those after it pass. */
  open(): void {
    this.#held?.resolve(undefined);
    this.#held = undefined;
  }
}

export const gate = new Gate();

/** The note `g`, once the gate lets its evaluation on. */
export const gated = program('components/gated', async (_props, $) => {
  await gate.passed();
  const user = await requireUser();
  const read = await textOf('g');
  return $.h('p', null, `${user.id}: ${read ?? ''}`);
});

/** The note `f`, a fault where it says `fault`, a field where it says `field`. */
export const shifting = program('components/shifting', async (_props, $) => {
  const read = await textOf('f');
  if (read === 'fault') {
    throw new Error('The note says so.');
  }
  if (read === 'field') {
    return $.client({
      props: {},
      slots: {},
      states: { text: db.notes.where(eq(notes.id, 'f')).text },
    });
  }
  return $.h('p', null, read ?? '');
});

/** What a module of the application keeps, which nothing notes: the test changes it. */
export const moduleState = { value: 'one' };

/** The note `a`, and what the module keeps, which no commit announces the change of. */
export const unnoted = program('components/unnoted', async (_props, $) => {
  const read = await textOf('a');
  return $.h('p', null, `${read ?? ''} ${moduleState.value}`);
});

/**
 * What the user is shown where what the module keeps lets the user see it, and forbidden where it
 * says `revoked`: an access decided by what nothing notes, not by a row the authority follows.
 */
export const moduleGuarded = program('components/module-guarded', async (_props, $) => {
  const user = await requireUser();
  if (moduleState.value === 'revoked') {
    forbidden();
  }
  return $.h('p', null, `shown to ${user.id}`);
});

/** A root of no read of its own, around the guarded one: a component the memo keeps of its own. */
export const aroundGuarded = program('components/around-guarded', (_props, $) =>
  $.h('div', null, $.h(componentRef(moduleGuarded.component), {})),
);

/** The notes `a` and `b`, each a component of its own, which the memo keeps apart. */
export const pair = program('components/pair', (_props, $) => {
  const a = $.h(componentRef(note.component), { id: 'a' });
  return $.h('div', null, a, $.h(componentRef(note.component), { id: 'b' }));
});

/** The note `a`, and a fault where what the module keeps says `fault`, which nothing notes. */
export const flaky = program('components/flaky', async (_props, $) => {
  const read = await textOf('a');
  if (moduleState.value === 'fault') {
    throw new Error('The module says so.');
  }
  return $.h('p', null, read ?? '');
});

/** How many times `tally` was evaluated: what a test reads between two calls of its own. */
export const tallied = { count: 0 };

/** The note `a`, of whatever props, its evaluations counted (`tallied`). */
export const tally = program('components/tally', async (props, $) => {
  tallied.count += 1;
  const read = await textOf('a');
  return $.h('p', null, `${String(props['n'])}: ${read ?? ''}`);
});

/** A part of a local state of a site's — no field — which a view may show otherwise than at first. */
export const sited = program('components/sited', async (_props, $) => {
  const read = await textOf('a');
  return $.client({
    props: {},
    sites: {
      d0: {
        inputs: ['choice'],
        render: ({ choice }) => $.h('p', null, `${read ?? ''}:${JSON.stringify(choice)}`),
      },
    },
    slots: {},
    states: { choice: null },
  });
});

const PROGRAMS = [
  note,
  numbered,
  field,
  clocked,
  guarded,
  refusing,
  sized,
  suspended,
  gated,
  shifting,
  unnoted,
  sited,
  tally,
  pair,
  flaky,
  moduleGuarded,
  aroundGuarded,
];

/** The application's operations, each one statement of its Drizzle: `grant` makes the grant's id. */
const OPERATIONS: Readonly<Record<string, OperationModule>> = {
  notes: {
    async grant(user: unknown): Promise<void> {
      await orm.insert(grants).values({ id: crypto.randomUUID(), user: String(user) });
    },
    async revoke(user: unknown): Promise<void> {
      await orm.delete(grants).where(eq(grants.user, String(user)));
    },
    async write(id: unknown, written: unknown): Promise<void> {
      await orm
        .update(notes)
        .set({ text: String(written) })
        .where(eq(notes.id, String(id)));
    },
  },
};

/** `user`'s session, as the application's server asserts it under `key`, until `expires`. */
export function asserted(
  user = 'alice',
  key = `k-${user}`,
  expires = START + HOUR,
): AssertedSession {
  return { expires, id: key, user };
}

/** A timer the pump set: when it is due, by the test's clock, and what it runs. */
interface Pending {
  readonly at: number;
  readonly run: () => Promise<void>;
}

/**
 * The timers the pump of personal views wakes by (`PUMP`), on the test's clock: none fires but as
 * the test moves the clock on past it (`elapse`), each awaited — the pump's turn with it — in the
 * order they are due.
 */
export class ManualTimers implements PumpTimers {
  readonly #clock: { now: number };
  readonly #pending = new Map<number, Pending>();
  #ids = 0;

  readonly set = (run: () => Promise<void>, ms: number): number => {
    this.#ids += 1;
    this.#pending.set(this.#ids, { at: this.#clock.now + ms, run });
    return this.#ids;
  };

  readonly clear = (handle: unknown): void => {
    this.#pending.delete(handle as number);
  };

  constructor(clock: { now: number }) {
    this.#clock = clock;
  }

  /** The timer due first, by `end` at the latest. */
  #first(end: number): [number, Pending] | undefined {
    let first: [number, Pending] | undefined;
    for (const pending of this.#pending) {
      if (pending[1].at <= end && (first === undefined || pending[1].at < first[1].at)) {
        first = pending;
      }
    }
    return first;
  }

  /** How long from now each timer pending is due, the soonest first. */
  delays(): readonly number[] {
    return [...this.#pending.values()]
      .map(({ at }) => at - this.#clock.now)
      .toSorted((a, b) => a - b);
  }

  /**
   * Moves the clock on by `ms`, running each timer due on the way — those its runs set too — at the
   * time it is due, the soonest first, each awaited.
   */
  async elapse(ms: number): Promise<void> {
    const end = this.#clock.now + ms;
    for (let runs = 0; runs < 100_000; runs += 1) {
      const next = this.#first(end);
      if (next === undefined) break;
      this.#pending.delete(next[0]);
      this.#clock.now = Math.max(this.#clock.now, next[1].at);
      await next[1].run();
    }
    this.#clock.now = end;
  }
}

export interface Opened {
  readonly engine: AuthorityEngine;
  /** Moves the authority's clock on by `ms`, running none of the pump's timers. */
  readonly advance: (ms: number) => void;
  /** The pump's timers (`ManualTimers`). */
  readonly timers: ManualTimers;
  /** Moves the authority's clock on by `ms`, running the pump's timers due on the way. */
  readonly elapse: (ms: number) => Promise<void>;
  /**
   * A render of `root` that may be answered of what the authority keeps, presenting `KEPT_FENCE` as
   * a kept root's entry does (`kept: { fence }`).
   */
  readonly kept: (
    session: unknown,
    root: ComponentProgram,
    props?: Readonly<Record<string, string | number>>,
  ) => Promise<RenderResult>;
  /** A render of `root` as any other: not kept. */
  readonly fresh: (
    session: unknown,
    root: ComponentProgram,
    props?: Readonly<Record<string, string | number>>,
  ) => Promise<RenderResult>;
  /** The server operation `notes.<name>` of `args`, for `session`. */
  readonly operate: (
    session: unknown,
    name: string,
    ...args: string[]
  ) => Promise<OperationReceipt>;
  readonly stats: () => Promise<Stats>;
}

/**
 * The fence a kept render of the suites presents (`KeptFence`): one value throughout, as of a
 * deployment's cache none of whose tags of the reader's kept roots was expired.
 */
const KEPT_FENCE = { fence: 'kept-fence' } as const;

/**
 * An engine of the application, of its own sessions unless `options` says otherwise, on a clock the
 * test moves from `START` — `now` shared with an engine the test opens again of the same file —
 * whose pump wakes as the test moves the clock on (`elapse`), and not otherwise; closed as the test
 * ends. Of another build where `build` says so, its programs the same. Over the test's D1, made for
 * its first engine, the log read once before it is answered: the first read of an authority that
 * kept no place in the log is a commit of every table, before any view is kept, and one opened
 * again over its file reads on from the place it kept. Over the SQLite `options.sql` where it
 * names one — a driver a test makes fail — and of `options.filename`, or memory, else.
 */
export async function openedOf(
  options: Partial<EngineOptions> & { readonly sql?: AuthorityEngineOptions['sql'] } = {},
  given?: { now: number },
  build = BUILD,
): Promise<Opened> {
  await connectOnce();
  const clock = given ?? { now: START };
  const timers = new ManualTimers(clock);
  const { sql, ...rest } = options;
  const application = {
    buildId: build,
    clock: () => clock.now,
    database: db,
    externalPollMs: IDLE_POLL_MS,
    operations: OPERATIONS,
    programs: PROGRAMS.map((each) => ({ ...each, buildId: build })),
    sessions: 'asserted',
    [PUMP]: timers,
    // The logs' reads on timers of their own, which the test never moves: every view reads a
    // store, and the logs are read where a render waits for a read or the test pokes, as before.
    [TAIL]: new ManualTimers(clock),
    ...rest,
  };
  const engine =
    sql === undefined
      ? new Engine(application as EngineOptions)
      : new AuthorityEngine({ ...application, sql } as AuthorityEngineOptions);
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  let operations = 0;
  const render = (kept: boolean) => {
    return async (
      session: unknown,
      root: ComponentProgram,
      props: Readonly<Record<string, string | number>> = {},
    ): Promise<RenderResult> => {
      const asked = { build, component: root.component, props };
      return engine.render(session, kept ? { ...asked, kept: KEPT_FENCE } : asked);
    };
  };
  return {
    advance: (ms) => {
      clock.now += ms;
    },
    elapse: async (ms) => timers.elapse(ms),
    engine,
    fresh: render(false),
    kept: render(true),
    operate: async (session, name, ...args) => {
      operations += 1;
      return engine.operate(session, {
        args: args.map((json) => ({ json })),
        build,
        module: 'notes',
        name,
        operationId: `op-${String(operations)}`,
      });
    },
    stats: async () => engine.stats(),
    timers,
  };
}

/** What `after` counts more than `before` of each of `keys`. */
export function counted<K extends keyof Stats>(
  before: Stats,
  after: Stats,
  keys: readonly K[],
): Readonly<Record<K, number>> {
  return Object.fromEntries(
    keys.map((key) => [key, Number(after[key]) - Number(before[key])]),
  ) as Record<K, number>;
}

/** The text a render's tree shows, as JSON. */
export function shown(result: RenderResult): string {
  return JSON.stringify(result.tree);
}
