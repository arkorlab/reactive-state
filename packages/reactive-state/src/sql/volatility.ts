import { type Plans, called, type Connection } from './client-plans.ts';
import { identifierOf, sqlTokens } from './lex.ts';

/**
 * Which statements of a server operation may call a function of the application's own that writes.
 * A function that writes, including through another function, must be declared `VOLATILE` by the
 * application. An aggregate may also call a volatile support function to accumulate or finalize
 * its result. The names of the application’s volatile functions and those aggregates are asked of the
 * catalog, once for a schema's generation (`Plans#generation`), and a statement that names one,
 * with a schema before it or none, may write: an operation that sent it, and a fault after, would
 * else be sent again and run the function twice (`client-writes.ts`). What is not the application's
 * own is left out: the functions PostgreSQL has, which write no row of a table (`nextval`,
 * `gen_random_uuid`, `pg_notify`), and those of an extension. A procedure is `CALL`ed, which is
 * read as a statement that may write.
 *
 * A text can call a name before `(` or use a composite function as a field after `.`. A dotted
 * identifier can equally be a column or part of a qualified name. Either can match the catalog.
 * PostgreSQL reserves some words before a parenthesis for syntax (`IN (`, `VALUES (`, `EXISTS (`,
 * `COALESCE (`). After `AS` or `::` a name denotes an alias or a type. These are never calls.
 * A quoted name, or one after a `.`, is a name whatever it
 * spells, as is one after a `)`: a call may follow `DISTINCT ON (…)` or `OPERATOR(…)`;
 * one longer than PostgreSQL keeps (63 bytes) may be any.
 * What a function's name is not (an operator, a cast, a view, a rule, a trigger) is not seen, and a function of the same
 * name as a volatile one, in another schema or of other arguments, is taken for it, which is the
 * safe side. A function made after the set was asked is seen where the generation moves.
 *
 * No statement waits for the set. Until it is known for the schema's generation — at the first
 * statement, and as the generation moves — a statement that names a function is taken for one that
 * may write, and the set is asked beside it for the statements after: a statement is sent as it is
 * called, in the order it was called in. The set is asked of the client's own connection, never of
 * a transaction's or a checked-out connection's, whose catalog may hold what the transaction made
 * or dropped and is not the database's; the statements of those take every function they name for
 * one that may write (`CALLS_ANY`), as a transaction can make a function of its own.
 */

/** Application routines and aggregates whose declared support functions may write. */
const VOLATILE_FUNCTIONS = `
  SELECT DISTINCT p.proname AS name
  FROM pg_catalog.pg_proc AS p
  WHERE p.pronamespace NOT IN ('pg_catalog'::pg_catalog.regnamespace, 'information_schema'::pg_catalog.regnamespace)
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_depend AS d
      WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid = p.oid AND d.deptype = 'e'
    )
    AND ((p.prokind = 'f' AND p.provolatile = 'v') OR (p.prokind = 'a' AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_aggregate AS a
      JOIN pg_catalog.pg_proc AS support ON support.oid IN (
        a.aggtransfn, a.aggfinalfn, a.aggcombinefn, a.aggserialfn, a.aggdeserialfn,
        a.aggmtransfn, a.aggminvtransfn, a.aggmfinalfn
      )
      WHERE a.aggfnoid = p.oid AND support.provolatile = 'v'
    )))`;

/** What stands for a name no reading gives, of a function named by Unicode escapes. */
const UNKNOWN = '\0';
/**
 * The most bytes of UTF-8 a name has in PostgreSQL (`NAMEDATALEN` less one): it cuts a longer one,
 * quoted or not, so the catalog holds a function by the cut name, and the text's is another.
 */
const NAME_BYTES = 63;
/** The bytes of a name. */
const ENCODER = new TextEncoder();

/** The most bytes of UTF-8 a unit of a name takes. */
const UNIT_BYTES = 3;

/** Whether `name` is longer than PostgreSQL keeps one: below a third of it in units, it is not. */
function overlong(name: string): boolean {
  return name.length > NAME_BYTES / UNIT_BYTES && ENCODER.encode(name).length > NAME_BYTES;
}

