import { beganWrite, type ExternalWriteEnd, sentAsWrite, writesTold } from '../server/context.ts';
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
/** The methods of a connection's that run a statement: a text, a template, the raw protocol. */
const SENDS: readonly RegExp[] = [/^(?:exec|query|sql)$/u, /^execProtocol/u];

/** The text `first` holds, as a string or an object's: what a `query` runs. */
export function textOf(first: unknown): unknown {
  return typeof first === 'object' && first !== null ? Reflect.get(first, 'text') : first;
}

/** What PGlite's template helpers make of a fragment: a part is spliced as it is, a container is nested. */
interface Fragment {
  readonly _templateType?: unknown;
  readonly str?: unknown;
  readonly strings?: unknown;
  readonly values?: unknown;
}

/** The text one value of a template stands for: a part its own, a container its expansion, else `$n`. */
function valueText(value: unknown, parameters: { count: number }): string | undefined {
  const fragment: Fragment | undefined =
    typeof value === 'object' && value !== null ? value : undefined;
  if (fragment?._templateType === 'part') {
    return typeof fragment.str === 'string' ? fragment.str : undefined;
  }
  if (fragment?._templateType === 'container') {
    return expandedText(fragment.strings, fragment.values, parameters);
  }
  parameters.count += 1;
  return `$${String(parameters.count)}`;
}

/**
 * The text of `strings` and the `values` that stand between them, as PGlite makes it: a value that
 * is a part (`raw`, `identifier`) is its own text, one that is a container (a nested `sql`) is its
 * strings and values in turn, and any other is a parameter, `$n` in the order they go. None where a
 * fragment is not one of the shapes the helpers make.
 */
function expandedText(
  strings: unknown,
  values: unknown,
  parameters: { count: number },
): string | undefined {
  if (!Array.isArray(strings) || !Array.isArray(values)) return undefined;
  let text = '';
  for (const [at, part] of (strings as readonly unknown[]).entries()) {
    if (typeof part !== 'string') return undefined;
    text += part;
    if (at < values.length) {
      const stands = valueText((values as readonly unknown[])[at], parameters);
      if (stands === undefined) return undefined;
      text += stands;
    }
  }
  return text;
}

/**
 * The text of a call of `sql` with a template: its strings with `$n` where each value stands, as
 * PGlite sends it, nested fragments (`sql`, `raw`, `identifier` of its template helpers) expanded
 * into it, which a text of any other call reads as it is. None of a call that is no template, or
 * whose fragment is of a shape not known. The values never enter the text.
 */
export function templateText(args: readonly unknown[]): string | undefined {
  const [strings, ...values] = args;
  return expandedText(strings, values, { count: 0 });
}

/**
 * How many parameters a call of `sql` with a template binds, nested fragments counted: none of a
 * call that is no template, or whose fragment is of a shape not known.
 */
export function templateParameters(args: readonly unknown[]): number {
  const [strings, ...values] = args;
  const parameters = { count: 0 };
  return expandedText(strings, values, parameters) === undefined ? 0 : parameters.count;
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
 * What follows `ROLLBACK` or `ABORT` of a whole rollback, in the syntax PostgreSQL reads: `WORK` or
 * `TRANSACTION`, and `AND [NO] CHAIN`. Any other word makes it a statement PostgreSQL refuses.
 */
const ROLLBACK_REST = /^(?:(?:work|transaction)(?: |$))?(?:and (?:no )?chain)?$/u;

/**
 * Whether `sql` is one statement that rolls the whole transaction back — `ROLLBACK`, `ABORT`, with
 * `WORK` or `TRANSACTION` and `AND [NO] CHAIN`, and no other word — however its strings are read: not
 * a rollback to a savepoint, nor a text PostgreSQL refuses.
 */
export function rollsBack(sql: string): boolean {
  return [true, false].every((conforming) => {
    const statements = readOf(sql, conforming);
    const [only] = statements ?? [];
    return (
      statements?.length === 1 &&
      only !== undefined &&
      (only[0] === 'rollback' || only[0] === 'abort') &&
      endsIn(only) &&
      ROLLBACK_REST.test(only.slice(1).join(' '))
    );
  });
}

/** The word a rollback holds wherever it stands: a comment may come before it, which `rollsBack` reads past. */
const ROLLBACK_WORD = /\b(?:abort|rollback)\b/iu;

/**
 * Whether `sql` is one statement that rolls the whole transaction back and opens none: `ROLLBACK` or
 * `ABORT`, with `WORK` or `TRANSACTION` and a `;`, not with `AND CHAIN`, which opens the next as it
 * ends this one. What follows it is no transaction's: it autocommits, whatever the code does after.
 */
export function rollsBackAlone(sql: string): boolean {
  return (
    ROLLBACK_WORD.test(sql) &&
    rollsBack(sql) &&
    [true, false].every(
      (conforming) => !/(?:^| )and chain$/u.test(readOf(sql, conforming)?.[0]?.join(' ') ?? ''),
    )
  );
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
  return (
    ROLLBACK_WORD.test(sql) &&
    [true, false].every((conforming) => {
      const statements = readOf(sql, conforming);
      const [only] = statements ?? [];
      return statements?.length === 1 && (only?.[0] === 'rollback' || only?.[0] === 'abort');
    })
  );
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

  /** Whether the transaction may be open still: none of its ends went unseen. */
  get open(): boolean {
    return !this.#unseen;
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

/**
 * What sends a call of `name` with `args` of a connection's — `run` — as the server operation under
 * way sends it: what it runs that may write told to it first — of a transaction under way, to
 * `writes`, which ends it as the transaction ends — and a read that `volatile` says may call a
 * function that writes, as one that writes. Nothing waits for what `volatile` says: a statement is
 * sent as it is called, in the order it was called in. A method that runs no statement runs as it is.
 */
export function sendingTo(
  volatile: Volatile | undefined,
): (
  name: PropertyKey,
  args: readonly unknown[],
  run: () => unknown,
  writes?: TransactionWrites,
) => unknown {
  return (name, args, run, writes) => {
    if (typeof name !== 'string' || SENDS.every((form) => !form.test(name))) return run();
    const text = name === 'sql' ? templateText(args) : textOf(args[0]);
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
    if (sql === undefined || volatile === undefined || !readsOnly(sql) || !writesTold()) {
      return send(false);
    }
    return send(volatile.calls(sql));
  };
}

/** `sendingTo` of no function the application's own: a text read by its words alone. */
export const sentToPostgres = sendingTo(undefined);
