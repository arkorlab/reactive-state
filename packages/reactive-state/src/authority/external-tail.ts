import type { Table } from '../server/schema.ts';
import type { RowChange } from './dependencies.ts';
import { type Report, reporterOf } from './error-hook.ts';
import { describeThrown } from './errors.ts';
import { ExternalFollower, type ExternalStore } from './external.ts';
import type { LogPlace, LogPlaces } from './log-places.ts';
import { nextTurn, runtimeTimers, type Timers } from './turns.ts';

/**
 * How the authority follows an external store: at the streams' pace while a stream or a retained
 * rendering needs it, and at the idle pace (`IDLE_MS`) while nothing does but a kept view of a
 * store's, of a user seen within the day (`idle`). The next read is due its pace after the last
 * one ended — any read: the host's turn, or a call's — so that a pace that quickens, as a stream
 * opens, brings the read forward, to now where the last ended longer ago. The host schedules each
 * turn: a Node timer, or the Durable Object's one alarm shared with the prune of its database's
 * log and the pump's backstop; a life's first turn reads at once, as its due was the last life's.
 * No store is read in a page's first render to start following. A log is read outside the
 * engine's queue; its changes enter as a commit inside it, before its cursor is advanced. Where
 * the authority keeps its place in each log (`places`), a follower's first read goes on from the
 * one kept, and the place a read reached is saved once its changes are committed.
 *
 * One counter orders what asks for a read and the reads' starts (`ticket`): a hold, a view's
 * evaluation as it begins, and each read as it begins. A read counts once it finished with no fault,
 * every log read to the head it told of and what it told committed; the last that counted is what a
 * kept view is held to (`currentSince`, `readSince`).
 */

/** How often a store's log is read while anything needs it. */
const EVERY_MS = 1000;
/**
 * How often it is read while nothing needs it but a kept view of a user seen within the day: never
 * more often than the streams' pace.
 */
const IDLE_MS = 15_000;
/**
 * How long an answer waits for a read of the logs, at most, before it goes on without it: an
 * operation's answer (`readAfterOperation`), and a kept view's (`personal-fresh.ts`).
 */
export const READ_WAIT_MS = 1000;
const RETRY = { firstMs: 100, maxMs: 30_000 } as const;
/** The longest a timer waits: one asked to wait longer, Node runs after 1 ms instead. */
const LONGEST_TIMER_MS = 2_147_483_647;

/** A host arming, or its delayed retry, whose completion belongs to this deadline alone. */
interface Arming {
  readonly at: number;
}

/** A read of the logs as it began: its ticket, and the time by the tail's clock. */
interface Begun {
  readonly ticket: number;
  readonly at: number;
}

/** How long after the last read the next is due, and whether that is the idle pace. */
interface Pace {
  readonly every: number;
  readonly idle: boolean;
}

/**
 * What follows one store's log, and what saves the place a read of it reached, once what the read
 * told is committed: nothing of an authority that keeps none, nor of a tail stopped meanwhile,
 * whose database may be closed by then.
 */
interface Followed {
  readonly follower: ExternalFollower;
  readonly save: (reached: LogPlace) => void;
}

/** Saves no place: of an authority that keeps none, or of tables that name no store. */
function unsaved(): void {
  // Nothing keeps the place.
}

/** Keeps nothing: of a host of none, Node, whose process runs on after a timer's turn. */
function unkept(): void {
  // Node runs a timer's work without anything keeping it.
}

export interface ExternalTailOptions {
  readonly stores: ReadonlyMap<string, ExternalStore>;
  readonly tables: ReadonlyMap<string, Table>;
  readonly ingest: (rows: readonly RowChange[]) => Promise<void>;
  readonly everyMs?: number | undefined;
  /** How long a read of a store's log may take before it is a failed one: the call timeout. */
  readonly readTimeoutMs?: number | undefined;
  /** Whether any retained rendering reads an external table. */
  readonly retained?: (() => boolean) | undefined;
  /**
   * Whether the logs are followed while nothing retains them, at the idle pace: a kept view of a
   * store's of a user seen within the day (`PersonalJobs.following`). Never, unless given.
   */
  readonly idle?: (() => boolean) | undefined;
  /** Told of each read the idle pace made, and whether it brought a change: what stats count. */
  readonly idled?: ((changed: boolean) => void) | undefined;
  readonly clock?: (() => number) | undefined;
  /** The host's alarm; absent on Node, where a timer schedules each turn. */
  readonly schedule?: ((at: number) => Promise<void>) | undefined;
  /** The timers a turn on Node is set by: the runtime's, unless a test gives its own. */
  readonly timers?: Timers | undefined;
  readonly keep?: ((work: Promise<unknown>) => void) | undefined;
  /** Tells the application of what the log could not do, or writes it. */
  readonly report?: Report | undefined;
  /** Where the authority keeps its place in each store's log across a start: nowhere unless given. */
  readonly places?: LogPlaces | undefined;
}