/**
 * The words that stand before a parenthesis without a call, which no function is named by unquoted:
 * the reserved keywords of PostgreSQL, and those it will not take for a function or a type (`IN (`,
 * `VALUES (`, `EXISTS (`, `ANY (`, `ARRAY (`, `ROW (`, `ON (`, `USING (`, `AS (`, `COALESCE (`,
 * `VARCHAR (`). The keywords that may name a function (`LEFT`, `JOIN`, `LIKE`) are not here, nor
 * are those a version of PostgreSQL has not always had as one (`JSON_OBJECT`). A quoted name, or
 * one after a `.`, is a name whatever it spells.
 */
export const NO_CALL: ReadonlySet<string> = new Set(
  `all analyse analyze and any array as asc asymmetric both case cast check collate column
  constraint create current_catalog current_date current_role current_time current_timestamp
  current_user default deferrable desc distinct do else end except false fetch for foreign from
  grant group having in initially intersect into lateral leading limit localtime localtimestamp
  not null offset on only or order placing primary references returning select session_user some
  symmetric system_user table then to trailing true union unique user using variadic when where
  window with between bigint bit boolean char character coalesce dec decimal exists extract float
  greatest grouping inout int integer interval least national nchar none normalize nullif numeric
  out overlay position precision real row setof smallint substring time timestamp treat trim
  values varchar xmlattributes xmlconcat xmlelement xmlexists xmlforest xmlnamespaces xmlparse
  xmlpi xmlroot xmlserialize xmltable`.split(/\s+/u),
);
/** The words after which `BY` opens a clause, not a call. */
const BY_FOLLOWS: ReadonlySet<string> = new Set(['group', 'order', 'partition']);

/**
 * Whether the word at `at` of `tokens`, which a `(` follows, only stands where a call might: a word
 * the grammar reads another way there, so that no function is called by it. After `AS` it is an
 * alias, a table's name or a type (`AS t (a)`, `AS numeric (10)`), after `::` a type, after
 * `GROUP`, `ORDER` or `PARTITION` the `BY` of a clause. A word after a `)` is no such: a call may
 * follow `DISTINCT ON (…)` or `OPERATOR(…)` there, so it is a name. The caller has already
 * recognized every word after a `.` as a name.
 */
function standsForSyntax(tokens: readonly string[], at: number): boolean {
  const before = tokens[at - 1];
  const token = tokens[at];
  if (token !== undefined && NO_CALL.has(token)) return true;
  if (before === 'as') return true;
  if (before === ':' && tokens[at - 2] === ':') return true;
  return token === 'by' && before !== undefined && BY_FOLLOWS.has(before);
}

/** What a statement says of the volatile functions it calls. */
export interface Volatile {
  /**
   * Whether `sql` may call a function of the application's own that writes: at once, of the set
   * known for the schema's generation by what it names; of one not known yet, as of a statement
   * that names any function, the set being asked for the statements after it.
   */
  readonly calls: (sql: string) => boolean;
}

/**
 * What the statements of a transaction, or of a connection checked out, say: each function they
 * name may write, whatever the catalog says. A transaction can make a function of its own, or drop
 * one, which no set of the database's holds.
 */
export const CALLS_ANY: Volatile = { calls: (sql) => namesCalled(sql).size > 0 };

/** What follows a name of Unicode escapes that has an `UESCAPE` clause, up to the `(` of its call. */
const UESCAPE_TAIL = ['uescape', "'", '('] as const;

/**
 * Whether a `(` follows the word at `at` of `tokens`: at once, or after the `UESCAPE '…'` that a
 * name of Unicode escapes (`U&"b!0075mp" UESCAPE '!'`, read as one word) may have.
 */
function parenAfter(tokens: readonly string[], at: number): boolean {
  if (tokens[at + 1] === '(') return true;
  return tokens[at] === '`' && UESCAPE_TAIL.every((word, index) => tokens[at + 1 + index] === word);
}

