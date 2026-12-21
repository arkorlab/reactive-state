import type { Report } from './error-hook.ts';
import { describeThrown } from './errors.ts';
import type { ExternalHost } from './model.ts';
import { type Entry, RECENT_MS } from './personal-entry.ts';
import type { Queue } from './queue.ts';
import { runtimeTimers, type Timers } from './turns.ts';

/**
 * The pump of personal views: a view a commit or an expiry marked dirty is evaluated again behind
 * it, with no request, and is ready for the next one (`personal-render.ts`); so is a ready view
 * used 20 s after its evaluation or later (`CHECK.fromMs`), checked behind the answer that used it
 * for what nothing notes, and each view a new build takes of the last one's, as it starts.
 *
 * It never holds a call back for long: it joins the authority's one queue only while no call waits
 * in it (`Queue.waiting`), asks again at the start of its turn — a call that came behind it goes
 * first, and the pump asks again later — and evaluates one view a turn, so that a call that comes
 * as it evaluates waits for that one evaluation alone. It begins the next no sooner than the last
 * took, and no more than 20 a second (`PUMP_TIMES.periodMs`): half of the queue's time at most,
 * however many are due. A view is evaluated after its first mark by how long its user has been
 * away (`#debounce`): `PUMP_TIMES.seenMs` of a user seen of late — a session of the user's resolved
 * within five minutes, by any call — `PUMP_TIMES.unseenMs` of one last seen within them otherwise
 * (a view used, no session of this life: as the authority starts), `PUMP_TIMES.awayMs` of one last
 * seen within the hour, and `PUMP_TIMES.goneMs` of one last seen within the day; the marks that
 * come meanwhile are of the same evaluation, and never put it off — so a row that changes more
 * often costs a view of a user away one evaluation in each such while, not one a change. A user
 * seen again after five minutes or more has the views of theirs still dirty due
 * `PUMP_TIMES.unseenMs` on at the latest, behind the renders the user asks for first, which
 * evaluate theirs in their turns. Those due go first; of them, a mark's before a check or a
 * warm-up, a user seen of late before others, and then the view used last first. A fault is tried
 * again a second later, then four; the third lets the view go, as a refusal does at once.
 *
 * Once nothing is due it does what is left in its last turn (`idle`) and waits for nothing: no
 * timer, and no alarm. Its wait is a timer of the runtime's — on a Durable Object the object's
 * alarm besides (`ExternalHost.schedule`), `PUMP_TIMES.backstopMs` past the next due while anything
 * is due later, once until it rings — which starts an object let go of again: the views its
 * storage holds dirty are due as it starts, and its alarm's turn evaluates the first.
 *
 * It also says whether the stores' logs are followed while nobody reads them (`following`): while
 * a view that read a table through a store is kept of a user within `RECENT_MS` — the same window,
 * of the user's last sight, a session resolved or a view used, as the rows keep it across a start.
 */

/** How the pump waits: the runtime's timers, or a test's (`PUMP`). */
export type PumpTimers = Timers;

/**
 * What an engine is handed, in a test alone, under this symbol: the timers its pump waits by, and
 * on Node the reads of the stores' logs, unless `TAIL` gives those their own. Nothing of the
 * authority's API names it, as nothing names `HOLD`.
 */
export const PUMP: unique symbol = Symbol('arkorlab.reactive-state.pump');

/**
 * What an engine is handed, in a test alone, under this symbol: the timers the reads of the stores'
 * logs are set by on Node, apart from the pump's — a suite of the pump's own, whose every view
 * reads a store, that moves its clock without reading the logs at the idle pace.
 */
export const TAIL: unique symbol = Symbol('arkorlab.reactive-state.tail');

/** What an engine's options carry in a test, under `PUMP` and `TAIL`. */
export interface Pumping {
  readonly [PUMP]: PumpTimers;
  readonly [TAIL]?: PumpTimers;
}

