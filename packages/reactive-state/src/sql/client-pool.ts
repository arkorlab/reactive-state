import { clientsOwn, inThisContext, tableReads, usedConnection } from '../server/context.ts';
import {
  callbackOf,
  facadeOf,
  guardedObjects,
  overAtAnswer,
  refusalOf,
  retainedReceiver,
  underwayQuery,
} from './client-objects.ts';
import {
  answerOf,
  called,
  calledForRender,
  codeOf,
  type Connection,
  OWN,
  type Planner,
  Plans,
  REFUSED,
  refusedCall,
} from './client-plans.ts';
import {
  answersRollback,
  endsTransaction,
  refusedByPostgres,
  transactionEnd,
  sendingTo,
  sentToPostgres,
  textOf,
  TransactionWrites,
} from './client-writes.ts';
import type { Followed } from './keys.ts';
import { boundOf } from './serialized.ts';
import { CALLS_ANY, volatileOf } from './volatility.ts';

/**
 * A `pg.Pool`, as the application's Drizzle queries through it, whose queries in a render note what
 * they read, as a PGlite's do (`client.ts`). A pool and not a `pg.Client`: Drizzle opens a transaction
 * on the connection it is given, and a client is one session, in which a concurrent render would
 * read what that transaction has not committed. A pool gives each transaction a connection of its
 * own.
 *
 * `pg` differs in what a text can do. It sends a text of no values by the simple protocol, which
 * runs a text of several statements, so a plan is checked by the extended protocol, whatever the
 * text's values. It takes a statement as an object, read here once, and answers a callback and a
 * submittable beside it, which a render may not use: neither says when what it read arrived. And
 * a setting changed on a pool reaches one connection of many, which the plans of every other
 * connection were not asked under, so a text that changes one is refused there. A checked-out
 * connection may change its own, as a transaction does; of what it changes beyond that — a `SET`
 * not `LOCAL`, a `set_config` of a session's, a text no string syntax can read — it is closed as it
 * is given back, and no render plans a statement through it. Nor does one through it while its open
 * transaction holds a setting of its own (`SET LOCAL`, `set_config(…, true)`): the plans of the
 * pool were not asked under it, and one asked under it would be read by every other connection. It
 * is read again once the transaction ends, which a statement lets go of where the server ran its
 * end: a text that fails before it leaves the transaction as it was. A pool refuses, too, a text
 * that leaves a transaction open (`BEGIN`), which it would give the next to take the connection.
 *
 * A render may settle while a transaction it opened runs on. What opens and ends one reads nothing
 * and runs regardless, so Drizzle's `rollback` still ends it, and a connection given back in one is
 * closed: the next to take it would write into a transaction no one will commit.
 *
 * A server operation's statements that may write are told to it as they go (`client-writes.ts`):
 * outside a transaction each ends as it is answered; in one a checked-out connection opens, all
 * end as it does — as its `COMMIT` answers, or as `ROLLBACK`, or a connection given back in it,
 * leaves them unwritten.
 */

/** What opens a checked-out connection's transaction in the forms Drizzle writes. */
const BEGIN = /^\s*begin(?:\s+[a-z]+)*\s*(?:;\s*)?$/iu;
/**
 * The classes of SQLSTATE a check answers only of a text PostgreSQL took as one statement: of what
 * it reads of the statement, and what a plan of nulls may be refused. Any other — a connection lost,
 * none to be had, a server shutting down, a statement canceled — says nothing of the text, which
 * `plan` would send by the simple protocol, on a connection that may answer.
 */
const PARSED = ['22', '42', 'P0'] as const;

/** What a `pg` connection says of itself between transactions. */
const IDLE = 'I';

/** A statement as `pg` was given it: its text, its values, and what runs them as they were read. */
interface Statement {
  readonly text: string;
  readonly values: unknown;
  /** Whether it types its values itself: `pg` sends an array of `types` as their oids. */
  readonly rebound: boolean;
  readonly run: readonly unknown[];
}

/** A `pg` connection a render may hold: a pool, or a connection it checked out. */
type PoolConnection = Connection;

/**
 * The statement `query` was called with, read once, as `pg` reads it: the values beside a text or an
 * object before an object's own. Nothing of a callback, of a submittable, or of no text: a render
 * awaits what it read. What runs is the copy, of values, whatever a getter would answer next.
 */
