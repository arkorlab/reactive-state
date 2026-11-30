import type { OperationCall, OperationReceipt } from '../program.ts';
import { HTTP_TOO_MANY_REQUESTS } from '../status.ts';
import { refusal } from './errors.ts';
import type { Core } from './model.ts';
import { keptAnswer, type Running, runningOf, runOperation } from './operations.ts';

/**
 * The server operations an authority runs apart from its queue. An application whose every table
 * is external — a follow's (`followDrizzle`) — has none the authority holds, so an operation's code
 * writes nothing of the authority's, and only awaits the application's own database: it need not
 * hold the queue every page's render waits in while it does. Such a call enters the queue twice:
 *
 * - first, to resolve its session, read the record of its operation id, and answer a kept outcome
 *   as a resend is answered; where a run of the same session and id is under way, the call waits
 *   for it apart from the queue and begins again; otherwise it reserves the id and a place to run;
 * - last, once the code has settled, to keep the outcome — an asserted session always keeps it, a
 *   demo session while its row exists — and to release the reservation, whatever came of it, so
 *   that a call that waited always wakes.
 *
 * A field update of the same session and operation id waits for a run under way as well (`write`).
 * Each place is held until both the call and the application code settle. The authority can
 * answer a deadline while the application's promise is still pending.
 *
 * Runs apart from the queue run beside one another, and beside renders. A PGlite has one session,
 * which each of them shares: a transaction on it is opened with `db.transaction`, which takes
 * PGlite's lock, and not by a `BEGIN` statement, which takes none — a run beside that one reads and
 * writes inside it, and its `ROLLBACK` takes their writes with it. A pool's connections and D1 share
 * no session.
 */

/** How many operations an authority can admit outside its queue at once. */
const MAX_ACTIVE_OPERATIONS = 64;
/** How many of those places a single session may occupy. */
const MAX_ACTIVE_PER_SESSION = 16;

/** What the first entry of the queue found. */
type Begun =
  | { readonly kind: 'kept'; readonly receipt: OperationReceipt }
  | { readonly kind: 'flying'; readonly flight: Promise<void> }
  | {
      readonly kind: 'reserved';
      readonly running: Running;
      readonly key: string;
      readonly sessionId: string;
    };

/** How a call joins the authority's queue, the closing authority's refusal included. */
export type Enter = <T>(body: () => Promise<T> | T) => Promise<T>;

/** The reservation of a session's operation id: the two never run together. */
function keyOf(sessionId: string, operationId: string): string {
  return JSON.stringify([sessionId, operationId]);
}

/** The runs apart from the queue that are under way, by the session and the operation id. */
export class OperationFlights {
  readonly #enter: Enter;
  /**
   * Whether the operations run apart from the queue: every table the application declares is
   * external.
   */
  readonly #apart: boolean;
  readonly #flying = new Map<string, { readonly done: Promise<void>; readonly end: () => void }>();
  readonly #activeBySession = new Map<string, number>();
  #active = 0;
  #closing = false;

  constructor(enter: Enter, apart: boolean) {
    this.#enter = enter;
    this.#apart = apart;
  }

  /**
   * The first entry of the queue: the session, the kept answer, the run under way, or a
   * reservation.
   */
  #begin(core: Core, sessionId: unknown, call: OperationCall): Begun {
    const session = core.session(sessionId);
    const key = keyOf(session.id, call.operationId);
    const under = this.#flying.get(key);
    if (under !== undefined) {
      return { flight: under.done, kind: 'flying' };
    }
    const receipt = keptAnswer(core, session, call);
    if (receipt !== undefined) {
      return { kind: 'kept', receipt };
    }
    // A call that waited for a run is answered from its record to the end; none begins a new run.
    if (this.#closing) {
      throw new Error('The authority is closed');
    }
    const active = this.#activeBySession.get(session.id) ?? 0;
    if (active >= MAX_ACTIVE_PER_SESSION || this.#active >= MAX_ACTIVE_OPERATIONS) {
      throw refusal(
        HTTP_TOO_MANY_REQUESTS,
        'TOO_MANY_OPERATIONS',
        'Too many server operations are running. Try again shortly.',
      );
    }
    const running = runningOf(core, session, call, false);
    const { promise, resolve } = Promise.withResolvers<undefined>();
    this.#flying.set(key, {
      done: promise,
      end: () => {
        resolve(undefined);
      },
    });
    this.#activeBySession.set(session.id, active + 1);
    this.#active += 1;
    return { key, kind: 'reserved', running, sessionId: session.id };
  }

  /** Releases a reservation, which wakes the calls that wait for it. */
  #release(key: string): void {
    this.#flying.get(key)?.end();
    this.#flying.delete(key);
  }

  /** Releases capacity once the application code itself has settled. */
  async #releaseCapacity(sessionId: string, body: Promise<unknown> | undefined): Promise<void> {
    try {
      if (body !== undefined) await body;
    } finally {
      const left = (this.#activeBySession.get(sessionId) ?? 1) - 1;
      if (left === 0) this.#activeBySession.delete(sessionId);
      else this.#activeBySession.set(sessionId, left);
      this.#active -= 1;
    }
  }

  /** The code of a run that holds a reservation, outside the queue, and its last entry of it. */
  async #finish(
    begun: Extract<Begun, { readonly kind: 'reserved' }>,
    operation: (...args: readonly unknown[]) => unknown,
  ): Promise<OperationReceipt> {
    let body: Promise<unknown> | undefined;
    try {
      const finish = await begun.running.execute((...args) => {
        body = Promise.resolve(operation(...args));
        return body;
      });
      return await this.#enter(() => finish(true));
    } finally {
      void this.#releaseCapacity(begun.sessionId, body).catch(() => {
        // `execute` handles the call's outcome.
      });
      this.#release(begun.key);
    }
  }

  /** One server operation: its receipt, or the error it throws. */
  async operate(
    core: Core,
    sessionId: unknown,
    call: OperationCall,
    operation: (...args: readonly unknown[]) => unknown,
  ): Promise<OperationReceipt> {
    if (!this.#apart) {
      return this.#enter(async () => runOperation(core, sessionId, call, operation));
    }
    for (;;) {
      const begun = await this.#enter(() => this.#begin(core, sessionId, call));
      if (begun.kind === 'kept') {
        return begun.receipt;
      }
      if (begun.kind === 'flying') {
        await begun.flight;
        continue;
      }
      return this.#finish(begun, operation);
    }
  }

  /**
   * `body`, a write to a field, in the queue: where a run of the same session and operation id is
   * under way, it waits for the run apart from the queue and begins again. If the run kept a
   * record, the field write refuses the id as another kind. Without runs apart, it is `body`.
   */
  async write<T>(
    core: Core,
    sessionId: unknown,
    operationId: string,
    body: () => Promise<T>,
  ): Promise<T> {
    if (!this.#apart) {
      return this.#enter(body);
    }
    for (;;) {
      const step = await this.#enter(async () => {
        const flight = this.#flying.get(keyOf(core.session(sessionId).id, operationId));
        return flight === undefined ? { value: await body() } : { flight: flight.done };
      });
      if ('value' in step) {
        return step.value;
      }

      await step.flight;
    }
  }

  /**
   * Refuses the runs that begin from now on: a call is still answered from a kept record, but none
   * reserves an id.
   */
  refuse(): void {
    this.#closing = true;
  }

  /** Waits for every run under way; each is bounded by its own time. */
  async settled(): Promise<void> {
    while (this.#flying.size > 0) {
      await Promise.all([...this.#flying.values()].map(({ done }) => done));
    }
  }
}
