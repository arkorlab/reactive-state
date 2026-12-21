import type { Json, OperationCall, OperationReceipt } from '../program.ts';
import { argumentsOf } from '../runtime/operation-arguments.ts';
import type { ExternalWriteEnd } from '../server/context.ts';
import {
  HTTP_CONFLICT,
  HTTP_INTERNAL_ERROR,
  HTTP_UNAUTHORIZED,
  HTTP_UNPROCESSABLE,
} from '../status.ts';
import { digest } from './canonical.ts';
import { AuthorityError, isAuthorityError, messageOf, refusal, signInFirst } from './errors.ts';
import { Call, operationEvaluation, type OperationHooks } from './evaluation.ts';
import type { Core, Session } from './model.ts';
import { operationResult } from './operation-results.ts';
import { sessionLasts, sessionRevoked } from './sessions.ts';
import { scopeOf } from './views.ts';

/**
 * A server operation — an export of a `'use server'` module a component imports — run in the
 * authority, as the application's server asks for it under an operation id it made: once, however
 * often it is sent. A resend answers what the first answered, its refusal too; an id sent again for
 * another operation is refused (409).
 *
 * The operation is the application's own code, run with the session's user. What it returns is
 * its result. A refusal of the authority's (`forbidden()`, `refuse()`) is answered with its status;
 * anything else the code throws — its own checks of what it was sent — refuses the operation (422)
 * with the error's message. Either is definitive, and kept for a resend; a fault — the storage's,
 * or its time run out — is neither, and is not kept: its outcome is unknown, and the operation may
 * be sent again.
 *
 * The operation's code runs apart from the authority's queue (`OperationFlights`), which is
 * entered again to keep its outcome, if the session still lasts (`Running#execute`).
 *
 * The application's own tables (`followDrizzle`) are written by its own statements, which no
 * transaction of the authority's holds: so, before the first of them that may write, the operation
 * makes its record as a commit would, and a resend of it is never run again. Once one may have
 * landed, the operation is no refusal either: what it throws is a failure (500 `OPERATION_FAILED`),
 * and running past its time leaves it unsettled. Where every such statement was refused by the
 * database as a statement, nothing was written, and the record is let go of. An attempt answered as
 * of an outcome unknown sends no more of them.
 */

/** The longest message of a refusal that quotes what the operation threw. */
const MAX_MESSAGE_LENGTH = 500;

/** What an operation answered, as it is kept for a resend. */
type Outcome =
  | {
      readonly refusal: {
        readonly status: number;
        readonly code: string;
        readonly message: string;
      };
    }
  | {
      readonly receipt: {
        readonly committedRevision: number | null;
        readonly result: Json;
        readonly sessionChange?: Json;
      };
    }
  /**
   * What its record says of it, until its code settles: it was about to write the application's own
   * tables, at the authority's revision then.
   */
  | { readonly committed: { readonly revision: number }; readonly external: true }
  /**
   * It may have written the application's own tables, and then threw; the authority's revision
   * then.
   */
  | {
      readonly failed: { readonly committedRevision: number; readonly message: string };
      readonly external: true;
    };

/** How much of a statement an error that refuses it quotes. */
const SHOWN_STATEMENT = 80;

/** What an operation is, which one operation id names: the function, and what it was sent. */
function fingerprintOf(call: OperationCall): string {
  // The preparation is left out: it is the application server's own context, as the session is,
  // which keys the record of an operation rather than fingerprinting it.
  return digest(['operation', call.module, call.name, call.args]);
}

/**
 * What an operation that may have written the application's own tables and then threw is
 * answered, first and on a resend.
 */
function failure(message: string): AuthorityError {
  return refusal(
    HTTP_INTERNAL_ERROR,
    'OPERATION_FAILED',
    `The operation may have written the application's own tables, and then threw: ${message}`,
  );
}

/**
 * What an operation is answered whose outcome is unknown past what it did: it may have written the
 * application's own tables.
 */
