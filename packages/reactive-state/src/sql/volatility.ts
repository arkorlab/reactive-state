import { type Plans, called, type Connection } from './client-plans.ts';
import { identifierOf, sqlTokens } from './lex.ts';

/**
 * Which statements of a server operation may call a function of the application's own that writes.
 * A function writes only where it is `VOLATILE` (PostgreSQL refuses a write of `STABLE` and
 * `IMMUTABLE` ones), so the names of the application's own volatile functions are asked of the
 * catalog, once for a schema's generation (`Plans#generation`), and a statement that names one,
 * with a schema before it or none, may write: an operation that sent it, and a fault after, would
 * else be sent again and run the function twice (`client-writes.ts`). What is not the application's
 * own is left out: the functions PostgreSQL has, which write no row of a table (`nextval`,
 * `gen_random_uuid`, `pg_notify`), and those of an extension. A procedure is `CALL`ed, which is
 * read as a statement that may write.
 *
 * What a text names is read from its tokens: a word, quoted or not, that a `(` follows. A name that
 * only stands where a function might — `IN (`, `VALUES (` — asks nothing; what a function's name
 * is not (an operator, a cast, a view, a rule, a trigger) is not seen, and a function of the same
 * name as a volatile one, in another schema or of other arguments, is taken for it, which is the
 * safe side. A function made after the set was asked is seen where the generation moves.
 */

/** The application's own volatile functions' names: of no schema of PostgreSQL's, nor an extension's. */
const VOLATILE_FUNCTIONS = `SELECT DISTINCT p.proname AS name FROM pg_catalog.pg_proc AS p WHERE p.provolatile = 'v' AND p.prokind = 'f' AND p.pronamespace NOT IN ('pg_catalog'::pg_catalog.regnamespace, 'information_schema'::pg_catalog.regnamespace) AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend AS d WHERE d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid = p.oid AND d.deptype = 'e')`;

/** What stands for a name no reading gives, of a function named by Unicode escapes. */
const UNKNOWN = '\0';

/** What a statement says of the volatile functions it calls: of a connection, as it asks. */
export interface Volatile {
  /**
   * Whether `sql` may call a function of the application's own that writes. Of the set not asked
   * yet, a statement that `wait`s is answered once it is — a promise — and one that cannot (a
   * callback, a submittable, one of a transaction) is answered as a statement that calls any
   * function does.
   */
  readonly calls: (sql: string, wait: boolean) => boolean | Promise<boolean>;
}

/** The names `sql` calls: each word, quoted or not, that a `(` follows, by both readings of its strings. */
export function namesCalled(sql: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (const conforming of [true, false]) {
    const tokens = sqlTokens(sql, conforming);
    if (tokens === undefined) continue;
    for (const [at, token] of tokens.entries()) {
      if (tokens[at + 1] !== '(') continue;
      const name = token === '`' ? UNKNOWN : identifierOf(token);
      if (name !== undefined) names.add(name);
    }
  }
  return names;
}

/** What a load that nothing awaits does of its failure: nothing, as it holds none. */
function ignored(): void {
  // `Names#load` ends in what it found, and never rejects.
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
  #loading: Promise<void> | undefined;

  /** Asks the catalog, once at a time: the set of names, or none where it could not be asked. */
  #load(ask: () => Promise<unknown>, generation: number): Promise<void> {
    if (this.#loading !== undefined) return this.#loading;
    const loading = (async () => {
      try {
        this.#names = namesOf(await ask());
        this.#generation = generation;
      } catch {
        // Not asked: every call may write until it is.
        this.#names = undefined;
      } finally {
        this.#loading = undefined;
      }
    })();
    this.#loading = loading;
    return loading;
  }

  /** Whether `named` may hold a name of a volatile function: any, where the set is not known. */
  #may(named: ReadonlySet<string>): boolean {
    const names = this.#names;
    if (names === undefined) return named.size > 0;
    if (names.size === 0) return false;
    if (named.has(UNKNOWN)) return true;
    for (const each of named) {
      if (names.has(each)) return true;
    }
    return false;
  }

  /**
   * Whether `named` may hold a volatile function's name, once `loading` ends. A lookup begun before
   * the schema's generation moved, which `loading` may be, holds the names of the one before: a
   * function a migration made is not in them, so a statement of the new generation that names one
   * asks again, as one that finds the set of an older generation does.
   */
  async #after(
    loading: Promise<void>,
    named: ReadonlySet<string>,
    ask: () => Promise<unknown>,
    generation: number,
  ): Promise<boolean> {
    await loading;
    if (named.size > 0 && this.#names !== undefined && this.#generation !== generation) {
      await this.#load(ask, generation);
    }
    return this.#may(named);
  }

  // eslint-disable-next-line sonarjs/function-return-type -- of the set known, or a statement that cannot wait, at once; else once it is
  calls(
    sql: string,
    wait: boolean,
    ask: () => Promise<unknown>,
    generation: number,
  ): boolean | Promise<boolean> {
    const named = namesCalled(sql);
    if (this.#names !== undefined && this.#generation === generation) return this.#may(named);
    // Asked again while one is under way, so that a statement does not pass one sent before it.
    if (named.size === 0 && this.#loading === undefined) return false;
    if (!wait) {
      // What it finds is held for the statements after this one: nothing awaits it.
      void this.#load(ask, generation).catch(ignored);
      return named.size > 0;
    }
    return this.#after(this.#load(ask, generation), named, ask, generation);
  }
}

const NAMES = new WeakMap<Plans, Names>();

/**
 * What the statements of `connection`, one of `plans`' clients, say of the volatile functions they
 * call: the set is asked of the connection (a statement of its own, which no operation is told of)
 * once for each generation of the schema, whichever of the clients asks first.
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
  return { calls: (sql, wait) => shared.calls(sql, wait, ask, plans.generation()) };
}
