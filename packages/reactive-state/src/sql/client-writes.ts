import {
  beganWrite,
  type ExternalWriteEnd,
  operationUnderway,
  sentAsWrite,
} from '../server/context.ts';
import { callbackOf, rejection } from './client-objects.ts';
import { codeOf, OWN } from './client-plans.ts';
import { sqlTokens } from './lex.ts';
import type { Volatile } from './volatility.ts';

/**
 * What a server operation's statements to PostgreSQL tell the authority, which runs an operation at
 * most once (`sentAsWrite`): before it goes, each that may write a table, and how it ended. A text
 * reads alone where each of its statements begins with `SELECT`, `VALUES`, `TABLE`, `SHOW` or
 * `WITH` and holds no word of a write — `INSERT`, `UPDATE`, `DELETE`, `MERGE`, nor `INTO` of a
 * table made or `FOR` of rows locked — read alike whether or not the session's strings take `\` as
 * an escape; any other may write, and so may what runs no text of its own: the raw protocol, a
 * template. So may a read that calls a function of the application's own that writes — a volatile
 * one, asked of the catalog (`volatility.ts`) — by its name, with a schema before it or none.
 *
 * An error of an SQLSTATE of a statement refused — its text, a value, a constraint, a transaction
 * that could not go on, a function's `RAISE` — says it wrote nothing, a text of one statement's;
 * any other — a connection lost, the server shutting down, an error of its own — that it may have.
 * In a transaction, what a statement writes lands as the transaction commits: it ends as the
 * transaction does — landed as its `COMMIT` answers, nothing where it rolls back — and the
 * `COMMIT` of one that wrote is a write of its own, which an operation that sends no more refuses.
 */

/** The words a statement that reads alone begins with. */
const READ_OPENINGS: ReadonlySet<string> = new Set(['select', 'show', 'table', 'values', 'with']);
/** The words of a write and of a table a read makes: none is in a read's text. */
const WRITING: ReadonlySet<string> = new Set(['delete', 'insert', 'into', 'merge', 'update']);
/**
 * The classes of SQLSTATE of a statement refused, which wrote nothing: of a feature, a row too many,
 * a value, a constraint, a transaction's state, its rollback, the text, and PL/pgSQL's `RAISE`.
 */
const REFUSED_CLASSES = ['0A', '21', '22', '23', '25', '40', '42', 'P0'] as const;
/** The words past `FOR` of a locking clause, which a read of `substring(x from 1 for 3)` has not. */
const LOCKING: ReadonlySet<string> = new Set(['key', 'no', 'share', 'update']);
/**
 * The words of a statement that runs code of its own — a procedure, a `DO` block — which may commit
 * before it raises: none of its errors says it wrote nothing.
 */
const RUNS_CODE: ReadonlySet<string> = new Set(['call', 'do']);
/** An SQLSTATE: five digits or capitals. */
const SQLSTATE = /^[\dA-Z]{5}$/u;
/** A statement that undoes a transaction, which writes nothing, and is never refused. */
const UNDOES = /^\s*(?:abort|rollback)\b/iu;
/** The methods of a connection's that run a statement: a text, a template, the raw protocol. */
const SENDS: readonly RegExp[] = [/^(?:exec|query|sql)$/u, /^execProtocol/u];

/** The text `first` holds, as a string or an object's: what a `query` runs. */
export function textOf(first: unknown): unknown {
  return typeof first === 'object' && first !== null ? Reflect.get(first, 'text') : first;
}

/** The statements of `tokens`, a text's, past their `;`s: those of no token left out. */
function statementsOf(tokens: readonly string[]): readonly (readonly string[])[] {
  const statements: string[][] = [[]];
  for (const part of tokens) {
    if (part === ';') statements.push([]);
    else statements.at(-1)?.push(part);
  }
  return statements.filter((each) => each.length > 0);
}

/** The statements of `sql`, read with strings that take `\` as an escape or not; none unread. */
function readOf(sql: string, conforming: boolean): readonly (readonly string[])[] | undefined {
  const tokens = sqlTokens(sql, conforming);
  return tokens === undefined ? undefined : statementsOf(tokens);
}