function unsettled(): AuthorityError {
  return refusal(
    HTTP_INTERNAL_ERROR,
    'OPERATION_UNSETTLED',
    "The operation may have written the application's own tables; what it did after that is unknown.",
  );
}

/** A resend's answer: the first one's receipt, or its refusal or its failure again. */
function repeated(previous: Outcome, operationId: string): OperationReceipt {
  if ('refusal' in previous) {
    const { code, message, status } = previous.refusal;
    throw new AuthorityError(message, { code, status });
  }
  if ('failed' in previous) {
    throw failure(previous.failed.message);
  }
  if ('committed' in previous) {
    throw unsettled();
  }
  return { ...previous.receipt, deduplicated: true, operationId };
}

/** One run of an operation: its call, and what it may have written of the application's tables. */
export class Running {
  readonly #core: Core;
  readonly #session: Session;
  readonly #call: OperationCall;
  readonly #fingerprint: string;
  readonly #timer: Call;
  /** Whether its record was made before a write of the application's own tables. */
  #marked = false;
  /** How many writes of the application's own tables it began that have not ended. */
  #writing = 0;
  /** Whether a write of the application's own tables ended landed, or of an outcome unknown. */
  #wrote = false;
  /** The change of the application's session the code asked for; it counts once it succeeds. */
  #change: Json | undefined;
  /** The connections of the application's own tables it uses, each with its probe of a transaction. */
  readonly #connections = new Map<WeakKey, () => boolean>();
  /** What became of its answer: kept for a resend, or answered as of an outcome unknown. */
  #settled: 'abandoned' | 'kept' | undefined;
  /**
   * Whether its code has returned or thrown: what it sends after that, until it is answered, is
   * refused.
   */
  #ended = false;
  /**
   * Whether its answer is kept: always for an asserted session; for a demo session while its row
   * exists.
   */
  #keeping = true;
  /** Whether the answer that was kept is a refusal, which says no write of it happened. */
  #refusalKept = false;

