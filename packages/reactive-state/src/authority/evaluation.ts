import type { User } from '../program.ts';
import { type Evaluation, evaluate, type TableRead } from '../server/context.ts';
import type { Dependencies } from './dependencies.ts';
import { asRefusal, isAuthorityError } from './errors.ts';
import { type Reader, readTablesIn, type Tables } from './tables.ts';

/**
 * How the authority runs the application's code — a page's components as it renders them, the
 * components a write replays, a server operation — and what that code's `requireUser` and its
 * statements' reads are answered with, or noted as, while it runs.
 *
 * Only the authority's refusals keep their status: `forbidden()`'s, `refuse()`'s, and the
 * session's own that `requireUser` throws, of whichever copy of the package. A read that failed
 * otherwise — a storage error, a statement the follow refuses in a render — makes the call's
 * outcome that fault, whatever the code did with it:
 * caught, it would otherwise become a refusal, or an answer read wrong. A call still running after
 * its time is a fault as well, and the authority's queue moves on without it: what its code reads
 * after that is refused.
 */

/** How long a call may run unless the authority is told otherwise. */
const CALL_TIMEOUT_MS = 5000;

/**
 * What a call still running at its deadline faults with, and every evaluation under it: no answer of
 * its code's, which the allowance cut short.
 */
export class CallTimeoutError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CallTimeoutError';
  }
}
/** The longest wait a timer takes: a longer one would fire at once. */
const LONGEST_TIMER_MS = 2_147_483_647;

/**
 * The authority's clocks: the time of day, `clock` — the one it was given, or `Date.now` — and one
 * that moves forward alone, of how long a request waited: the one it was given, else the clock where
 * a test gives one, else `performance.now()`.
 */
export function clocksOf(
  given: {
    readonly monotonic?: (() => number) | undefined;
    readonly clock?: (() => number) | undefined;
  },
  clock: () => number,
): { readonly clock: () => number; readonly monotonic: () => number } {
  return { clock, monotonic: given.monotonic ?? given.clock ?? (() => performance.now()) };
}

/** How long a call may run, as the authority was told: a wait a timer can take. */
export function timeoutOf(milliseconds: number | undefined): number {
  if (milliseconds === undefined) {
    return CALL_TIMEOUT_MS;
  }
  if (!Number.isFinite(milliseconds) || milliseconds <= 0 || milliseconds > LONGEST_TIMER_MS) {
    throw new TypeError(
      `A call's timeout is a number of milliseconds above 0 and up to ${String(LONGEST_TIMER_MS)}.`,
    );
  }
  return milliseconds;
}

/**
 * One call of the engine's that runs the application's code: its time, and the fault its reads
 * and writes raised, if one did. It is open until it is closed, or its time is up.
 */
export class Call {
  readonly #what: string;
  readonly #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #enclosing: Call | undefined;
  /** What ends each run under way when the call's time is up. */
  readonly #running = new Set<(error: Error) => void>();
  #open = true;
  #fault: { readonly error: unknown } | undefined;
  #timedOut: Error | undefined;
  /** What the call's code read that makes its answer the request's: none until it reads one. */
  #requestBound: string | undefined;
  /**
   * How many reads of the call's code made its answer the request's, and the last of them: what one
   * part of the call read of the request since a mark (`boundSince`).
   */
  #boundReads = 0;
  #lastBound: string | undefined;
  /**
   * What the call's code read that no commit announces the change of, by name, in a session's
   * render: the first of it, how many, and, of each mark taken (`markUntracked`), the first read
   * after it — the read whose number the mark is — so that a rendering the memo keeps is timed by
   * the read its evaluation was.
   */
  #untracked: string | undefined;
  #untrackedReads = 0;
  readonly #firstAfter = new Map<number, string | undefined>();