/** The pump's times, in milliseconds, and its bounds. */
const PUMP_TIMES = {
  /** After the first mark of a view of a user a session of whose was resolved within `seenForMs`. */
  seenMs: 10,
  /**
   * After the first mark of a view of a user last seen within `seenForMs` otherwise, by a view's use
   * the rows keep — as the authority starts — and when a user away comes back, of their dirty views.
   */
  unseenMs: 2000,
  /** After the first mark of a view of a user last seen within `awayForMs`. */
  awayMs: 30_000,
  /**
   * After the first mark of a view of a user last seen within the day (`RECENT_MS`): of a row that
   * changes all the time, 288 evaluations a day of each such view at most, each of two rows written.
   */
  goneMs: 300_000,
  /** How long a user is seen of after a session of the user's was resolved: five minutes. */
  seenForMs: 300_000,
  /** How long a user is away of late: an hour. */
  awayForMs: 3_600_000,
  /** How many users' contacts are kept: past it, the one seen longest ago goes. */
  seenMost: 10_000,
  /** The shortest time between the starts of two evaluations: 20 a second at most. */
  periodMs: 50,
  /** How long the pump waits while a call waits in the queue, doubled up to `retryMostMs`. */
  retryMs: 25,
  retryMostMs: 250,
  /** How long past the next due the host's alarm is armed, while anything is due. */
  backstopMs: 2000,
  /** A fault's backoff: `faultMs`, `faultFactor` times as long each fault after. */
  faultMs: 1000,
  faultFactor: 4,
  /** How many faults let a view go. */
  faults: 3,
} as const;

/**
 * Why a view is evaluated: a mark of a commit's or an expiry's (`dirty`), a check of a ready view on
 * its use (`verify`), a view of the last build's that a new one takes (`warm`).
 */
export type JobKind = 'dirty' | 'verify' | 'warm';

/** A view the pump is to evaluate. */
export interface Job {
  readonly key: string;
  readonly user: string;
  kind: JobKind;
  /**
   * Whether it is evaluated with no memo at all: a check, which reads again what nothing notes; a
   * view an expiry marked, whose user's renderings the memo may hold of before what the expiry was
   * of.
   */
  whole: boolean;
  /** When it is due, by the clock that moves forward alone (`PumpOptions.monotonic`). */
  due: number;
  failures: number;
}

/** What came of an evaluation: done, due again (an expiry came as it ran), or a fault. */
export type JobOutcome = 'again' | 'done' | 'fault';

/** What the pump is made with. */
export interface PumpOptions {
  readonly queue: Queue;
  /** The authority's clock, of the time of day: what a user was seen at, and a view used at. */
  readonly clock: () => number;
  /**
   * The clock that moves forward alone (`Core['monotonic']`): what the pump's waits are counted by,
   * which a wall clock set back would draw out by as much.
   */
  readonly monotonic: () => number;
  /** The host's alarm and keep: the Durable Object's; none on Node. */
  readonly host?: ExternalHost | undefined;
  /** The runtime's timers unless given (`PUMP`). */
  readonly timers?: PumpTimers | undefined;
  readonly report: Report;
  /** The view kept by `key`; none of a view not kept, whose job goes. */
  readonly entryOf: (key: string) => Entry | undefined;
  /** When a view of `user`'s was last used, as the rows keep it across a start too. */
  readonly lastUse: (user: string) => number | undefined;
  /** Whether a view of `user`'s that read a table through a store is kept. */
  readonly follows: (user: string) => boolean;
  /** The views of `user`'s that are dirty: what a user who comes back has evaluated. */
  readonly dirtyOf: (user: string) => readonly Entry[];
  /**
   * Marks the view of `key` dirty, its row with it, of a check that faulted: no life answers what
   * is kept of it, and it is evaluated again as a mark's is (`PersonalViews.markKey`).
   */
  readonly mark: (key: string) => void;
  /** What a job's evaluation waits for first, outside the queue: a held user's read of the logs. */
  readonly before: (job: Job) => Promise<void>;
  /** Evaluates `job`'s view, in the pump's turn. */
  readonly evaluate: (job: Job) => Promise<JobOutcome>;
  /** Lets go of the view of `key`, of the faults it met. */
  readonly drop: (key: string) => void;
  /** What is left once nothing is due, in a turn of the queue's: the uses kept, the sweep. */
  readonly idle: () => void;
}

/** Keeps nothing: a host of none, Node, whose process runs on after a turn. */
function keepsNothing(): void {
  // Node runs a timer's work without anything keeping it.
}

/** The kinds of job that take turns: a check, and a mark. */
type Turned = Exclude<JobKind, 'warm'>;