/** The name at `at` that can be a call or a composite field in PostgreSQL. */
function calledAt(tokens: readonly string[], at: number): string | undefined {
  const token = tokens[at];
  if (tokens[at - 1] !== '.' && (!parenAfter(tokens, at) || standsForSyntax(tokens, at))) {
    return undefined;
  }
  const name = token === '`' ? UNKNOWN : identifierOf(token);
  // A name PostgreSQL cuts is known by the cut one: it may be any of the catalog's.
  return name !== undefined && overlong(name) ? UNKNOWN : name;
}

/** The names `sql` may call, using function or field notation, by both readings of its strings. */
export function namesCalled(sql: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (const conforming of [true, false]) {
    const tokens = sqlTokens(sql, conforming);
    if (tokens === undefined) continue;
    for (let at = 0; at < tokens.length; at += 1) {
      const name = calledAt(tokens, at);
      if (name !== undefined) names.add(name);
    }
  }
  return names;
}

/** What a lookup that nothing awaits does of its failure: nothing, as it holds none. */
function ignored(): void {
  // `Names#find` ends in what it found, and never rejects.
}

/** The names `answered`, the rows of the catalog's answer, holds: none where it is no such answer. */
function namesOf(answered: unknown): ReadonlySet<string> | undefined {
  const rows: unknown =
    typeof answered === 'object' && answered !== null ? Reflect.get(answered, 'rows') : undefined;
  if (!Array.isArray(rows)) return undefined;
  const names = new Set<string>();
  for (const row of rows as unknown[]) {
    const name: unknown =
      typeof row === 'object' && row !== null ? Reflect.get(row, 'name') : undefined;
    if (typeof name !== 'string') return undefined;
    names.add(name);
  }
  return names;
}

/** The application's volatile functions' names, as asked for a generation of the schema. */
class Names {
  #names: ReadonlySet<string> | undefined;
  #generation = -1;
  #asking = false;

  /** Asks the catalog: the set of names, or none where it could not be asked. It never rejects. */
  async #find(ask: () => Promise<unknown>, generation: number): Promise<void> {
    try {
      this.#names = namesOf(await ask());
      this.#generation = generation;
    } catch {
      // Not asked: every call may write until it is.
      this.#names = undefined;
    } finally {
      this.#asking = false;
    }
  }

  /** Asks the catalog, once at a time; what it finds is held for the statements after this one. */
  #ask(ask: () => Promise<unknown>, generation: number): void {
    if (this.#asking) return;
    this.#asking = true;
    // PGlite serializes work on its connection. Give the triggering statement its turn first.
    queueMicrotask(() => {
      void this.#find(ask, generation).catch(ignored);
    });
  }

  /** Whether `named` may hold a name of a volatile function, of the set known for `generation`. */
  calls(sql: string, ask: () => Promise<unknown>, generation: number): boolean {
    const named = namesCalled(sql);
    const names = this.#names;
    if (names !== undefined && this.#generation === generation) {
      if (names.size === 0) return false;
      if (named.has(UNKNOWN)) return true;
      for (const each of named) {
        if (names.has(each)) return true;
      }
      return false;
    }
    if (named.size === 0) return false;
    this.#ask(ask, generation);
    return true;
  }
}

const NAMES = new WeakMap<Plans, Names>();

/**
 * What the statements of `connection`, a client of `plans` that is no transaction's nor a checked-out
 * connection's, say of the volatile functions they call: the set is asked of the connection (a
 * statement of its own, which no operation is told of) once for each generation of the schema.
 */
export function volatileOf(plans: Plans, connection: Connection): Volatile {
  let names = NAMES.get(plans);
  if (names === undefined) {
    names = new Names();
    NAMES.set(plans, names);
  }
  const shared = names;
  const ask = (): Promise<unknown> =>
    Promise.resolve(called(connection, 'query', [VOLATILE_FUNCTIONS]));
  return { calls: (sql) => shared.calls(sql, ask, plans.generation()) };
}
