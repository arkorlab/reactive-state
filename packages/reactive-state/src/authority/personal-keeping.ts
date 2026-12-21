import type { ExternalTail } from './external-tail.ts';
import type { Core, ExternalHost } from './model.ts';
import type { Keeping } from './personal-answer.ts';
import { PresentedFences } from './personal-fences.ts';
import { PersonalFresh } from './personal-fresh.ts';
import { PersonalJobs, type PumpTimers } from './personal-jobs.ts';
import { LettingGo, PersonalNotices } from './personal-notices.ts';
import { heldFor, rerendered } from './personal-render.ts';
import { PersonalStore } from './personal-store.ts';
import { PersonalTrust } from './personal-trust.ts';
import { PersonalViews } from './personal-views.ts';
import type { Queue } from './queue.ts';
import type { SharedChildren } from './shared-children.ts';
import type { SqlDriver } from './sql.ts';

/**
 * What a kept render is answered with, made of the engine's parts as the authority starts: the
 * views kept, read of the authority's SQLite once it is open; what holds those that read a table
 * through a store to the reads of the logs; the pump that evaluates them behind their marks, in
 * the engine's queue; what trusts their rows again once a mark of them could not be written; and
 * what tells each user's open streams of the user's views that changed, or that it let go of.
 */

/** What the personal views of an engine are made with. */
export interface KeepingOptions {
  readonly sql: SqlDriver;
  /** The tables read through a store: a view that read one is answered after a read of the logs. */
  readonly external: ReadonlySet<string>;
  readonly tail: ExternalTail;
  /** How long after a read of the logs, or an evaluation, began a view is answered of it. */
  readonly freshForMs: number;
  readonly children: SharedChildren;
  /** How a kept render evaluates its root in its turn. */
  readonly view: Keeping['view'];
  /** The engine's one queue, which the pump joins only while no call waits in it. */
  readonly queue: Queue;
  /** The host's alarm and keep: the Durable Object's; none on Node. */
  readonly host: ExternalHost | undefined;
  /** The pump's timers: the runtime's unless a test gives its own (`PUMP`). */
  readonly timers?: PumpTimers | undefined;
}

/**
 * What a kept render is answered with, of the engine's core: the views kept in `sql`, read as the
 * authority starts — once its database is open — those that read a table of `external` held to
 * the reads of `tail`'s logs for `freshForMs` (`PersonalFresh`), how a root is evaluated, and the
 * pump, told of the views dirty as the registry reads them.
 */
export function keepingOf(core: Core, options: KeepingOptions): Keeping {
  const { children, freshForMs, tail, view } = options;
  const fresh = new PersonalFresh(tail, core.clock, freshForMs);
  // What the pump's work reads, once it is made: never before the registry reads its rows.
  const made: { keeping?: Keeping } = {};
  const of = (): Keeping => {
    if (made.keeping === undefined) throw new Error('The personal views are not made yet.');
    return made.keeping;
  };
  const notices = new PersonalNotices(core);
  // Of each view the registry lets go of, its user's streams are told, once it has read its rows.
  const letting = new LettingGo(notices, (key) => of().personal.byKey(key));
  const jobs = new PersonalJobs({
    before: async (job) => heldFor(of(), job),
    clock: core.clock,
    drop: (key) => {
      of().personal.dropKey(key);
    },
    evaluate: async (job) => rerendered(of(), job),
    host: options.host,
    idle: () => {
      of().personal.idle();
    },
    dirtyOf: (user) => of().personal.dirtyOf(user),
    mark: (key) => {
      of().personal.markKey(key);
    },
    entryOf: (key) => of().personal.byKey(key),
    follows: (user) => of().personal.follows(user),
    lastUse: (user) => of().personal.lastUse(user),
    monotonic: core.monotonic,
    queue: options.queue,
    report: core.report,
    timers: options.timers,
  });
  // Made before the registry reads its rows, whose start may find one it cannot let go of.
  const trust = new PersonalTrust({
    attempt: () => {
      of().personal.retrust();
    },
    clock: core.clock,
    host: options.host,
    report: core.report,
    timers: options.timers,
  });
  const personal = new PersonalViews({
    buildId: core.registry.buildId,
    clock: core.clock,
    components: new Set(core.registry.programs.keys()),
    external: options.external,
    listener: {
      dirtied: (entry, how) => {
        jobs.dirtied(entry, how);
      },
      followed: (user, used) => {
        jobs.followed(user, used);
      },
      settled: (key) => {
        jobs.settled(key);
        letting.settled(key);
      },
      unkept: (key) => {
        letting.unkept(key);
      },
      warm: (entry) => {
        jobs.warm(entry);
      },
    },
    metrics: core.metrics,
    report: core.report,
    revision: () => core.db.revision(),
    store: new PersonalStore(options.sql),
    untrusted: () => {
      trust.owe();
    },
  });
  const fences = new PresentedFences();
  const keeping: Keeping = {
    children,
    core,
    fences,
    fresh,
    jobs,
    notices,
    personal,
    tail,
    trust,
    view,
  };
  made.keeping = keeping;
  personal.load();
  letting.started();
  return keeping;
}