/** Whether `tokens`, a statement's, read alone: it opens as a read, and holds no word of a write. */
function readsAlone(tokens: readonly string[]): boolean {
  // A set operation is written `(select …) union (select …)`: its parentheses open the read.
  const opening = tokens.find((word) => word !== '(');
  const locks = tokens.some((word, at) => word === 'for' && LOCKING.has(tokens[at + 1] ?? ''));
  return READ_OPENINGS.has(opening ?? '') && !locks && tokens.every((word) => !WRITING.has(word));
}

/** Whether `sql`, a text of PostgreSQL's, writes nothing, however the session reads its strings. */
export function readsOnly(sql: string): boolean {
  return [true, false].every(
    (conforming) => readOf(sql, conforming)?.every((tokens) => readsAlone(tokens)) === true,
  );
}

/** The words a statement that ends the transaction under way begins with. */
const ENDINGS: ReadonlySet<string> = new Set(['abort', 'commit', 'end', 'rollback']);

/**
 * Whether `tokens`, a statement's, end the transaction under way: begin with one of `ENDINGS`, but
 * for a rollback to a savepoint (`ROLLBACK TO sp`, which leaves what was written before it) and for
 * a prepared transaction's commit or rollback (another transaction's).
 */
function endsIn(tokens: readonly string[]): boolean {
  if (!ENDINGS.has(tokens[0] ?? '')) return false;
  const next = tokens[1];
  const after = next === 'work' || next === 'transaction' ? tokens[2] : next;
  return after !== 'prepared' && (after !== 'to' || tokens[0] !== 'rollback');
}

/**
 * Whether a statement of `sql` ends the transaction under way, however the session reads its
 * strings: the forms `COMMIT;`, `END` or `COMMIT AND CHAIN`, which a client that reads a whole
 * `COMMIT` and `ROLLBACK` does not see end it. A text no syntax reads may have.
 */
export function endsTransaction(sql: string): boolean {
  const readings = [true, false]
    .map((conforming) => readOf(sql, conforming))
    .filter((statements) => statements !== undefined);
  return (
    readings.length === 0 ||
    readings.some((statements) => statements.some((tokens) => endsIn(tokens)))
  );
}

/**
 * Whether `sql` is one statement that rolls the whole transaction back — `ROLLBACK`, `ABORT`, with
 * `WORK` or `AND CHAIN` — however its strings are read: not a rollback to a savepoint.
 */
export function rollsBack(sql: string): boolean {
  return [true, false].every((conforming) => {
    const statements = readOf(sql, conforming);
    const [only] = statements ?? [];
    return (
      statements?.length === 1 &&
      only !== undefined &&
      (only[0] === 'rollback' || only[0] === 'abort') &&
      endsIn(only)
    );
  });
}

/**
 * Whether `answer` is a `pg` result of a command PostgreSQL ran as a `ROLLBACK`: the answer to the
 * `COMMIT` of an aborted transaction, which it rolls back and raises no error of.
 */
export function answersRollback(answer: unknown): boolean {
  return (
    typeof answer === 'object' && answer !== null && Reflect.get(answer, 'command') === 'ROLLBACK'
  );
}

/** Whether `sql` is one statement, however the session reads its strings. */
function soleStatement(sql: string): boolean {
  return [true, false].every((conforming) => readOf(sql, conforming)?.length === 1);
}

/** Whether `sql` is one statement that rolls a transaction back, however its strings are read. */
function undoes(sql: string): boolean {
  return UNDOES.test(sql) && soleStatement(sql);
}

/** Whether `sql` runs code of its own, a procedure's or a block's, which may commit before it fails. */
function runsCode(sql: string): boolean {
  return [true, false].some((conforming) => RUNS_CODE.has(readOf(sql, conforming)?.[0]?.[0] ?? ''));
}

/** Whether `error` is PostgreSQL's refusal of a statement, which wrote nothing. */
export function refusedByPostgres(error: unknown): boolean {
  const code = codeOf(error);
  return (
    typeof code === 'string' &&
    SQLSTATE.test(code) &&
    // Whether the statement completed is unknown.
    code !== '40003' &&
    REFUSED_CLASSES.some((kind) => code.startsWith(kind))
  );
}