  /** A run apart from the authority's queue: the time it is given says so (`Call`). */
  constructor(core: Core, session: Session, call: OperationCall) {
    this.#core = core;
    this.#session = session;
    this.#call = call;
    this.#fingerprint = fingerprintOf(call);
    this.#timer = new Call(
      `The server operation ${call.module}#${call.name}`,
      core.timeoutMs,
      false,
    );
  }

  /**
   * What the operation threw, as it is answered: a fault as itself, not kept (`#faulted`); one that
   * threw once a write of the application's own tables may have landed as a failure that may have
   * written, kept; a refusal of the session (401) as itself, not kept — a session that ended sends
   * nothing again; any other refusal as itself, and anything else as the operation's rejection
   * (422), each kept. Answered, the attempt sends no more writes of the application's own tables,
   * unless kept.
   */
  #refused(thrown: unknown): unknown {
    this.#settled = 'abandoned';
    if (this.#timer.fault !== undefined) {
      return this.#faulted(thrown);
    }
    if (this.#mayHaveWritten()) {
      const message = messageOf(thrown, MAX_MESSAGE_LENGTH);
      const committedRevision = this.#core.db.revision();
      try {
        this.#keep({ external: true, failed: { committedRevision, message } });
      } catch (error) {
        // Not kept, the record still says the operation may have written, which a resend answers.
        return error;
      }
      return failure(message);
    }
    const refused =
      thrown instanceof AuthorityError
        ? thrown
        : refusal(HTTP_UNPROCESSABLE, 'OPERATION_REJECTED', messageOf(thrown, MAX_MESSAGE_LENGTH));
    if (refused.status !== HTTP_UNAUTHORIZED) {
      const { code, message, status } = refused;
      try {
        this.#keep({ refusal: { code, message, status } });
      } catch (error) {
        // Not kept, the refusal is no answer: the operation's outcome is unknown, and it may be
        // sent again. The record made before a statement that was refused says it may have
        // written, which it did not: it is let go of, so that a resend runs it as one never made.
        this.#withdrawIfRefused();
        return error;
      }
    } else if (this.#marked) {
      try {
        this.#withdraw();
      } catch (error) {
        return error;
      }
    }
    return refused;
  }

  /** Tells the application's `onError` of `error`, unless it is the authority's own refusal. */
  #told(error: unknown): void {
    if (!isAuthorityError(error)) {
      const { module, name, operationId } = this.#call;
      this.#core.report(error, { kind: 'operation', module, name, operationId });
    }
  }

  /**
   * `changeSession`: takes the change the code asks for, once, while the run is under way; refused
   * while a connection of the application's own tables it uses is in a transaction, whose rollback
   * it could not follow; and refused once the run has answered or timed out.
   */
  #changeSession(change: Json): void {
    if (this.#timer.settled) {
      throw new TypeError(
        'changeSession(change) was called after the server operation had settled or timed out — its code ended, and its answer is built: a change the authority does not see is not kept.',
      );
    }
    if (this.#inTransactionOfTheApplication()) {
      throw new TypeError(
        "changeSession(change) is called while a statement or a transaction of the application's own tables is under way, which it cannot follow: call it once they have returned.",
      );
    }
    if (this.#change !== undefined) {
      throw new TypeError('changeSession(change): a server operation changes the session once.');
    }
    this.#change = change;
  }

  /**
   * Whether a connection of the application's own tables it uses is in a transaction now, by the
   * connection's own state; one whose probe throws counts as in one.
   */
  #inTransactionOfTheApplication(): boolean {
    for (const probe of this.#connections.values()) {
      let inTransaction: boolean;
      try {
        inTransaction = probe();
      } catch {
        inTransaction = true;
      }
      if (inTransaction) return true;
    }
    return false;
  }

  /** What a connection the operation uses is told: one probe for it, which the answer lets go of. */
  #applicationConnection(connection: WeakKey, inTransaction: () => boolean): () => void {
    this.#connections.set(connection, inTransaction);
    return () => {
      this.#connections.delete(connection);
    };
  }

  /** What the code of the operation's evaluation tells it of. */
  #hooks(): OperationHooks {
    return {
      applicationConnection: (connection, inTransaction) =>
        this.#applicationConnection(connection, inTransaction),
      changeSession: (change) => {
        this.#changeSession(change);
      },
      externalWrite: (sql) => this.#externalWrite(sql),
      prepared: () => {
        if (this.#timer.settled) {
          throw new TypeError(
            'prepared() was read after the server operation that started it had settled or timed out: its preparation belongs to that call alone, and code that outlives it is not handed it.',
          );
        }
        return this.#call.prepared;
      },
    };
  }

  /** Whether a write of the application's own tables may have landed: one ended so, or under way. */
  #mayHaveWritten(): boolean {
    return this.#wrote || this.#writing > 0;
  }

  /**
   * A fault of the call's — its time, the storage's — as it is answered: as itself, not kept, as
   * before; of an operation that may have written the application's own tables, as unsettled, which
   * its record answers a resend. Where each write it sent was refused as a statement, the record is
   * let go of, and it may be sent again: it sends no more.
   */
  #faulted(thrown: unknown): unknown {
    if (this.#marked) {
      if (this.#mayHaveWritten()) {
        return unsettled();
      }
      try {
        this.#withdraw();
      } catch (error) {
        return error;
      }
    }
    return thrown;
  }

  /**
   * Notes that the operation's code is about to send `sql`, a statement that may write a table of
   * the application's own: before the first, its record is made, which a resend finds — and the
   * operation runs no more — and how each ends says what its answer may be. An attempt whose answer
   * is a fault's, or of an outcome unknown, sends no more of them; one whose answer was kept sends
   * them as before, but for one whose answer is a refusal. None is sent once its session was ended
   * (`sessionRevoked`).
   */
  #externalWrite(sql: string): (ended: ExternalWriteEnd) => void {
    if (this.#settled === 'kept' && !this.#refusalKept) {
      if (sessionRevoked(this.#core, this.#session)) throw signInFirst();
      return () => {
        // Its answer is kept: a resend answers that, whatever this statement does.
      };
    }
    // A kept refusal says no write took place. After the operation's code ends, later writes
    // require a kept outcome.
    if (this.#settled !== undefined || this.#ended || this.#timer.fault !== undefined) {
      throw new Error(
        `The server operation ${this.#call.module}#${this.#call.name} has an outcome other than its code's, and sends no more statements: ${sql.slice(0, SHOWN_STATEMENT)}`,
      );
    }
    // Apart from the queue a logout completes while the code awaits: what its session's end leaves
    // of the run is what was sent before it. The refusal, and a storage that fails the look at the
    // session or the record, are the call's outcome, whatever the code does with the error.
    try {
      if (sessionRevoked(this.#core, this.#session)) {
        throw signInFirst();
      }
      if (!this.#marked) {
        this.#mark();
      }
    } catch (error) {
      throw this.#timer.faulted(error instanceof Error ? error : new Error(String(error)));
    }
    this.#writing += 1;
    let told = false;
    return (ended) => {
      if (told) return;
      told = true;
      this.#writing -= 1;
      if (ended !== 'none') this.#wrote = true;
    };
  }

  /**
   * Makes the operation's record before its first write of the application's own tables: should
   * its answer be lost, a resend says it may have written, and runs it not.
   */
  #mark(): void {
    // A session that was ended makes none: nothing would sweep it, and no resend is presented.
    if (sessionLasts(this.#core, this.#session)) {
      const { db } = this.#core;
      const revision = db.revision();
      this.#core.sweep();
      db.insertOperation({
        created: this.#core.clock(),
        fingerprint: this.#fingerprint,
        id: this.#call.operationId,
        kind: 'operation',
        outcome: JSON.stringify({ committed: { revision }, external: true } satisfies Outcome),
        revision,
        sessionId: this.#session.id,
      });
    }
    this.#marked = true;
  }

  /** `#withdraw`, where its record is held and no write may have landed; the record stays where that fails. */
  #withdrawIfRefused(): void {
    if (!this.#marked || this.#mayHaveWritten()) return;
    try {
      this.#withdraw();
    } catch {
      // The storage fails still: the record stays, which a resend answers as unsettled.
    }
  }

  /** Lets go of the record `#mark` made: each write it was made for was refused as a statement. */
  #withdraw(): void {
    this.#core.db.deleteOperation(this.#session.id, this.#call.operationId);
    this.#marked = false;
  }

  /** Keeps what the operation answered: in its record, made before its first write or now. */
  #keep(outcome: Outcome): void {
    if (!this.#keeping) {
      return;
    }
    const { db } = this.#core;
    const { id: sessionId } = this.#session;
    const { operationId } = this.#call;
    if (this.#marked) {
      db.settleOperation(sessionId, operationId, JSON.stringify(outcome));
    } else {
      // What no asserted session needs any more is let go of beside it, as beside a commit.
      this.#core.sweep();
      db.insertOperation({
        created: this.#core.clock(),
        fingerprint: this.#fingerprint,
        id: operationId,
        kind: 'operation',
        outcome: JSON.stringify(outcome),
        revision: db.revision(),
        sessionId,
      });
    }
    this.#settled = 'kept';
    this.#refusalKept = 'refusal' in outcome;
  }

  /** Where it is asked: whether the answer is kept, which a session that was ended forgoes. */
  #alive(checkSession: boolean): void {
    if (checkSession && !sessionLasts(this.#core, this.#session)) {
      this.#keeping = false;
    }
  }

  /** Writes to the authority's storage as the answer is kept; a failure is the call's fault. */
  #stored(write: () => void): void {
    try {
      write();
    } catch (error) {
      if (!isAuthorityError(error)) {
        this.#timer.faulted(error instanceof Error ? error : new Error(String(error)));
      }
      throw error;
    }
  }

  /** What the operation threw, answered and told to the application: the error to throw. */
  #failed(thrown: unknown): unknown {
    // Answered first: what the hook does to the error changes nothing of the answer or its record.
    const answered = this.#refused(thrown);
    this.#told(thrown);
    // A fault that answers in a refusal's place (its keeping failed) is the application's to hear.
    if (answered !== thrown) {
      this.#told(answered);
    }
    return answered;
  }

  /**
   * The operation's code, run in its evaluation within its time: nothing of the authority's
   * storage is read or written but the record `#mark` makes before a write of the application's
   * own tables. What becomes of its answer is the function returned (`Finish`), which keeps the
   * outcome: the caller runs it where the authority's storage may be written, with nothing between.
   */
  async execute(operation: (...args: readonly unknown[]) => unknown): Promise<Finish> {
    const timer = this.#timer;
    const scope = scopeOf(this.#core, timer, this.#session);
    const args = argumentsOf(this.#call.args);
    try {
      const returned = await timer.run(
        operationEvaluation(scope, this.#hooks()),
        // What the operation answers, though it be no promise: one it throws becomes the run's.
        () => Promise.resolve(operation(...args)),
      );
      if (timer.fault !== undefined) {
        throw timer.fault.error;
      }
      // No revision: what it wrote of the application's own tables commits as their logs are read.
      const receipt = {
        committedRevision: null,
        result: operationResult(returned),
        ...(this.#change !== undefined && { sessionChange: this.#change }),
      };
      return (checkSession) => {
        try {
          // Kept as the operation's code is answered: a storage that fails it — the session's
          // read too — is the call's fault, and the receipt is not answered.
          this.#stored(() => {
            this.#alive(checkSession);
            this.#keep({ receipt });
          });
        } catch (error) {
          throw this.#failed(timer.fault === undefined ? timer.outcome(error) : timer.fault.error);
        }
        return { ...receipt, deduplicated: false, operationId: this.#call.operationId };
      };
    } catch (error) {
      const thrown = timer.fault === undefined ? timer.outcome(error) : timer.fault.error;
      return (checkSession) => {
        try {
          this.#stored(() => {
            this.#alive(checkSession);
          });
        } catch (error_) {
          // The code's own outcome is lost to the fault, as a keeping that failed loses it: the
          // application hears of both, and the fault is answered, not kept.
          this.#told(thrown);
          throw this.#failed(timer.fault === undefined ? timer.outcome(error_) : timer.fault.error);
        }
        throw this.#failed(thrown);
      };
    } finally {
      this.#ended = true;
      timer.close();
    }
  }
}

