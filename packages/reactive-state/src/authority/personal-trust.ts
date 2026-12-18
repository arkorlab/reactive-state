import type { Report } from './error-hook.ts';
import { describeThrown } from './errors.ts';
import type { ExternalHost } from './model.ts';
import type { PersonalStore } from './personal-store.ts';
import { runtimeTimers, type Timers } from './turns.ts';

/**
 * How the registry of personal views is made trusted again once a mark of its rows could not be
 * written (`PersonalViews.distrust`): the write that does it (`PersonalViews.retrust`) is tried
 * again behind the failure, `RETRY.firstMs` after it, twice as long after each try that fails, and
 * `RETRY.mostMs` at most, for as long as the registry is untrusted — so that a revocation the
 * storage refused at first does not wait on a start of the authority's to hold — and then no more.
 * Its wait is a timer of the runtime's, and on a Durable Object the object's alarm besides
 * (`ExternalHost.schedule`), whose turn tries it too (`woken`): an event at least every 30 s, so
 * that the object is not let go of as idle while it waits. What a start does not know of — the
 * object made again — it cannot try: the registry's forgotten revision says that, where it landed.
 *
 * What the registry holds of its rows' trust is here too (`RowTrust`): whether they are trusted,
 * and the revision `personal:revision` holds as this life last read or wrote it, which a row
 * written at that revision keeps not again.
 */

/** The first wait, and the longest, in milliseconds. */
const RETRY = { firstMs: 1000, mostMs: 30_000 } as const;

/** What the retry is made with. */
export interface TrustOptions {
  /** Makes the registry trusted again: throws where the storage refuses it. */
  readonly attempt: () => void;
  /** The authority's clock, of the time of day, which the host's alarm is set by. */
  readonly clock: () => number;
  /** The host's alarm and keep: the Durable Object's; none on Node. */
  readonly host?: ExternalHost | undefined;
  /** The runtime's timers unless given (`PUMP`). */
  readonly timers?: Timers | undefined;
  readonly report: Report;
}

/** Keeps nothing: a host of none, Node, whose process runs on after a timer's turn. */
function keepsNothing(): void {
  // Node runs a timer's work without anything keeping it.
}

export class PersonalTrust {
  readonly #options: TrustOptions;
  readonly #timers: Timers;
  readonly #keep: (work: Promise<unknown>) => void;
  /** Whether the registry is untrusted, and its retry owed. */
  #owed = false;
  /** How long the next wait is. */
  #wait: number = RETRY.firstMs;
  #timer: unknown;
  /** Whether a try of this spell failed and was told of: one is, of each spell. */
  #told = false;
  #stopped = false;

  constructor(options: TrustOptions) {
    this.#options = options;
    this.#keep = options.host?.keep ?? keepsNothing;
    this.#timers = options.timers ?? runtimeTimers(this.#keep);
  }

  /** Sets the next try `#wait` on, on the timer and the host's alarm, unless one is set. */
  #arm(): void {
    if (this.#stopped || this.#timer !== undefined) return;
    const wait = this.#wait;
    this.#timer = this.#timers.set(() => {
      this.#timer = undefined;
      this.#try();
      return Promise.resolve();
    }, wait);
    const schedule = this.#options.host?.schedule;
    if (schedule === undefined) return;
    const work = (async () => {
      try {
        await schedule(this.#options.clock() + wait);
      } catch {
        // The timer tries it all the same; the alarm's failure is the host's to tell of.
      }
    })();
    this.#keep(work);
  }

  /** Tries the write once: trusted again where it lands, the next try set otherwise. */
  #try(): void {
    if (!this.#owed || this.#stopped) return;
    try {
      this.#options.attempt();
    } catch (error) {
      if (!this.#told) {
        this.#told = true;
        this.#options.report(
          error,
          { kind: 'log' },
          `The personal views could not be marked again after a write that failed: ${describeThrown(error)}`,
        );
      }
      this.#wait = Math.min(this.#wait * 2, RETRY.mostMs);
      this.#arm();
      return;
    }
    this.#owed = false;
    this.#told = false;
    this.#wait = RETRY.firstMs;
  }

  /** The registry is untrusted: its write is tried again behind this, as long as it is. */
  owe(): void {
    if (this.#stopped) return;
    this.#owed = true;
    this.#arm();
  }

  /** The host's alarm rang: the write is tried now, where it is owed. */
  woken(): void {
    if (!this.#owed) return;
    if (this.#timer !== undefined) this.#timers.clear(this.#timer);
    this.#timer = undefined;
    this.#try();
  }

  /** Tries nothing more: as the authority closes. */
  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) this.#timers.clear(this.#timer);
    this.#timer = undefined;
  }
}