function statementOf(first: unknown, rest: readonly unknown[]): Statement | undefined {
  if (rest.some((each) => typeof each === 'function')) return undefined;
  const object = typeof first === 'object' && first !== null;
  const config: Readonly<Record<string, unknown>> = object ? { ...first } : { text: first };
  const { callback, submit, text, types } = config;
  // Of the object as well: a `Query` holds `submit` of its class, which no copy reads.
  const held: readonly unknown[] = object
    ? [Reflect.get(first, 'callback'), Reflect.get(first, 'submit')]
    : [];
  if ([callback, submit, ...held].some((each) => typeof each === 'function')) return undefined;
  if (typeof text !== 'string') return undefined;
  const given: unknown = rest[0] ?? config['values'];
  const values: unknown = Array.isArray(given) ? [...(given as unknown[])] : given;
  const rebound =
    typeof types === 'object' && typeof Reflect.get(types ?? {}, 'length') === 'number';
  return { rebound, run: [{ ...config, text, values }], text, values };
}

type TransactionEnd = ReturnType<typeof transactionEnd>;

/** The checkout's transaction control, including the commands that keep its current write group. */
function controlOf(
  statement: Statement | undefined,
  checkedOut: boolean,
): { readonly statement: Statement; readonly end: TransactionEnd } | undefined {
  if (checkedOut && statement !== undefined) {
    const end = transactionEnd(statement.text);
    if (
      end !== undefined ||
      BEGIN.test(statement.text) ||
      OWN.some((form) => form.test(statement.text))
    ) {
      return { end, statement };
    }
  }
  return undefined;
}

/** Why a pool runs no text that changes one connection of many, or leaves a transaction open on one. */
const POOL_REFUSALS = {
  session:
    'A pool runs a statement on one connection of many, which this would change alone: give every connection its settings as it connects, or set them in a transaction of a checked-out connection',
  transaction:
    'A pool runs a statement on one connection of many, and gives it to the next to take it, which would write into the transaction this leaves open: open it on a checked-out connection, or end it in the same text',
} as const;

/**
 * That a pool does not run `sql`, for the reason `why` says, answered as `pg` answers a fault of a
 * call of the form of `first` and `rest`.
 */
function poolRefused(
  first: unknown,
  rest: readonly unknown[],
  sql: string,
  why: keyof typeof POOL_REFUSALS,
): unknown {
  const refusal = new Error(`${POOL_REFUSALS[why]}: ${sql}`);
  const callback = callbackOf(first, rest);
  if (typeof callback !== 'function') return Promise.reject(refusal);
  queueMicrotask(() => {
    Reflect.apply(callback, undefined, [refusal]);
  });
  return undefined;
}

/** What `connection`, one a pool checked out, says of its transaction: nothing, of a `pg` that says not. */
function statusOf(connection: PoolConnection): unknown {
  const status: unknown = Reflect.get(connection, 'getTransactionStatus');
  return typeof status === 'function' ? Reflect.apply(status, connection, []) : undefined;
}

/** Whether `connection`, one a pool checked out, is in a transaction: of a `pg` that says not, it may be. */
function inTransaction(connection: PoolConnection): boolean {
  return statusOf(connection) !== IDLE;
}

/** PostgreSQL can report a deferred constraint or transaction rollback before ReadyForQuery. */
function refusedCommit(error: unknown, idle: boolean): boolean {
  if (!refusedByPostgres(error)) return false;
  const code = codeOf(error);
  return idle || (typeof code === 'string' && (code.startsWith('23') || code.startsWith('40')));
}

/** Whether `connection` is in a transaction by its state: open (`T`) or failed (`E`). */
function transacting(connection: PoolConnection): boolean {
  const status = statusOf(connection);
  return status === 'T' || status === 'E';
}

/**
 * What a checked-out connection does of an `error` event: the statement it ended answers it, and of
 * no listener `pg` would throw it at the process, the authority's. The pool listens of an idle one.
 */
function heard(): void {
  // Nothing more to tell.
}

/** Why a render queries through no connection whose settings were changed: its plans were not asked under them. */
function settingsError(): Error {
  return new Error(
    'A render queries through no checked-out connection whose settings were changed — beyond a transaction, or for the transaction still open — which the plans of the pool were not asked under: give every connection its settings as it connects, or query once the transaction has ended.',
  );
}