/**
 * What ends an operation's run: its receipt, or the error it throws. It keeps the outcome for a
 * resend. Where `checkSession` is set, a demo session whose row is gone since the run began keeps
 * nothing: the outcome is answered as it is, since no resend can present that session. An asserted
 * session always keeps it, though its assertion expired or its key was ended meanwhile (the ended
 * key's receipts are swept as any are). A storage that fails the check is the call's fault.
 */
export type Finish = (checkSession: boolean) => OperationReceipt;

/**
 * The answer kept for `session`'s operation id, as a resend gets it, or none; an id kept for
 * another operation is refused (409).
 */
export function keptAnswer(
  core: Core,
  session: Session,
  call: OperationCall,
): OperationReceipt | undefined {
  const { operationId } = call;
  const previous = core.db.operation(session.id, operationId);
  if (previous === undefined) {
    return undefined;
  }
  if (previous.kind !== 'operation' || previous.fingerprint !== fingerprintOf(call)) {
    throw refusal(
      HTTP_CONFLICT,
      'OPERATION_REUSED',
      'That operation id was used for another operation.',
    );
  }
  core.metrics.deduplicated += 1;
  return repeated(JSON.parse(previous.outcome) as Outcome, operationId);
}

/** A new run of the operation for `session`, counted. */
export function runningOf(core: Core, session: Session, call: OperationCall): Running {
  core.metrics.operationRuns += 1;
  return new Running(core, session, call);
}