/**
 * Whether the rows of the personal views are trusted by a start, as the registry holds it, and the
 * revision `personal:revision` holds, as this life last read or wrote it, a write that landed.
 */
export class RowTrust {
  readonly #store: PersonalStore;
  readonly #revision: () => number;
  /** Told as the rows are trusted no more: what retries (`PersonalTrust.owe`). */
  readonly #told: (() => void) | undefined;
  /**
   * Whether a row could be neither let go of nor marked — an expiry's mark of the user's rows, a
   * row the registry could not let go of, a faulted check's mark: from then on no commit says it
   * held the views to what they read, and nothing is written of them, until every row is written
   * dirty (`retrust`), which is tried again behind the failure; the revision the rows were held to
   * is forgotten first, where that small write lands, so that a start before then reads none.
   */
  #untrusted = false;
  /** The revision `personal:revision` holds, as known: none where it is not. */
  #kept: number | undefined;
  /** The revision the commit under way keeps, known kept once the commit lands (`landed`). */
  #committing: number | undefined;

  constructor(store: PersonalStore, revision: () => number, told?: () => void) {
    this.#store = store;
    this.#revision = revision;
    this.#told = told;
  }

  get untrusted(): boolean {
    return this.#untrusted;
  }

  /** As the registry starts: the revision its rows are held to, as the store holds it. */
  read(): void {
    this.#kept = this.#store.revision();
  }

  /**
   * Trusts the rows no more: a mark of them could not be written. First the revision they were held
   * to is forgotten — one small write of `meta`, which may land where the mark did not — so that a
   * start reads none; then what tries the write that trusts them again is told.
   */
  distrust(): void {
    this.#untrusted = true;
    this.#kept = undefined;
    try {
      this.#store.forgetRevision();
    } catch {
      // Left to the retry, while the authority runs: a start before it lands reads the rows.
    }
    this.#told?.();
  }

  /**
   * Makes the rows trusted again, where they are not: every row written dirty and the database's
   * revision kept, together, which throws where the storage refuses it. Whether it was untrusted.
   */
  retrust(): boolean {
    if (!this.#untrusted) return false;
    const revision = this.#revision();
    this.#store.retrust(revision);
    this.#kept = revision;
    this.#untrusted = false;
    return true;
  }

  /** The revision a row written now keeps: none where the rows are held to it already. */
  keeping(now: number): number | undefined {
    return now === this.#kept ? undefined : now;
  }

  /** A row was written of the database at `revision`, which the rows are held to from then on. */
  wrote(revision: number): void {
    this.#kept = revision;
  }

  /**
   * Holds the rows to a commit of `revision`, inside its transaction, where they are trusted —
   * known kept once it lands. A commit let go of before it kept nothing.
   */
  commit(revision: number | undefined): void {
    this.#committing = undefined;
    if (revision === undefined || this.#untrusted) return;
    this.#store.keepRevision(revision);
    this.#committing = revision;
  }

  /** The commit landed: the revision it kept is the rows'. */
  landed(): void {
    if (this.#committing !== undefined) this.#kept = this.#committing;
    this.#committing = undefined;
  }
}