/**
 * How often a store's log is read, as the host gives it: a second unless given. A wait longer than
 * a timer waits is refused as the authority is made, rather than read as another by each turn:
 * Node would run the timer after 1 ms, and each turn would find the read not due, and wait again.
 */
export function pollIntervalOf(everyMs: number = EVERY_MS): number {
  if (!Number.isSafeInteger(everyMs) || everyMs <= 0 || everyMs > LONGEST_TIMER_MS) {
    throw new TypeError(
      `externalPollMs must be a positive whole number of milliseconds, at most ${String(LONGEST_TIMER_MS)}.`,
    );
  }
  return everyMs;
}

export class ExternalTail {
  readonly #followers: readonly Followed[];
  readonly #ingest: (rows: readonly RowChange[]) => Promise<void>;
  readonly #everyMs: number;
  readonly #idleMs: number;
  readonly #retained: () => boolean;
  readonly #idle: () => boolean;
  readonly #idled: ((changed: boolean) => void) | undefined;
  readonly #clock: () => number;
  readonly #schedule: ((at: number) => Promise<void>) | undefined;
  readonly #timers: Timers;
  readonly #report: Report;
  readonly #keep: ((work: Promise<unknown>) => void) | undefined;
  #following = 0;
  /** When the wait for the next read began: the last read's end, or when following began. */
  #from: number | undefined;
  #scheduled: number | undefined;
  #arming: Arming | undefined;
  /** The timer of the next turn on Node (`#timers`). */
  #timer: unknown;
  /** The timer of a failed alarm's next arming, on a host's. */
  #retry: ReturnType<typeof setTimeout> | undefined;
  #reading: Promise<void> | undefined;
  #next: Promise<void> | undefined;
  #polling = false;
  #refreshing = false;
  #stopped = false;
  /** Whether a read began in this life: a life's first turn reads whenever it comes (`run`). */
  #begun = false;
  /** How many reads committed what a log told: whether a turn's read brought a change. */
  #told = 0;
  /** The last ticket given: of a hold, an evaluation's start, or a read's (`ticket`). */
  #ticks = 0;
  /** The read under way, as it began. */
  #underWay: Begun | undefined;
  /** The last read that counted, as it began: none before one did. */
  #counted: Begun | undefined;

  /**
   * Tells the application of a fault of the tail's, as the log does. `read` says it is a read's
   * failure that the caller only awaited, which the read told of where it was made.
   */
  readonly fault = (error: unknown, log: string, read = false): void => {
    this.#report(error, { kind: 'log' }, log, read);
  };