/**
 * Where each kind of job goes among the due ones of its user's group: a warm-up last; of a check
 * and a mark, the kind whose turn it is (`turn`) first. They take turns, as neither has a time to
 * be done by: a check comes of each answer of a view twenty seconds old, a mark of each commit,
 * and either alone may be more than the pump evaluates — a check before every mark would leave
 * the marked views to the requests that ask for them, a mark before every check what nothing
 * notes unchecked.
 */
function kindOrder(kind: JobKind, turn: Turned): number {
  if (kind === 'warm') return 2;
  return kind === turn ? 0 : 1;
}

/**
 * A job's place in the order the due ones are evaluated in, the lesser first: the work of a user
 * seen now (`seen`) before others'; of each, a check and a mark in turn, either before a warm-up
 * (`kind`); of checks, the one of the oldest evaluation; of the others, the view used last
 * (`order`).
 */
interface Rank {
  readonly seen: number;
  readonly kind: number;
  readonly order: number;
}

function ranksBefore(rank: Rank, other: Rank): boolean {
  if (rank.seen !== other.seen) return rank.seen < other.seen;
  if (rank.kind !== other.kind) return rank.kind < other.kind;
  return rank.order < other.order;
}

export class PersonalJobs {
  readonly #options: PumpOptions;
  readonly #timers: PumpTimers;
  readonly #keep: (work: Promise<unknown>) => void;
  /** Each view to evaluate, by its key. */
  readonly #jobs = new Map<string, Job>();
  /** When each user was last seen, the one seen longest ago first. */
  readonly #seen = new Map<string, number>();
  /** The timer set, and when it is due. */
  #timer: { readonly handle: unknown; readonly at: number } | undefined;
  /** When the next evaluation may begin, at the soonest: a period of the last's. */
  #next = -Infinity;
  /** Which of a check and a mark goes first of those due: not the kind evaluated last. */
  #turnOf: Turned = 'verify';
  /** How long the pump waits next while a call waits in the queue, and until when it waits now. */
  #retryMs: number = PUMP_TIMES.retryMs;
  #retryAt: number | undefined;
  /** Whether a turn of the pump's is under way: a timer or the alarm meanwhile does nothing. */
  #running = false;
  /** Whether what is left once nothing is due was done since the last job came. */
  #idled = true;
  /** Whether a wake is due once the marks of the commit under way are all made. */
  #waking = false;
  /** Whether the host's alarm was armed since it last woke the pump. */
  #armed = false;
  #stopped = false;
  /**
   * Until when, by the time of day, the stores' logs are followed while nobody reads them: `RECENT_MS`
   * past the last sight of a user of whom a view that read a table through a store was kept as the
   * user was seen (`followed`); `-Infinity` of none.
   */
  #followUntil = -Infinity;

  constructor(options: PumpOptions) {
    this.#options = options;
    this.#keep = options.host?.keep ?? keepsNothing;
    this.#timers = options.timers ?? runtimeTimers(this.#keep);
  }