/**
 * The writes of one transaction of a server operation's: each begun as its statement goes, all
 * ended as the transaction ends.
 */
export class TransactionWrites {
  readonly #ends: ((ended: ExternalWriteEnd) => void)[] = [];
  /** Whether the transaction ended, or may have, in a form its client did not read. */
  #unseen = false;

  /** What `settled` settles to, as it ends the transaction's writes (`through`). */
  async #awaited(
    settled: Promise<unknown>,
    rolledBack: (error: unknown) => boolean,
    undoneBy?: (answer: unknown) => boolean,
  ): Promise<unknown> {
    try {
      const value: unknown = await settled;
      if (undoneBy?.(value) === true) this.undone();
      else this.ended('landed');
      return value;
    } catch (error) {
      // What went before an end the client did not read may have landed, whatever this error says.
      const unwritten = rolledBack(error) || refusedByPostgres(error);
      this.ended(unwritten && !this.#unseen ? 'none' : 'unknown');
      throw error;
    }
  }

  /** Notes `sql`, a statement of the transaction's, before it goes: of one that may write, or `calls` one that does. */
  sent(sql: string, calls = false): void {
    if (!calls && readsOnly(sql)) return;
    const ended = beganWrite(sql);
    if (ended !== undefined) this.#ends.push(ended);
  }

  /** Notes, before the transaction commits, that it does: a write of its own, of one that wrote. */
  committing(): void {
    if (this.#ends.length > 0) this.sent('COMMIT');
  }

  /** Ends each write of the transaction, as it ended. */
  ended(how: ExternalWriteEnd): void {
    for (const end of this.#ends.splice(0)) end(how);
  }

  /** Notes that the transaction ended, or may have, in a form its client did not read (`COMMIT;`, `END`). */
  endedUnseen(): void {
    this.#unseen = true;
  }

  /**
   * Ends each write of the transaction as undone — rolled back, or closed in as its connection was
   * given back — unless it ended unseen before: what it wrote may have landed, which no later
   * rollback of the connection's undoes.
   */
  undone(): void {
    this.ended(this.#unseen ? 'unknown' : 'none');
  }

  /**
   * `settled`, which ends the transaction — its `COMMIT`, or a call that runs it whole — as it
   * ends its writes: landed as it answers, none where `rolledBack` says its error rolled it back or
   * PostgreSQL refused it, of an outcome unknown otherwise, and where it ended unseen before. Where
   * `undoneBy` says the answer is one of a rollback (a `COMMIT` of an aborted transaction), it is
   * undone as a rollback undoes it.
   */
  through(
    settled: unknown,
    rolledBack: (error: unknown) => boolean,
    undoneBy?: (answer: unknown) => boolean,
  ): unknown {
    if (!(settled instanceof Promise)) {
      this.ended('unknown');
      return settled;
    }
    return this.#awaited(settled, rolledBack, undoneBy);
  }
}

/**
 * What a call of `name` with `args` answers of the refusal of its statement, as it would fail: the
 * protocol's call that answers at once throws, a `pg` query calls the callback it was given, any
 * other rejects.
 */
function refusalAs(name: string, args: readonly unknown[]): (error: unknown) => unknown {
  return (error: unknown): unknown => {
    if (name === 'execProtocolRawSync') throw error;
    const callback = name === 'query' ? callbackOf(args[0], args.slice(1)) : undefined;
    if (typeof callback !== 'function') return rejection(error);
    queueMicrotask(() => {
      Reflect.apply(callback, undefined, [error]);
    });
    return undefined;
  };
}

/** Whether a call of `name` with `args` answers at once or through a callback, which cannot wait. */
function answersAtOnce(name: string, args: readonly unknown[]): boolean {
  const [first, ...rest] = args;
  const submits =
    typeof first === 'object' &&
    first !== null &&
    typeof Reflect.get(first, 'submit') === 'function';
  return (
    name.startsWith('execProtocol') || submits || typeof callbackOf(first, rest) === 'function'
  );
}

/**
 * What keeps the statements a server operation sends on one connection, outside a transaction, in
 * the order it sent them where one waits: for the set of volatile functions to be asked, or for the
 * statement before it. The one that waits is held back, and each that follows is sent after it.
 */
class Ordered {
  /** The turn of the last statement held back, by operation: its statement is sent once it ends. */
  readonly #turns = new WeakMap<WeakKey, Promise<undefined>>();

  /** Whether a statement of `operation` is held back, which the next one is sent after. */
  held(operation: WeakKey): boolean {
    return this.#turns.has(operation);
  }

  /** `send`, once the statement held back before it is sent and `known` says how it is sent. */
  async next(
    operation: WeakKey,
    known: boolean | Promise<boolean>,
    send: (calls: boolean) => unknown,
  ): Promise<unknown> {
    const before = this.#turns.get(operation);
    const { promise: turn, resolve } = Promise.withResolvers<undefined>();
    this.#turns.set(operation, turn);
    let sent: unknown;
    try {
      if (before !== undefined) await before;
      sent = send(await known);
    } finally {
      // Its turn ends as the statement is sent, not as it is answered: the next goes behind it.
      resolve(undefined);
      if (this.#turns.get(operation) === turn) this.#turns.delete(operation);
    }
    return sent;
  }
}

/**
 * What sends a call of `name` with `args` of a connection's — `run` — as the server operation under
 * way sends it: what it runs that may write told to it first — of a transaction under way, to
 * `writes`, which ends it as the transaction ends — and a read that `volatile` says may call a
 * function that writes, as one that writes. A statement outside a transaction that calls a
 * function waits for the set of them to be asked, and the operation's statements after it are sent
 * after it; one in a transaction, or that cannot wait, is told as a write if it calls any until it
 * is. A method that runs no statement runs as it is.
 */
export function sendingTo(
  volatile: Volatile | undefined,
): (
  name: PropertyKey,
  args: readonly unknown[],
  run: () => unknown,
  writes?: TransactionWrites,
) => unknown {
  const ordered = new Ordered();
  return (name, args, run, writes) => {
    if (typeof name !== 'string' || SENDS.every((form) => !form.test(name))) return run();
    const text = name === 'sql' ? undefined : textOf(args[0]);
    const sql = typeof text === 'string' ? text : undefined;
    // A transaction's own statement — its options, a savepoint, its rollback — writes nothing.
    const own = sql !== undefined && (OWN.some((form) => form.test(sql)) || undoes(sql));
    if (own) return run();
    const shown = sql ?? `(${name})`;
    const answer = refusalAs(name, args);
    const send = (calls: boolean): unknown => {
      if (!calls && sql !== undefined && readsOnly(sql)) return run();
      if (writes !== undefined) {
        try {
          writes.sent(shown, calls);
        } catch (error) {
          return answer(error);
        }
        return run();
      }
      // A procedure or a `DO` block can `COMMIT` before it raises.
      const whole = sql !== undefined && soleStatement(sql) && !runsCode(sql);
      return sentAsWrite(shown, run, (error) => whole && refusedByPostgres(error), {
        refusal: answer,
      });
    };
    const operation = operationUnderway();
    if (operation === undefined) return send(false);
    // A statement of a transaction goes as it is called, whatever the set is yet: one that waited
    // would be sent after what the code sends next, a rollback, and run outside the transaction;
    // and the set may be asked of a connection that cannot answer until the transaction ends.
    const inOrder = writes === undefined && !answersAtOnce(name, args);
    const calls =
      sql !== undefined && volatile !== undefined && readsOnly(sql)
        ? volatile.calls(sql, inOrder)
        : false;
    // Sent in the order it was called in: behind a statement of the operation held back, and held
    // back itself where it waits for the set.
    if (typeof calls === 'boolean' && !(inOrder && ordered.held(operation))) return send(calls);
    return ordered.next(operation, calls, send);
  };
}

/** `sendingTo` of no function the application's own: a text read by its words alone. */
export const sentToPostgres = sendingTo(undefined);