/** `settingsError`, as a promise a render's query is answered with. */
function settingsRefused(): Promise<never> {
  return Promise.reject(settingsError());
}

/** `connection`, a pool or one it checked out, its queries in a render noted by `plans`. */
function tracked<C extends PoolConnection>(connection: C, plans: Plans, checkedOut: boolean): C {
  let client = connection;
  // A connection the operation checked out is looked at while it holds it: until its release. One
  // kept from before the operation is its own as the operation sends a statement through it.
  let unregister: (() => void) | undefined;
  const used = (): void => {
    unregister = usedConnection(connection, () => transacting(connection)) ?? unregister;
  };
  if (checkedOut) used();
  /** What an operation's statements wrote in the transaction this connection opened, if one is open. */
  let writes: TransactionWrites | undefined;
  /** Whether this checkout's settings changed beyond a transaction or its last server state is unknown. */
  let changed = false;
  /**
   * Whether it holds a setting for its transaction, which a statement set and none has ended. A
   * statement lets it go where PostgreSQL ran its end (`marking`), not as it is sent: the rest of a
   * text stops at an error, and the transaction goes on holding what it held.
   */
  let scoped = false;
  /** The last statement sent that may set a transaction-local setting. */
  let setters = 0;
  /** How many of them are not answered yet, which the state of the connection cannot tell of. */
  let pending = 0;
  /**
   * Lets go of the setting of a transaction that the connection, idle, cannot hold: where no
   * statement is queued — the state `pg` keeps is of the last one answered, and one that is queued
   * may open the transaction or set what the marker is for.
   */
  const idled = (): void => {
    if (scoped && pending === 0 && !inTransaction(connection)) scoped = false;
  };
  /** Whether a setting of this connection's differs from those the plans of the pool were asked under. */
  const unplanned = (): boolean => {
    // The transaction's own settings end with it.
    idled();
    return changed || scoped;
  };
  const planner: Planner = {
    owner: connection,
    check: async (explain, values) => {
      // A statement of the connection's own may have set one since the render was admitted.
      if (unplanned()) throw settingsError();
      const nulls = Array.isArray(values) ? values.map(() => null) : [];
      try {
        await calledForRender(connection, 'query', [
          { queryMode: 'extended', text: explain, values: nulls },
        ]);
      } catch (error) {
        const code = String(codeOf(error));
        const parsed = PARSED.some((kind) => code.startsWith(kind));
        // A refusal aborts a transaction, of which the render's statement would say no more.
        if (!parsed || REFUSED.has(code) || (checkedOut && inTransaction(connection))) throw error;
      }
    },
    // By the simple protocol, of no values, which answers each statement of the text: a generic
    // plan takes none, and `check` has held the application's text to one statement.
    plan: async (explain, catalog) => {
      if (unplanned()) throw settingsError();
      const text = catalog === undefined ? explain : `${catalog}; ${explain}`;
      const answered: unknown = await calledForRender(connection, 'query', [text]);
      return answerOf(Array.isArray(answered) ? answered : [answered], catalog);
    },
  };
  /**
   * Sends `text`, a statement outside a render, as `send` does, noting what a checked-out
   * connection's does of its settings. A connection idle holds no setting of a transaction — a
   * `SET LOCAL` outside one set none — and the text that ends one lets go of it where it ran to its
   * end (`scopedAfter`) and no newer statement may set a local setting.
   */
  const marking = (
    text: unknown,
    args: readonly unknown[],
    send: (args: readonly unknown[]) => unknown,
  ): unknown => {
    if (!checkedOut || typeof text !== 'string') return send(args);
    idled();
    if (plans.leavesSession(text)) changed = true;
    const effects = plans.scopedAfter(text, false);
    if (effects.sent) setters += 1;
    // A statement that sets nothing may still release its predecessor's settings on success.
    const { ran, sent } = scoped ? plans.scopedAfter(text, true) : effects;
    scoped = sent;
    const latest = setters;
    pending += 1;
    let settled = false;
    const finished = (error?: unknown): void => {
      if (settled) return;
      settled = true;
      pending -= 1;
      // pg's query_timeout notifies the caller before the server is ready, without an SQLSTATE.
      // Its last reported transaction status cannot establish what this checkout will run next.
      if (
        error instanceof Error &&
        error.message === 'Query read timeout' &&
        codeOf(error) === undefined
      ) {
        changed = true;
      }
      if (latest !== setters || (error !== undefined && error !== null)) return;
      // A successful idle answer also discards SET LOCAL before a queued BEGIN is answered.
      if (!ran || !inTransaction(connection)) scoped = false;
    };
    let answered: unknown;
    try {
      answered = send(overAtAnswer(args, finished) ?? args);
    } catch (error) {
      finished(error);
      throw error;
    }
    if (answered instanceof Promise) {
      const succeeded = (): void => {
        finished();
      };
      // eslint-disable-next-line unicorn/prefer-then-catch -- settle before the caller's first reaction
      void answered.then(succeeded, finished);
    }
    return answered;
  };
  const sending = sendingTo(checkedOut ? CALLS_ANY : volatileOf(plans, connection));
  const outside = (name: PropertyKey, args: readonly unknown[]): unknown =>
    retainedReceiver(called(connection, name, args), connection, client);
  const refusedInRender = (name: PropertyKey) => {
    return (...args: unknown[]): unknown => {
      const noted = tableReads();
      if (noted === undefined) return outside(name, args);
      return refusalOf(
        noted(() => refusedCall(name)),
        name,
        args,
      );
    };
  };
  type Noted = NonNullable<ReturnType<typeof tableReads>>;
  const rendered = async (noted: Noted, statement: Statement | undefined) => {
    if (statement === undefined) {
      await noted(() => {
        return Promise.reject(
          new TypeError(
            'A render queries by the text of its statement and awaits the answer: no callback, and no object that submits itself.',
          ),
        );
      });
      return;
    }
    const { rebound, run, text, values } = statement;
    await noted(() => plans.readsOf(text, values, planner, rebound));
    // A statement of the connection's own may have set one while the plan was asked: the reads
    // noted are those of a plan of the pool's, which this statement would not run under.
    if (unplanned()) await noted(() => settingsRefused());
    return calledForRender(connection, 'query', run);
  };
  /**
   * `statement`, one of the transaction's own, run: what opens one opens what its statements write,
   * and what ends one ends that — a `COMMIT` of what wrote is a write of its own, which an operation
   * that sends no more refuses, and which the code then rolls back. A `COMMIT` of a transaction this
   * did not see open — of a form Drizzle does not write — is told to the operation as a write.
   */
  const transacted = (statement: Statement, end: TransactionEnd): unknown => {
    const run = () => called(connection, 'query', statement.run);
    // No transaction command takes bind values. A rejected bind leaves the current group intact.
    const { values } = statement;
    if (values !== null && values !== undefined && !(Array.isArray(values) && values.length === 0))
      return run();
    if (end === undefined) {
      if (BEGIN.test(statement.text) && writes?.open !== true) {
        writes?.ended('unknown');
        writes = new TransactionWrites();
      }
      return run();
    }
    const held = writes;
    if (held === undefined) {
      return end.rollback ? run() : sentToPostgres('query', statement.run, run);
    }
    if (!end.rollback) {
      try {
        held.committing();
      } catch (error) {
        const refused: Error = error as Error;
        return Promise.reject(refused);
      }
    }
    const result = run();
    // pg dispatches queries in submission order: a queued write belongs to the following group.
    const next = end.chain ? new TransactionWrites() : undefined;
    writes = next;
    return held.through(
      result,
      (error) => {
        next?.endedUnseen();
        const idle = !inTransaction(connection);
        const rolledBack = !end.rollback && refusedCommit(error, idle);
        if (next !== undefined && writes === next && (idle || rolledBack)) {
          // Statements queued behind the failed chain may already have autocommitted.
          next.ended('unknown');
          writes = undefined;
        }
        // A deferred constraint may reject COMMIT and roll back the transaction. A failed
        // boundary in an open transaction (e.g. a prepared-name conflict) confirms no rollback.
        return rolledBack;
      },
      (answer) => end.rollback || answersRollback(answer),
    );
  };
  const queried = (first: unknown, ...rest: unknown[]): unknown => {
    const statement = statementOf(first, rest);
    const control = controlOf(statement, checkedOut);
    if (control !== undefined) {
      return marking(control.statement.text, control.statement.run, () =>
        transacted(control.statement, control.end),
      );
    }
    let noted: ReturnType<typeof tableReads>;
    try {
      noted = tableReads();
    } catch (error) {
      const settled: Error = error as Error;
      return refusalOf(Promise.reject(settled), 'query', [first, ...rest]);
    }
    if (noted !== undefined) {
      if (!unplanned()) return rendered(noted, statement);
      return refusalOf(
        noted(() => settingsRefused()),
        'query',
        [first, ...rest],
      );
    }
    const text = textOf(first);
    if (!checkedOut && typeof text === 'string') {
      if (plans.changesOneSession(text)) return poolRefused(first, rest, text, 'session');
      if (plans.leavesTransactionOpen(text)) return poolRefused(first, rest, text, 'transaction');
    }
    const args = [first, ...rest];
    if (checkedOut && typeof text === 'string' && endsTransaction(text)) writes?.endedUnseen();
    return marking(text, args, (sent) =>
      sending('query', sent, () => outside('query', sent), writes),
    );
  };
  const query = (first: unknown, ...rest: unknown[]): unknown => {
    if (checkedOut) used();
    return underwayQuery([first, ...rest], ([text, ...more]) => queried(text, ...more));
  };
  // A connection the pool makes as it checks one out, or as it is given one back, signs in as the
  // client's own (`clientsOwn`): what `pg` reads of chance for it is noted by no render.
  const checkOut = async (args: readonly unknown[]): Promise<PoolConnection> => {
    const held = await clientsOwn(() => called(connection, 'connect', args));
    return tracked(held as PoolConnection, plans, true);
  };
  const connect = (...args: unknown[]): unknown => {
    const [callback] = args;
    if (typeof callback !== 'function') return checkOut(args);
    const noted = tableReads();
    if (noted !== undefined) {
      return refusalOf(
        noted(() => refusedCall('connect')),
        'connect',
        args,
      );
    }
    // Called by the pool in whichever context serves the checkout: in the caller's, as its own.
    return called(connection, 'connect', [
      inThisContext((error: unknown, held: PoolConnection | undefined, done: unknown): unknown => {
        if (held === undefined) return Reflect.apply(callback, undefined, [error, held, done]);
        const answered = tracked(held, plans, true);
        const release: unknown = Reflect.get(answered, 'release');
        return Reflect.apply(callback, undefined, [error, answered, release]);
      }),
    ]);
  };
  let released = false;
  const release = (...given: unknown[]): unknown => {
    // As `pg` answers a second release of one checkout: the connection may be another's by now.
    if (released) {
      throw new Error('Release called on client which has already been released to the pool.');
    }
    released = true;
    // What it changed of its settings is not for the next to take it: it is closed.
    const args = changed ? [true] : given;
    called(connection, 'removeListener', ['error', heard]);
    // Closed in its transaction, the connection leaves nothing of it; one that ended unseen may have.
    const status = statusOf(connection);
    const closedIn = typeof status === 'string' && status !== IDLE;
    if (closedIn) writes?.undone();
    else writes?.ended('unknown');
    writes = undefined;
    unregister?.();
    const closing = inTransaction(connection) ? [true] : args;
    return clientsOwn(() => called(connection, 'release', closing));
  };
  if (checkedOut) called(connection, 'on', ['error', heard]);
  const guarded = guardedObjects((name) => refusedCall(name));
  client = facadeOf(
    connection,
    checkedOut ? { query, release } : { connect, query },
    refusedInRender,
    (value, key) => guarded(value, String(key)),
  );
  return client;
}

/**
 * `pool`, a `pg.Pool` the application's Drizzle is given, whose renders note what they read of
 * `followed`'s tables; a fault of a connection of one session.
 */
export function trackedPool<C extends Connection>(pool: C, followed: Followed): C {
  const isPool =
    typeof Reflect.get(pool, 'connect') === 'function' &&
    typeof Reflect.get(pool, 'totalCount') === 'number';
  if (!isPool) {
    throw new TypeError(
      '`follow.client` is given a PGlite or a `pg.Pool`: one `pg.Client` is one session, in which a transaction of the application would hold what every render reads. The store may read through a client of its own.',
    );
  }
  return tracked(pool, new Plans(followed, boundOf(pool)), false);
}