  /** Whether `user` was seen within `PUMP_TIMES.seenForMs` of `now`, by the time of day. */
  #seenNow(user: string, now: number): boolean {
    const seen = this.#seen.get(user);
    return seen !== undefined && now - seen < PUMP_TIMES.seenForMs;
  }

  /**
   * When `user` was last seen, by the time of day: a session of the user's resolved in this life, or
   * a view of the user's used, as the rows keep it across a start.
   */
  #sight(user: string): number {
    return Math.max(this.#seen.get(user) ?? -Infinity, this.#options.lastUse(user) ?? -Infinity);
  }

  /** Whether the pump evaluates `user`'s views at all, at `now`: seen within `RECENT_MS`. */
  #recent(user: string, now: number): boolean {
    return now - this.#sight(user) < RECENT_MS;
  }

  /**
   * How long after its first mark a view of `user` is due, of `now` by the time of day: by how long
   * the user has been away.
   */
  #debounce(user: string, now: number): number {
    if (this.#seenNow(user, now)) return PUMP_TIMES.seenMs;
    const away = now - this.#sight(user);
    if (away < PUMP_TIMES.seenForMs) return PUMP_TIMES.unseenMs;
    return away < PUMP_TIMES.awayForMs ? PUMP_TIMES.awayMs : PUMP_TIMES.goneMs;
  }

  #add(entry: Entry, kind: JobKind, whole: boolean): void {
    if (!this.#recent(entry.user, this.#options.clock())) return;
    const due = this.#options.monotonic();
    this.#jobs.set(entry.key, { due, failures: 0, key: entry.key, kind, user: entry.user, whole });
    this.#soon();
  }

  /**
   * Wakes the pump once the marks under way are made — of a commit, many inside its transaction,
   * which nothing of the pump's runs in.
   */
  #soon(): void {
    this.#idled = false;
    if (this.#waking || this.#stopped) return;
    this.#waking = true;
    queueMicrotask(() => {
      this.#waking = false;
      this.#wake();
    });
  }

  /** When the pump is to run next: of none, it waits for nothing. */
  #nextAt(): number | undefined {
    if (this.#retryAt !== undefined) return this.#retryAt;
    let due = Infinity;
    for (const job of this.#jobs.values()) due = Math.min(due, job.due);
    if (Number.isFinite(due)) return Math.max(due, this.#next);
    return this.#idled ? undefined : this.#options.monotonic();
  }

  #clear(): void {
    if (this.#timer !== undefined) this.#timers.clear(this.#timer.handle);
    this.#timer = undefined;
  }

  /** Sets the timer for `at`, unless it is set for as soon already. */
  #arm(at: number): void {
    if (this.#timer !== undefined && this.#timer.at <= at) return;
    this.#clear();
    const delay = Math.max(0, at - this.#options.monotonic());
    const handle = this.#timers.set(async () => {
      this.#timer = undefined;
      await this.#tick();
    }, delay);
    this.#timer = { at, handle };
  }

  /**
   * Arms the host's alarm `PUMP_TIMES.backstopMs` past `at`, once while views are due: at a time of
   * day, which the alarm is set by, as far on as `at` is.
   */
  #backstop(at: number): void {
    const schedule = this.#options.host?.schedule;
    if (schedule === undefined || this.#armed || this.#jobs.size === 0) return;
    this.#armed = true;
    const { clock, monotonic } = this.#options;
    const ring = clock() + (at - monotonic()) + PUMP_TIMES.backstopMs;
    const work = (async () => {
      try {
        await schedule(ring);
      } catch (error) {
        this.#armed = false;
        this.#options.report(
          error,
          { kind: 'log' },
          `The pump of personal views could not arm the object's alarm: ${describeThrown(error)}`,
        );
      }
    })();
    this.#keep(work);
  }

  /**
   * Waits for what is next, or for nothing where nothing is: no timer, and no alarm. What is due at
   * once — as the authority starts, of the views its storage holds dirty, whose start is a call's
   * or the alarm's own — the timer runs before the object could be let go of: the alarm is armed for
   * what is due later.
   */
  #wake(): void {
    if (this.#stopped || this.#running) return;
    const at = this.#nextAt();
    if (at === undefined) {
      this.#clear();
      return;
    }
    this.#arm(at);
    if (at > this.#options.monotonic()) this.#backstop(at);
  }

  /**
   * The job evaluated next of those due at `now` (`monotonic`), where the last one's period is over
   * (`Rank`); a job of a view no longer kept, or of a user no longer within `RECENT_MS` of `wall`,
   * the time of day, is let go of, its view dirty still.
   */
  #pick(now: number, wall: number): Job | undefined {
    if (now < this.#next) return undefined;
    let best: { readonly job: Job; readonly rank: Rank } | undefined;
    for (const [key, job] of this.#jobs) {
      const entry = this.#options.entryOf(key);
      if (entry === undefined || !this.#recent(job.user, wall)) {
        this.#jobs.delete(key);
        continue;
      }
      if (job.due > now) continue;
      const rank: Rank = {
        kind: kindOrder(job.kind, this.#turnOf),
        order: job.kind === 'verify' ? entry.rendered : -entry.observed,
        seen: this.#seenNow(job.user, wall) ? 0 : 1,
      };
      if (best === undefined || ranksBefore(rank, best.rank)) best = { job, rank };
    }
    return best?.job;
  }

  /**
   * What came of `job`'s evaluation, at `now` (`monotonic`) and `wall`. A check that faulted marks
   * its view dirty, its row with it (`PumpOptions.mark`): no life answers it, its next use
   * evaluates it in its turn, and it is evaluated again as a mark's is, of no memo — whose third
   * fault lets it go.
   */
  #settle(job: Job, outcome: JobOutcome, { now, wall }: { now: number; wall: number }): void {
    if (outcome === 'done') {
      this.#jobs.delete(job.key);
    } else if (outcome === 'again') {
      job.due = now + this.#debounce(job.user, wall);
    } else if (job.kind === 'verify') {
      this.#jobs.delete(job.key);
      this.#options.mark(job.key);
    } else {
      job.failures += 1;
      if (job.failures >= PUMP_TIMES.faults) {
        this.#jobs.delete(job.key);
        this.#options.drop(job.key);
      } else {
        job.due = now + PUMP_TIMES.faultMs * PUMP_TIMES.faultFactor ** (job.failures - 1);
      }
    }
  }

  /** Is `dirtied`'s, of `entry` due at `due`. */
  #mark(entry: Entry, whole: boolean, due: number): void {
    const job = this.#jobs.get(entry.key);
    if (job?.kind === 'dirty') {
      job.whole ||= whole;
      return;
    }
    if (job === undefined) {
      this.#jobs.set(entry.key, {
        due,
        failures: 0,
        key: entry.key,
        kind: 'dirty',
        user: entry.user,
        whole,
      });
    } else {
      Object.assign(job, { due, failures: 0, kind: 'dirty', whole: job.whole || whole });
    }
    this.#soon();
  }

  /** `job` evaluated, in a turn of its own: whether a call that came behind it went first. */
  async #turn(job: Job): Promise<boolean> {
    const { clock, evaluate, monotonic, queue, report } = this.#options;
    try {
      await this.#options.before(job);
    } catch {
      // What it waits for is the logs' read, which tells of its own failure.
    }
    let behind = false;
    try {
      await queue.run(async () => {
        if (this.#stopped) return;
        if (queue.waiting > 0) {
          behind = true;
          return;
        }
        if (this.#jobs.get(job.key) !== job) return;
        const began = monotonic();
        // Read before the evaluation, which a mark that comes during it makes another kind's.
        const { kind } = job;
        if (kind !== 'warm') this.#turnOf = kind === 'verify' ? 'dirty' : 'verify';
        let outcome: JobOutcome;
        try {
          outcome = await evaluate(job);
        } catch (error) {
          report(
            error,
            { kind: 'log' },
            `A personal view's evaluation failed: ${describeThrown(error)}`,
          );
          outcome = 'fault';
        }
        const took = Math.max(0, monotonic() - began);
        const now = monotonic();
        this.#next = now + Math.max(took, PUMP_TIMES.periodMs - took);
        this.#settle(job, outcome, { now, wall: clock() });
        this.#idle();
      });
    } catch {
      // The queue closed meanwhile: nothing more is evaluated.
    }
    return behind;
  }

  /** What is left once nothing is due, in the turn it is found in. */
  #idle(): void {
    if (this.#idled || this.#jobs.size > 0) return;
    this.#idled = true;
    this.#options.idle();
  }

  /** What a timer or the alarm runs: one turn, of the job due first, unless a call waits. */
  async #tick(): Promise<void> {
    if (this.#stopped || this.#running) return;
    const { clock, queue } = this.#options;
    this.#retryAt = undefined;
    this.#running = true;
    try {
      if (queue.waiting > 0) {
        this.#retry();
        return;
      }
      const job = this.#pick(this.#options.monotonic(), clock());
      if (job !== undefined) {
        if (await this.#turn(job)) {
          this.#retry();
        } else {
          this.#retryMs = PUMP_TIMES.retryMs;
        }
      } else if (!this.#idled && this.#jobs.size === 0) {
        await this.#idleTurn();
      }
    } finally {
      this.#running = false;
      this.#wake();
    }
  }

  /** Waits a while, longer each time, for the calls that wait in the queue. */
  #retry(): void {
    this.#retryAt = this.#options.monotonic() + this.#retryMs;
    this.#retryMs = Math.min(this.#retryMs * 2, PUMP_TIMES.retryMostMs);
  }

  /** What is left once nothing is due, in a turn of its own, where no call waits. */
  async #idleTurn(): Promise<void> {
    const { queue } = this.#options;
    try {
      await queue.run(() => {
        if (!this.#stopped && queue.waiting === 0) this.#idle();
      });
    } catch {
      // The queue closed meanwhile.
    }
  }

  /** How many views are to be evaluated. */
  get size(): number {
    return this.#jobs.size;
  }

  /**
   * Notes that a session of `user` was resolved now: of a user seen of late. A user who was not seen
   * within `PUMP_TIMES.seenForMs` comes back: the views of theirs that commits made dirty — 64 at
   * most — are due `PUMP_TIMES.unseenMs` after it at the latest, behind the renders the user asks
   * for first, which evaluate theirs in their turns; one due sooner stays so, and one of a user who
   * was not within `RECENT_MS`, whose marks the pump let be, is due then too.
   */
  seen(user: string): void {
    const now = this.#options.clock();
    const back = !this.#seenNow(user, now);
    this.#seen.delete(user);
    this.#seen.set(user, now);
    if (this.#seen.size > PUMP_TIMES.seenMost) {
      const [oldest] = this.#seen.keys();
      if (oldest !== undefined) this.#seen.delete(oldest);
    }
    if (this.#options.follows(user)) {
      this.#followUntil = Math.max(this.#followUntil, now + RECENT_MS);
    }
    if (!back) return;
    const soon = this.#options.monotonic() + PUMP_TIMES.unseenMs;
    for (const entry of this.#options.dirtyOf(user)) {
      const job = this.#jobs.get(entry.key);
      if (job === undefined) {
        this.#mark(entry, false, soon);
      } else if (job.due > soon) {
        job.due = soon;
        this.#soon();
      }
    }
  }

  /**
   * Notes that a view of `user`'s that read a table through a store is kept, or was used, the
   * user's views last used at `used`: the stores' logs are followed while nobody reads them until
   * `RECENT_MS` past the user's last sight, of that use or of a session resolved in this life.
   */
  followed(user: string, used: number): void {
    const sight = Math.max(this.#seen.get(user) ?? -Infinity, used);
    this.#followUntil = Math.max(this.#followUntil, sight + RECENT_MS);
  }

  /**
   * Whether the stores' logs are followed while nobody reads them: a view that read a table through
   * a store is kept of a user seen within `RECENT_MS`, as the user was last seen with one. A view
   * let go of since keeps them followed until then, at most a day.
   */
  following(): boolean {
    return this.#options.clock() < this.#followUntil;
  }

  /**
   * Has `entry`, which a commit or an expiry made dirty, evaluated again — of a user within
   * `RECENT_MS` alone: after the debounce of its user, from its first mark, and with no memo where
   * `whole` says so. A mark of a view due already changes nothing of when.
   *
   * Of a mark made before the authority started (`loaded`), the wait is counted from the view's
   * last evaluation, which its row keeps, and not from the start: a start puts nothing off. An
   * object nobody reads is let go of between two alarms, and one that counted each start's marks
   * anew would wait the five minutes of a user away an hour again at each, and evaluate nothing.
   * A view is still evaluated once at most in its user's wait.
   */
  dirtied(entry: Entry, { loaded = false, whole = false } = {}): void {
    const wall = this.#options.clock();
    if (!this.#recent(entry.user, wall)) return;
    const wait = this.#debounce(entry.user, wall);
    // What is left of it since the evaluation, and the whole of it of one a clock set back dates
    // after now.
    const left = loaded ? Math.max(0, Math.min(wait, entry.rendered + wait - wall)) : wait;
    this.#mark(entry, whole, this.#options.monotonic() + left);
  }

  /** Has `entry`, ready and used past `CHECK.fromMs`, checked behind its answer: one at a time. */
  verify(entry: Entry): void {
    if (this.#jobs.has(entry.key)) return;
    this.#add(entry, 'verify', true);
  }

  /** Has `entry`, a view a new build took of the last one's, evaluated: last of its user's group. */
  warm(entry: Entry): void {
    if (!this.#jobs.has(entry.key)) this.#add(entry, 'warm', false);
  }

  /** Lets go of the job of `key`: its view was evaluated and kept, or let go of. */
  settled(key: string): void {
    this.#jobs.delete(key);
  }

  /** What the host's alarm runs: the pump's turn, its alarm armed again while anything is due. */
  async woken(): Promise<void> {
    this.#armed = false;
    await this.#tick();
  }

  /** Evaluates nothing more: as the authority closes, which waits for a turn under way. */
  stop(): void {
    this.#stopped = true;
    this.#clear();
    this.#jobs.clear();
  }
}