  /** Ends this call and every evaluation under it at its enclosing call's deadline. */
  readonly #expire = (error: Error): void => {
    this.#fault ??= { error };
    this.#timedOut = error;
    this.#open = false;
    for (const end of this.#running) {
      end(error);
    }
  };

  /** Whether a fault of the call was told to the application's `onError` where it was met. */
  reported = false;

  /** The absolute end of the original call's allowance, on the monotonic clock. */
  readonly deadline: number;

  /**
   * `under` is the call this one runs inside, which it ends with, or whether the call holds the
   * authority's one queue while its code runs: a call apart from it (a server operation) is
   * answered when it settles.
   */
  constructor(what: string, timeoutMs: number, under: Call | boolean = true, deadline?: number) {
    this.#what = what;
    const enclosing = under instanceof Call ? under : undefined;
    this.#enclosing = enclosing;
    this.deadline = enclosing?.deadline ?? deadline ?? performance.now() + timeoutMs;
    if (enclosing === undefined) {
      const consequence =
        under === false
          ? "it runs apart from the authority's queue, which moves on, and its caller waits for it."
          : "it holds the authority's one queue, which every request waits in.";
      const expire = (): void => {
        this.#expire(
          new CallTimeoutError(
            `${what} did not settle within ${String(timeoutMs)} ms: ${consequence}`,
          ),
        );
      };
      const remaining = this.deadline - performance.now();
      if (remaining <= 0) expire();
      else this.#timer = setTimeout(expire, remaining);
    } else if (enclosing.#timedOut === undefined) {
      enclosing.#running.add(this.#expire);
    } else {
      this.#expire(enclosing.#timedOut);
    }
  }

  #stillOpen(): void {
    if (!this.#open) {
      throw new Error(
        `${this.#what} was read after it had settled, or timed out: nothing answers it now.`,
      );
    }
  }

  async #awaited<V>(pending: Promise<V>): Promise<V> {
    try {
      const value = await pending;
      this.#stillOpen();
      return value;
    } catch (error) {
      // A read that settles once the call closed is no part of its outcome.
      if (!isAuthorityError(error) && this.#open) {
        this.#fault ??= { error };
      }
      throw error;
    }
  }

  /** The fault the call's reads and writes raised: its outcome, whatever its code did. */
  get fault(): { readonly error: unknown } | undefined {
    return this.#fault;
  }

  /** Answers one read or write of the call's code, noting a fault it raises. */
  answer<T>(read: () => T): T {
    this.#stillOpen();
    try {
      const answered = read();
      // A read that answers in time — of the application's SQL, a row's: what it fails with is the
      // call's fault as well, and an answer that comes after the call settled is none.
      return answered instanceof Promise ? (this.#awaited(answered) as T) : answered;
    } catch (error) {
      if (!isAuthorityError(error)) {
        this.#fault ??= { error };
      }
      throw error;
    }
  }

  /**
   * What the call's code read that only the request answers — the session's identity, an input
   * nothing tracks — where it read one. It stays read whatever the code did next: a render that
   * caught the refusal it was answered with is the request's all the same.
   */
  get requestBound(): string | undefined {
    return this.#requestBound;
  }

  /** Notes that the call's code read `what`, which makes its answer the request's. */
  boundToRequest(what: string): void {
    this.#requestBound ??= what;
    this.#boundReads += 1;
    this.#lastBound = what;
  }

  /** A mark of what the call's code read of the request so far, for `boundSince` to read past. */
  get boundMark(): number {
    return this.#boundReads;
  }

  /**
   * What the call's code read that only the request answers since `mark` (`boundMark`) — the last
   * of it — or nothing where it read none since: what one component's rendering read of the request,
   * the components it renders included, which the memo keeps with it (`MemoEntry.requestBound`).
   */
  boundSince(mark: number): string | undefined {
    return this.#boundReads > mark ? this.#lastBound : undefined;
  }

  /**
   * What the call's code read, in a render, that no commit announces the change of — the clock,
   * chance, another service, a statement its follow could not plan — by the first such read's
   * name, where it read one: what makes a session's render timed, and a shared child's rendering,
   * which times each session's render that takes it. It binds the render to no request.
   */
  get untracked(): string | undefined {
    return this.#untracked;
  }

  /** Notes that the call's code read `what`, which no commit announces the change of. */
  readUntracked(what: string): void {
    this.#untracked ??= what;
    // The first read after each mark taken at this count, which no read before it was.
    if (this.#firstAfter.has(this.#untrackedReads)) {
      this.#firstAfter.set(this.#untrackedReads, what);
    }
    this.#untrackedReads += 1;
  }

  /** A mark of what the call's code read untracked so far, for `untrackedSince` to read past. */
  markUntracked(): number {
    const mark = this.#untrackedReads;
    if (!this.#firstAfter.has(mark)) {
      this.#firstAfter.set(mark, undefined);
    }
    return mark;
  }

  /**
   * What the call's code read untracked since `mark` (`markUntracked`) — the first of it, as the
   * call's own note is its first — or nothing: what one component's rendering read, the components
   * it renders included, which the memo keeps with it (`MemoEntry.untracked`), so that a render
   * that takes it from the memo is timed by the read evaluating it was timed by.
   */
  untrackedSince(mark: number): string | undefined {
    return this.#firstAfter.get(mark);
  }

  /** Notes `error`, a fault of the code's, as the call's outcome, and answers it to be thrown. */
  faulted(error: Error): Error {
    this.#fault ??= { error };
    return error;
  }

  /** Runs `body`, within the call's time. */
  async within<T>(body: () => Promise<T>): Promise<T> {
    if (this.#timedOut !== undefined) {
      throw this.#timedOut;
    }
    const { promise, reject } = Promise.withResolvers<never>();
    this.#running.add(reject);
    try {
      return await Promise.race([body(), promise]);
    } finally {
      this.#running.delete(reject);
    }
  }

  /** Runs the application's `body` in `evaluation`, within the call's time. */
  async run<T>(evaluation: Evaluation, body: () => Promise<T>): Promise<T> {
    return this.within(async () => evaluate(evaluation, body));
  }

  /**
   * What the call's code threw, as the call answers it: the fault its reads raised, where one did;
   * a refusal of any copy of the package as this copy's; anything else as it is.
   */
  outcome(thrown: unknown): unknown {
    return this.#fault === undefined ? asRefusal(thrown) : this.#fault.error;
  }

  /** Whether the call has answered, or timed out: nothing it is asked is answered now. */
  get settled(): boolean {
    return !this.#open;
  }

  close(): void {
    this.#open = false;
    clearTimeout(this.#timer);
    if (this.#enclosing !== undefined) {
      this.#enclosing.#running.delete(this.#expire);
    }
  }
}

/** What every evaluation of one call shares: the call, the tables, and the session's user. */
export interface Scope {
  readonly call: Call;
  readonly tables: Tables;
  /** The session's user, while the session lasts: the authority's refusal (401) once it ends. */
  readonly user: () => User;
  /** The session's user, or `null` for a call of none; the session's, where not given. */
  readonly optionalUser?: () => User | null;
  /**
   * Whether the call renders what every visitor is to share: then nothing it reads of the request
   * is answered, and the call is the request's from the read on (`Call.requestBound`).
   */
  readonly shared?: boolean;
  /** Told of each read of the database the call's code makes: what counts them, where anything does. */
  readonly onRead?: () => void;
  /** Told of what each statement of the application's own read, where anything counts them. */
  readonly onTableReads?: (reads: readonly TableRead[]) => void;
  /** Whether the call renders for an event stream (`Evaluation.streamed`). */
  readonly streamed?: boolean;
}

/** What a call reads of its session. */
function reads(scope: Scope): Pick<Evaluation, 'optionalUser' | 'shared' | 'user'> {
  return {
    optionalUser: () => scope.call.answer(scope.optionalUser ?? scope.user),
    shared: scope.shared === true ? scope.call : undefined,
    user: () => scope.call.answer(scope.user),
  };
}

/**
 * What a component reads as it renders, or as a write replays it: what each statement of the
 * application's own read, noted in `track` where the render is followed, each told to `queried`.
 * What its code reads untracked is noted on the call
 * (`Call.untracked`) — of a render every visitor shares too, where a read that binds it to the
 * request does not (a date of no argument): a shared child's call, which times each session's
 * render that takes the child (`SharedChildren.rendering`), and a shared render's memo entries,
 * which a child's render may take; nothing reads it of a shared view or a shell.
 */
export function renderEvaluation(
  scope: Scope,
  track: Dependencies | undefined,
  queried?: () => void,
): Evaluation {
  const reader: Reader = { tables: scope.tables, track };
  return {
    ...reads(scope),
    readTables: (answered) => {
      queried?.();
      scope.onRead?.();
      return scope.call.answer(async () => {
        const read = await answered();
        readTablesIn(reader, read);
        scope.onTableReads?.(read);
      });
    },
    streamed: scope.streamed,
    untracked: scope.call,
  };
}

/** What the operation under way is told of its code's doings. */
export type OperationHooks = Pick<
  Evaluation,
  'applicationConnection' | 'changeSession' | 'externalWrite' | 'prepared'
>;

/**
 * What a server operation reads: its session, noted nowhere — nothing renders an operation again.
 * Each statement its code sends that may write a table of the application's own is told to
 * `externalWrite` first.
 */
export function operationEvaluation(scope: Scope, hooks: OperationHooks = {}): Evaluation {
  return { ...reads(scope), ...hooks };
}