  constructor(options: ExternalTailOptions) {
    const { stores, tables } = options;
    const everyMs = pollIntervalOf(options.everyMs);
    const byStore = new Map<ExternalStore, Map<string, Table>>();
    for (const [name, store] of stores) {
      const table = tables.get(name);
      if (table === undefined) continue;
      let read = byStore.get(store);
      if (read === undefined) {
        read = new Map();
        byStore.set(store, read);
      }
      read.set(name, table);
    }
    const { places, readTimeoutMs } = options;
    this.#followers = [...byStore].map(([store, read]) => {
      // The store's name, as each table read through it declares it: its place is kept by it.
      const [name] = [...read.values()].map((table) => table.external);
      if (places === undefined || name === undefined) {
        return { follower: new ExternalFollower(store, read, readTimeoutMs), save: unsaved };
      }
      return {
        follower: new ExternalFollower(store, read, readTimeoutMs, () => places.of(name)),
        save: (reached) => {
          if (!this.#stopped) places.keep(name, reached);
        },
      };
    });
    this.#ingest = options.ingest;
    this.#everyMs = everyMs;
    this.#idleMs = Math.max(IDLE_MS, everyMs);
    this.#retained = options.retained ?? (() => false);
    this.#idle = options.idle ?? (() => false);
    this.#idled = options.idled;
    this.#clock = options.clock ?? Date.now;
    this.#schedule = options.schedule;
    this.#keep = options.keep;
    this.#timers = options.timers ?? runtimeTimers(options.keep ?? unkept);
    this.#report = options.report ?? reporterOf(undefined);
  }

  /**
   * Reads each store's log, and commits what it told: whether every log was read to the head it
   * told of, and its changes committed — none of a tail stopped meanwhile.
   */
  async #readEach(): Promise<boolean> {
    let fault: { readonly error: unknown } | undefined;
    let caughtUp = true;
    for (const { follower, save } of this.#followers) {
      if (this.#stopped) break;
      try {
        await follower.changed(async (rows, reached) => {
          if (this.#stopped) return;
          await this.#ingest(rows);
          this.#told += 1;
          // After the commit, never before: an authority that ends between the two reads the page
          // again as it starts, and tells it once more than it need.
          save(reached);
        });
        caughtUp &&= follower.caughtUp;
      } catch (error) {
        // Other stores still progress, and this one's cursor stays before the failed ingest.
        fault ??= { error };
      }
    }
    if (fault !== undefined) throw fault.error;
    // Of a tail stopped meanwhile, what a read told may not have been committed.
    return caughtUp && !this.#stopped;
  }

  /** One read of the logs, as `read` begins it: the last that counted, where it counts. */
  async #readCounted(): Promise<void> {
    const begun: Begun = { at: this.#clock(), ticket: this.ticket() };
    this.#underWay = begun;
    this.#begun = true;
    try {
      if (await this.#readEach()) this.#counted = begun;
    } finally {
      this.#underWay = undefined;
    }
  }

  /**
   * The pace of the next read: the streams' while a stream follows or a rendering retains a store —
   * `retained()`, which lets go of the shared children otherwise, as only a read at the streams'
   * pace keeps them as current as an open page's — the idle one while `idle()` says so, and none
   * otherwise, nor of a tail stopped or of no store.
   */
  #pace(): Pace | undefined {
    if (this.#stopped || this.#followers.length === 0) return undefined;
    if (this.#following > 0 || this.#retained()) return { every: this.#everyMs, idle: false };
    return this.#idle() ? { every: this.#idleMs, idle: true } : undefined;
  }

  #cancel(): void {
    this.#scheduled = undefined;
    this.#arming = undefined;
    if (this.#timer !== undefined) this.#timers.clear(this.#timer);
    this.#timer = undefined;
    clearTimeout(this.#retry);
    this.#retry = undefined;
  }

  #arm(at: number, delay: number): void {
    const schedule = this.#schedule;
    if (schedule === undefined) return;
    const attempt = { at };
    this.#arming = attempt;
    const work = (async () => {
      try {
        await schedule(at);
        if (this.#arming !== attempt) return;
        this.#arming = undefined;
        this.#scheduled = at;
        if (this.#pace() === undefined) this.refresh();
      } catch (error) {
        this.fault(
          error,
          `An external store's next poll could not be scheduled: ${describeThrown(error)}`,
        );
        if (this.#arming !== attempt) return;
        if (this.#pace() === undefined) {
          this.refresh();
          return;
        }
        // Keep only the write attempt. Canceling this timer leaves no pending waitUntil promise.
        this.#retry = setTimeout(() => {
          this.#retry = undefined;
          if (this.#arming !== attempt) return;
          if (this.#pace() === undefined) {
            this.refresh();
            return;
          }
          this.#arm(at, Math.min(delay * 2, RETRY.maxMs));
        }, delay);
        (this.#retry as { unref?: () => void }).unref?.();
      }
    })();
    this.#keep?.(work);
  }

  /** Whether a read is due at `pace`: of a life that read nothing yet, whenever its turn comes. */
  #due(pace: Pace): boolean {
    const from = this.#from;
    return !this.#begun || (from !== undefined && this.#clock() >= from + pace.every);
  }

  /** A turn of a timer's on Node: a fault of its own told, as the host's alarm would. */
  async #turn(): Promise<void> {
    this.#timer = undefined;
    try {
      await this.run();
    } catch (error) {
      this.fault(error, describeThrown(error));
    }
  }

  /**
   * The next read is due its pace after this one ended, whatever began it: a read a call asked
   * for puts off the turn's, as it reads what that would.
   */
  #ended(): void {
    this.#from = this.#clock();
    this.refresh();
  }

  /** Retention is checked after the answer, without a tick for an engine with no external store. */
  refreshLater(): void {
    if (this.#followers.length === 0 || this.#stopped || this.#refreshing) return;
    this.#refreshing = true;
    const refresh = (async () => {
      await nextTurn();
      this.#refreshing = false;
      this.refresh();
    })();
    this.#keep?.(refresh);
  }

  /**
   * The next read, at the pace that holds now (`#pace`), due that long after the last read ended:
   * one a quicker pace makes due already is set for now. Of none, nothing is armed.
   */
  refresh(): void {
    const pace = this.#pace();
    if (pace === undefined) {
      this.#from = undefined;
      this.#cancel();
      return;
    }
    if (this.#polling) return;
    this.#from ??= this.#clock();
    const due = this.#from + pace.every;
    if (this.#scheduled === due || this.#arming?.at === due) return;
    if (this.#schedule === undefined) {
      this.#scheduled = due;
      if (this.#timer !== undefined) this.#timers.clear(this.#timer);
      this.#timer = this.#timers.set(async () => this.#turn(), Math.max(0, due - this.#clock()));
    } else {
      this.#arm(due, RETRY.firstMs);
    }
  }

  /** A stream's hold, released once the stream closes. */
  follow(): () => void {
    this.#following += 1;
    this.refresh();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#following -= 1;
      this.refresh();
    };
  }

  /**
   * A host alarm or Node timer: only a due read runs, and a failed read is retried next turn.
   * The prune of the database's log and the pump's backstop share the alarm, so the next read is
   * armed again either way. A life's first turn reads whatever its due: the alarm that started an
   * object let go of was armed by the life before it, of a due this one never knew. A read at the
   * idle pace is told of (`idled`).
   */
  async run(): Promise<void> {
    if (this.#polling) return;
    this.#cancel();
    const pace = this.#pace();
    if (pace === undefined || !this.#due(pace)) {
      this.refresh();
      return;
    }
    this.#polling = true;
    const told = this.#told;
    try {
      await this.read();
    } catch (error) {
      this.fault(
        error,
        `An external store's change log could not be ingested: ${describeThrown(error)}`,
        true,
      );
    } finally {
      this.#polling = false;
      if (pace.idle) this.#idled?.(this.#told > told);
      this.#from = undefined;
      this.#scheduled = undefined;
      this.refresh();
    }
  }

  /**
   * One read now (poke): calls made during it share at most one read after it. A failure of
   * the previous read never leaves that queued read stuck on a rejected promise.
   */
  async read(): Promise<void> {
    if (this.#stopped) return;
    if (this.#reading !== undefined) {
      const previous = this.#reading;
      this.#next ??= (async () => {
        try {
          await previous;
        } catch {
          /* A queued read retries the failed one. */
        }
        this.#next = undefined;
        await this.read();
      })();
      return this.#next;
    }
    this.#reading = (async () => {
      try {
        await this.#readCounted();
      } catch (error) {
        // Told here, once for the read, however many wait on it.
        this.#report(error, { kind: 'log' });
        throw error;
      } finally {
        this.#reading = undefined;
        this.#ended();
      }
    })();
    return this.#reading;
  }

  /**
   * A ticket: what orders a hold, or a view's evaluation as it begins, against the reads' starts —
   * a read that began after it has a greater one.
   */
  ticket(): number {
    this.#ticks += 1;
    return this.#ticks;
  }

  /**
   * Whether a read that counted began after `ticket` and within `withinMs` of now — of what the
   * logs told up to then, nothing is yet to be committed — or there is no log to read.
   */
  currentSince(ticket: number, withinMs: number): boolean {
    if (this.#followers.length === 0) return true;
    const counted = this.#counted;
    if (counted === undefined || counted.ticket <= ticket) return false;
    const age = this.#clock() - counted.at;
    return age >= 0 && age <= withinMs;
  }

  /**
   * Waits for a read that begins after `ticket`: the one under way, where it began after it and
   * within `withinMs` of now, else one after it. What came of it is the logs' to say
   * (`currentSince`); a failure is written to the log, and the application was told of it as the
   * read failed.
   */
  async readSince(ticket: number, withinMs: number): Promise<void> {
    const underWay = this.#underWay;
    const reading = this.#reading;
    const joined =
      underWay !== undefined && underWay.ticket > ticket && this.#clock() - underWay.at <= withinMs;
    try {
      await (joined && reading !== undefined ? reading : this.read());
    } catch (error) {
      this.fault(
        error,
        `An external store's change log could not be read for a kept view's answer: ${describeThrown(error)}`,
        true,
      );
    }
  }

  /**
   * What each store's log holds past what the authority committed of it, read now and committed by
   * no one (`ExternalFollower.unread`), for a write's turn, in which no commit can be made: nothing
   * where a log cannot say, of a tail stopped, or where a read failed, which is told as a read's
   * failure is.
   */
  async unread(): Promise<readonly RowChange[] | undefined> {
    const rows: RowChange[] = [];
    for (const { follower } of this.#followers) {
      if (this.#stopped) return undefined;
      let read: readonly RowChange[] | undefined;
      try {
        read = await follower.unread();
      } catch (error) {
        this.fault(
          error,
          `An external store's change log could not be read for a write: ${describeThrown(error)}`,
        );
        return undefined;
      }
      if (read === undefined) return undefined;
      rows.push(...read);
    }
    return rows;
  }

  /** Begins a read now, under the host's keep, without waiting for it; a failure is logged. */
  readNow(): void {
    const work = (async () => {
      try {
        await this.read();
      } catch (error) {
        this.fault(
          error,
          `An external store's change log could not be read for a reader's write: ${describeThrown(error)}`,
          true,
        );
      }
    })();
    this.#keep?.(work);
  }

  /** No read is scheduled after the authority closes. */
  stop(): void {
    this.#stopped = true;
    this.refresh();
  }
}
