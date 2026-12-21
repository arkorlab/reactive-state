import { readUntracked, streamedRender, type TableRead, tableReads } from '../../server/context.ts';
import { ownNow } from '../../server/untracked.ts';
import { noteClockRead } from '../clock-reads.ts';
import { columnTypesOf, instructionsOf, rowsIn, schemaOf } from './answers.ts';
import { batchedOwn, calledOwn, preparedOwn, ranOwn } from './binding-calls.ts';
import { bytecodeReads, type SchemaEntry } from './bytecode.ts';
import { clockOfBytecode, clockOfWords, type ClockRead, eitherClock, readsClock } from './clock.ts';
import type { SqliteKeyColumn } from './keys.ts';
import {
  candidateOf,
  type CandidateRead,
  type KeyTerm,
  quoted,
  readsApart,
  type SourceRead,
  type Where,
  wheresNamed,
  wheresOf,
  wheresTogether,
} from './reads.ts';
import { noteFault, refusedInRender } from './refused-calls.ts';
import { planSchemaSql } from './schema-read.ts';
import { type StatementRead, statementRead } from './scopes.ts';
import { keepText, readsBesidePlan, sentCall, sessionText } from './sent.ts';
import {
  COLLATED,
  type ColumnTypes,
  namesVirtualTable,
  type PlanAnswers,
  sourcesOf,
  type TableSource,
} from './sources.ts';
import { TRACKED } from './tracked.ts';
import {
  jsonTablesCalled,
  type StatementText,
  textOf,
  UNPLANNED_READ,
  unplannedRead,
} from './unplanned.ts';
import { holdsKind } from './values.ts';
import type { Term } from './where.ts';
import { refusalOf, writes } from './words.ts';

/**
 * A D1 binding whose statements a render runs note what they read of the followed tables: each
 * statement's tables, as its bytecode says (`bytecode.ts`), and the rows its conditions name by the
 * tables' keys: of a statement of one table (`where.ts`), and of a join or a subquery scope by scope
 * (`scopes.ts`, `closure.ts`, `sources.ts`). The plan of a text is asked once, in one batch beside
 * nothing else, and kept while the schema stays as it was; a statement that writes nothing by its
 * words — one that begins with `SELECT`, comments before it too, or reads alone, as a
 * `WITH … SELECT` does — runs as its plan is asked, so that a render waits for no more than the
 * slower of the two, and no call of D1's comes before its own. A statement that writes is refused
 * before it runs, and so is a text of several statements, which D1 runs each of. The plans are of
 * one database: every binding a follow is given is of the database its store reads. Outside a
 * render, the binding is as it is.
 *
 * Each call the client makes of the binding — `prepare`, `bind`, a statement's run, a batch, the
 * asks of a plan and of candidates — is the client's own (`binding-calls.ts`): what the binding
 * reads as it runs one, a transport's `fetch` of its URL, the clock and chance, times no render and
 * binds none to the request. The client hands it texts, values and D1's own statements, none of the
 * render's code: what Drizzle makes of an answer runs once the call settled, as the render's, and a
 * statement that reads the database's own clock or chance is noted of its plan, outside the call.
 */

/** A followed table of SQLite, as a render's reads name it. */
export interface FollowedSqlite {
  /** The table each followed table of the database is declared as, by its name in the database. */
  readonly byName: ReadonlyMap<string, string>;
  readonly keysByTable: ReadonlyMap<string, readonly SqliteKeyColumn[]>;
  /** The table every statement reads beside what its plan names, of a change of the schema. */
  readonly schemaTable: string;
  readonly schema: { generation: number };
}

/** A statement of D1's, as much of it as is run: bound, and answered by each of its methods. */
interface D1Statement {
  readonly bind: (...values: unknown[]) => D1Statement;
}

/**
 * A D1 binding, as much of it as a render's statements run through: of methods, which a binding of
 * its own statements' types (`D1Database`) is one of.
 */
export interface D1Binding {
  prepare(sql: string): unknown;
  batch(statements: unknown[]): Promise<readonly unknown[]>;
}

/**
 * The tables a statement reads, as its plan says, and of a table it reads by its keys, how it reads
 * it each time: a read of no term and no candidate is of the table whole.
 */
interface Plan {
  readonly tables: readonly string[];
  readonly keyed?: ReadonlyMap<string, readonly SourceRead[]> | undefined;
  /** When the plan is asked again, where it is kept for a while alone: of a batch that failed. */
  readonly until?: number | undefined;
  /**
   * What a render every visitor shares reads of the request by the statement, which no plan said
   * the tables of, where its words do not say it reads followed tables alone (`unplannedRead`): what
   * times a session's render too (`UNPLANNED_READ`).
   */
  readonly requestBound?: string | undefined;
  /**
   * What the statement reads of the database's own clock or chance (`clock.ts`), as its bytecode
   * says, or its words of no plan: what each render that runs it is noted of, by its values.
   */
  readonly clock?: ClockRead;
}

/**
 * How many plans a binding keeps, how much of a text a warning shows, and for how long a D1 that
 * answered no `EXPLAIN`, or failed a batch of candidates, is asked none.
 */
const LIMITS = { keptPlans: 1024, shownText: 80, unexplainedMs: 60_000 } as const;
/** How many answers of a plan's batch come before its tables' columns: `EXPLAIN`, the schema. */
const PLAN_ANSWERS = 2;

/**
 * The plans of one binding's statements, by their texts — each kept while the schema stays as it
 * was when it was asked, and asked once of the statements that run at once — and when D1 last
 * answered no `EXPLAIN` at all.
 */
class SqlitePlans {
  readonly #followed: FollowedSqlite;
  readonly #kept = new Map<string, Plan>();
  /** The plans being asked, by their texts: what a statement of a text being asked awaits. */
  readonly #asking = new Map<string, Promise<Plan | undefined>>();
  #generation = 0;
  #unexplainedAt: number | undefined;
  /** When a batch of candidates last failed. */
  #unnamedAt: number | undefined;
  #warned = false;
  #planWarned = false;
  #namedWarned = false;
  /** The probe of `EXPLAIN SELECT 1` being asked: what each batch that failed meanwhile awaits. */
  #probing: Promise<boolean> | undefined;

  constructor(followed: FollowedSqlite) {
    this.#followed = followed;
  }

  /** The followed table `name` is declared as; a fault for one nothing follows. */
  #declared(name: string): string {
    const table = this.#followed.byName.get(name);
    if (table === undefined) {
      throw new Error(
        `A render read ${name}, which reactive-state does not follow: give its table in the schema \`followDrizzle\` is given, or read it outside the render.`,
      );
    }
    return table;
  }

  /** Every followed table, read whole: what a statement reads that its plan does not say. */
  #everyTable(): Plan {
    return { tables: [...new Set(this.#followed.byName.values())] };
  }

  /**
   * Every followed table, read whole, of `sql`, whose tables no plan says, with what a render every
   * visitor shares reads of the request by it, as its words say (`unplannedRead`), and what it reads
   * of the clock or chance, as they say too (`clockOfWords`).
   */
  #unplanned(sql: string, text = textOf(sql)): Plan {
    return {
      ...this.#everyTable(),
      clock: clockOfWords(sql),
      requestBound: unplannedRead(sql, text, this.#followed.byName.keys()),
    };
  }

  /** The terms of `table` that are of its keys, as its columns, `declared`, hold them. */
  #keyTerms(
    table: string,
    terms: readonly Term[],
    schema: readonly SchemaEntry[],
    declared: ColumnTypes,
  ): readonly KeyTerm[] {
    const keys = this.#followed.keysByTable.get(table) ?? [];
    const own = schema.find(
      (entry) => entry.type === 'table' && this.#followed.byName.get(entry.name) === table,
    );
    // A collation of the table's own may find two texts equal: no text key is followed of it.
    const collated = COLLATED.test(own?.sql ?? '');
    return terms.flatMap((term) => {
      const key = keys.find((each) => each.column === term.column);
      const type = declared.get(term.column);
      if (key === undefined || type === undefined || !holdsKind(key.kind, type)) return [];
      if (collated && key.kind === 'text') return [];
      return [{ field: key.field, kind: key.kind, params: term.params }];
    });
  }

  /** Whether D1 answered no `EXPLAIN` lately: within `LIMITS.unexplainedMs`, after which it is asked again. */
  #unexplained(): boolean {
    return (
      this.#unexplainedAt !== undefined && ownNow() - this.#unexplainedAt < LIMITS.unexplainedMs
    );
  }

  /**
   * Whether D1 answers `EXPLAIN` at all, as it answers that of `SELECT 1`, asked once of the
   * batches that failed at once. Where it answers not — it refuses one, or failed twice running —
   * every statement reads every followed table for a while.
   */
  async #explains(binding: D1Binding): Promise<boolean> {
    if (this.#probing !== undefined) return this.#probing;
    this.#probing = this.#probe(binding);
    try {
      return await this.#probing;
    } finally {
      this.#probing = undefined;
    }
  }

  /** Whether D1 answers `EXPLAIN SELECT 1`; of no answer, D1 answers no `EXPLAIN` lately. */
  async #probe(binding: D1Binding): Promise<boolean> {
    try {
      await ranOwn(preparedOwn(binding, 'EXPLAIN SELECT 1'), 'all', []);
      return true;
    } catch (error) {
      this.#unexplainedAt = ownNow();
      if (!this.#warned) {
        this.#warned = true;
        // eslint-disable-next-line no-console
        console.warn(
          `reactive-state: D1 answered no EXPLAIN, so a render's statements read every followed table whole for a while: ${String(error)}`,
        );
      }
      return false;
    }
  }

  /**
   * Says once that plans fail while D1 answers `EXPLAIN`, where nothing else would: each render
   * stays right, reading every followed table, and what it costs shows on no page.
   */
  #warnUnplanned(sql: string, error: unknown): void {
    if (this.#planWarned) return;
    this.#planWarned = true;
    // eslint-disable-next-line no-console
    console.warn(
      `reactive-state: D1 failed the plan of \`${sql.slice(0, LIMITS.shownText)}\`, so a render's statements read every followed table whole for a while: ${String(error)}`,
    );
  }

  /**
   * The plan of `sql`, which `binding` is asked of with `values`: of a statement that reads by its
   * words (`readsBesidePlan`) whose plan's batch failed, every followed table for a while; none,
   * of one that reads while D1 answers no `EXPLAIN`, which then reads every followed table and is
   * asked again the next time.
   */
  async #asked(
    sql: string,
    values: readonly unknown[],
    binding: D1Binding,
  ): Promise<Plan | undefined> {
    if (this.#unexplained()) {
      // Of no plan, a statement is a read by its words alone: of none a statement that writes holds.
      if (!readsBesidePlan(sql)) throw writes(sql);
      return undefined;
    }
    const text = textOf(sql);
    // The schema's tables and indexes, by their root pages, and the statements of the tables the
    // statement names alone, which a collation and a virtual table are read of.
    const asked = [
      preparedOwn(binding, `EXPLAIN ${sql}`, values),
      preparedOwn(binding, planSchemaSql(text.named)),
    ];
    for (const table of text.named) {
      asked.push(preparedOwn(binding, `PRAGMA table_info(${quoted(table)})`));
    }
    let answers: readonly unknown[];
    try {
      answers = await batchedOwn(binding, asked);
    } catch (error) {
      if (!(await this.#explains(binding))) return this.#asked(sql, values, binding);
      // The statement's own failure, or the batch's: of one that writes nothing by its words — a
      // `SELECT`, comments before it too, or a `WITH … SELECT` — its run tells, and it reads every
      // table for a while, so that its renders wait on no failing batch.
      if (readsBesidePlan(sql)) {
        this.#warnUnplanned(sql, error);
        return { ...this.#unplanned(sql, text), until: ownNow() + LIMITS.unexplainedMs };
      }
      throw error;
    }
    const plan = this.#planned(sql, text, answers);
    // What it reads of the clock or chance, as its bytecode says, and its words of one not read.
    return { ...plan, clock: clockOfBytecode(instructionsOf(answers[0]), plan.clock) };
  }

  /** The plan of `sql` of its batch's `answers`. */
  #planned(sql: string, text: StatementText, answers: readonly unknown[]): Plan {
    const { conditions, named, scoped } = text;
    const catalog = schemaOf(answers[1]);
    const read = bytecodeReads(instructionsOf(answers[0]), catalog.main);
    if (read.kind === 'writes') throw writes(sql);
    if (read.kind === 'unread') return this.#unplanned(sql, text);
    // Each b-tree it opens is a followed table's, or a fault; a virtual table its words call not —
    // an FTS table, one inside a view — reads what no plan says.
    const tables = [...read.tables].map((name) => this.#declared(name));
    const sources = read.virtuals === 0 ? scoped : (scoped ?? statementRead(sql, 'catalog'));
    const called = read.virtuals === 0 ? 0 : jsonTablesCalled(sql, sources);
    if (read.virtuals > called || (read.virtuals > 0 && namesVirtualTable(sql, catalog, sources))) {
      // As `#unplanned` has it (the clock its words read, too), but of the request alone.
      return {
        ...this.#unplanned(sql, text),
        requestBound: `a statement whose plan may read a virtual table (\`${sql.slice(0, LIMITS.shownText)}\`)`,
      };
    }
    const columns = new Map(
      named.map((table, at) => [table, columnTypesOf(answers[at + PLAN_ANSWERS])]),
    );
    if (scoped !== undefined) {
      const { tables: opened, virtuals } = read;
      return this.#scopedPlan(scoped, { columns, opened, schema: catalog.main, virtuals }, tables);
    }
    if (conditions === undefined) return { tables };
    const only = this.#followed.byName.get(conditions.table);
    if (only === undefined || tables.some((table) => table !== only)) return { tables };
    const declared = columns.get(conditions.table) ?? new Map<string, string>();
    const terms = this.#keyTerms(only, conditions.terms, catalog.main, declared);
    return { keyed: new Map([[only, [{ terms }]]]), tables };
  }

  /**
   * The plan of a statement read scope by scope, of `tables` its bytecode opens: a source whose rows
   * no term restricts reads its table whole, beside what the table's other sources name, but for
   * what a candidate names in an event stream's render.
   */
  #scopedPlan(read: StatementRead, answers: PlanAnswers, tables: readonly string[]): Plan {
    const reads = sourcesOf(read, answers);
    if (reads.kind === 'every') return this.#everyTable();
    if (reads.kind === 'whole') return { tables };
    const keyTerms = ({ columns, table }: TableSource, terms: readonly Term[]) => {
      const declared = this.#declared(table);
      return this.#keyTerms(declared, terms, answers.schema, columns);
    };
    const keyed = new Map<string, SourceRead[]>();
    for (const source of reads.sources) {
      const declared = this.#declared(source.table);
      const of = keyed.get(declared) ?? [];
      keyed.set(declared, of);
      const terms = keyTerms(source, source.terms);
      const candidate = terms.length > 0 ? undefined : candidateOf(source, reads, keyTerms);
      of.push({ candidate, terms });
    }
    return { keyed: new Map([...keyed].map(([table, of]) => [table, readsApart(of)])), tables };
  }

  /**
   * Says once that a batch of candidates failed: each source reads its table whole, and none is
   * asked for a while.
   */
  #warnUnnamed(error: unknown): void {
    this.#unnamedAt = ownNow();
    if (this.#namedWarned) return;
    this.#namedWarned = true;
    // eslint-disable-next-line no-console
    console.warn(
      `reactive-state: D1 failed a batch of candidates, so an event stream's render reads the tables they name whole for a while: ${String(error)}`,
    );
  }

  /**
   * What the candidates of `plan` name, by the source each stands for, asked in one batch: none of a
   * batch that failed, or lately did, whose sources read their tables whole.
   */
  async #named(
    plan: Plan,
    values: readonly unknown[],
    binding: D1Binding,
  ): Promise<ReadonlyMap<SourceRead, readonly Where[]>> {
    const sources = [...(plan.keyed?.values() ?? [])].flat();
    const asked = sources.filter((each): each is CandidateRead => each.candidate !== undefined);
    if (asked.length === 0) return new Map();
    const failed = this.#unnamedAt;
    if (failed !== undefined && ownNow() - failed < LIMITS.unexplainedMs) return new Map();
    try {
      const statements = asked.map(({ candidate }) => {
        const bound = candidate.params.map((at) => values[at]);
        return preparedOwn(binding, candidate.sql, bound);
      });
      const answers = await batchedOwn(binding, statements);
      return new Map(
        asked.map((each, at) => [each, wheresNamed(rowsIn(answers[at]), each.candidate)]),
      );
    } catch (error) {
      this.#warnUnnamed(error);
      return new Map();
    }
  }

  /** The plan of `sql` as it is asked of `binding`: the ask under way of the text, or a new one. */
  async #shared(
    sql: string,
    values: readonly unknown[],
    binding: D1Binding,
  ): Promise<Plan | undefined> {
    let asking = this.#asking.get(sql);
    if (asking === undefined) {
      asking = this.#asked(sql, values, binding);
      this.#asking.set(sql, asking);
    }
    try {
      return await asking;
    } finally {
      if (this.#asking.get(sql) === asking) this.#asking.delete(sql);
    }
  }

  /** The plan of `sql`: kept, or asked of `binding`, and kept while the schema stays as it was. */
  async #planOf(sql: string, values: readonly unknown[], binding: D1Binding): Promise<Plan> {
    const { generation } = this.#followed.schema;
    if (generation !== this.#generation) {
      // An ask under way is of the schema before: a statement asks anew.
      this.#kept.clear();
      this.#asking.clear();
      this.#generation = generation;
    }
    const kept = this.#kept.get(sql);
    this.#kept.delete(sql);
    if (kept !== undefined && (kept.until === undefined || ownNow() < kept.until)) {
      this.#kept.set(sql, kept);
      return kept;
    }
    const plan = await this.#shared(sql, values, binding);
    // A plan asked as the schema changed may say what it is no more: read whole, and kept not —
    // of what its bytecode said of the clock or chance besides what the words say.
    if (plan === undefined || this.#followed.schema.generation !== generation) {
      const unplanned = this.#unplanned(sql);
      return { ...unplanned, clock: eitherClock(unplanned.clock, plan?.clock) };
    }
    if (this.#kept.size >= LIMITS.keptPlans) {
      const [oldest] = this.#kept.keys();
      if (oldest !== undefined) this.#kept.delete(oldest);
    }
    this.#kept.set(sql, plan);
    return plan;
  }

  /** What `sql`, run with `values`, reads of the followed tables. */
  async readsOf(
    sql: string,
    values: readonly unknown[],
    binding: D1Binding,
    streamed: boolean,
  ): Promise<readonly TableRead[]> {
    const kept = this.#kept.get(sql);
    const plan = await this.#planOf(sql, values, binding);
    // Noted of each render that takes the plan, kept or of another render's ask, not of the ask:
    // a session's render by the kind of read alone, which no text of the statement goes with.
    if (plan.requestBound !== undefined) readUntracked(UNPLANNED_READ, plan.requestBound);
    if (readsClock(plan.clock, values)) noteClockRead(sql);
    // Of a plan asked now, a candidate would be one round trip more, after the statement beside it.
    const asked: ReadonlyMap<SourceRead, readonly Where[]> =
      streamed && plan === kept ? await this.#named(plan, values, binding) : new Map();
    const reads: TableRead[] = plan.tables.flatMap((table) => {
      const sources = plan.keyed?.get(table) ?? [{ terms: [] }];
      const wheres = sources.flatMap((each) => asked.get(each) ?? wheresOf(each.terms, values));
      const named = sources.length > 1 ? wheresTogether(wheres) : wheres;
      return named.map((where) => ({ table, where }));
    });
    // The schema's table too: a change of the schema renders the statement again.
    return [...reads, { schema: true, table: this.#followed.schemaTable, where: {} }];
  }
}

/** What a statement of the binding's is: its text, the values bound, and D1's own statement. */
interface Prepared {
  readonly sql: string;
  readonly values: readonly unknown[];
  readonly statement: D1Statement;
}

/** The statements a tracked binding made, as D1's own. */
const PREPARED = new WeakMap<WeakKey, Prepared>();
/** The plans of each follow's statements, of every binding it is given: one per render, often. */
const PLANS = new WeakMap<FollowedSqlite, SqlitePlans>();

/** A method of D1's called with `args`, and what runs it. */
interface Call<T> {
  readonly name: PropertyKey;
  readonly args: readonly unknown[];
  readonly run: () => Promise<T>;
}

/**
 * `run`, D1's answer of `prepared`, in a render once what it reads is noted: of a statement that
 * writes nothing by its words (`readsBesidePlan`), as its plan is asked; of any other, after it,
 * which refuses one that writes.
 */
async function noted<T>(
  prepared: readonly Prepared[],
  plans: SqlitePlans,
  binding: D1Binding,
  call: Call<T>,
): Promise<T> {
  const { args, name, run } = call;
  const note = tableReads();
  const texts = prepared.map((each) => each.sql);
  if (note === undefined) return sentCall(texts, { args, binding, name }, run);
  const refused = refusalOf(texts);
  if (refused !== undefined) {
    await note(() => Promise.reject(refused));
    throw refused;
  }
  const beside = prepared.every((each) => readsBesidePlan(each.sql));
  // A candidate stands beside what runs: before it, it would be one round trip more of the render.
  const streamed = beside && streamedRender();
  const reads = async (): Promise<readonly TableRead[]> => {
    const all = await Promise.all(
      prepared.map((each) => plans.readsOf(each.sql, each.values, binding, streamed)),
    );
    return all.flat();
  };
  if (beside) {
    // Both settled: a run that fails first answers once its reads are noted, so that a component
    // that catches the failure depends on what it read all the same.
    const record = async (): Promise<void> => note(reads);
    const [answer, noting] = await Promise.allSettled([run(), record()]);
    if (noting.status === 'rejected') throw noting.reason;
    if (answer.status === 'rejected') throw answer.reason;
    return answer.value;
  }
  await note(reads);
  return run();
}

/** `statement`, D1's of `sql` bound to `values`, as the tracked binding answers it. */
function tracked(prepared: Prepared, plans: SqlitePlans, binding: D1Binding): D1Statement {
  const { statement } = prepared;
  const answered = (name: string) => {
    return (...args: unknown[]): Promise<unknown> => {
      const run = async (): Promise<unknown> => {
        const answer: unknown = await ranOwn(statement, name, args);
        return answer;
      };
      return noted([prepared], plans, binding, { args, name, run });
    };
  };
  const own: D1Statement & Record<string, unknown> = {
    all: answered('all'),
    bind: (...values: unknown[]) => {
      const made = calledOwn(statement, 'bind', values) as D1Statement;
      const bound = { sql: prepared.sql, statement: made, values };
      return tracked(bound, plans, binding);
    },
    first: answered('first'),
    raw: answered('raw'),
    run: answered('run'),
  };
  PREPARED.set(own, prepared);
  return own;
}

/** What each object of a session's stands for — the session, a statement of it — D1's own. */
const SESSION_OWN = new WeakMap<WeakKey, unknown>();

/** `value` as D1's own: what an object of a session's stands for, or itself. */
function sessionOwn(value: unknown): unknown {
  return typeof value === 'object' && value !== null && SESSION_OWN.has(value)
    ? SESSION_OWN.get(value)
    : value;
}

/** `statement` as D1's own: the statement a tracked one stands for, a session's, or itself. */
function ownStatement(statement: unknown): unknown {
  const prepared =
    typeof statement === 'object' && statement !== null ? PREPARED.get(statement) : undefined;
  if (prepared === undefined) return sessionOwn(statement);
  // A session told by the texts of a batch's statements is given D1's own: it keeps this one's.
  keepText(prepared.statement, prepared.sql);
  return prepared.statement;
}

/** `value` as D1's own, or each of a list of them, as a batch is given them. */
function ownOf(value: unknown): unknown {
  return Array.isArray(value) ? value.map((each) => ownStatement(each)) : ownStatement(value);
}

/**
 * `session`, of D1's Sessions API, whose methods a render may not call: its reads may be a
 * replica's, behind the log, and are noted not. So of what its methods answer: a statement it
 * prepared, one bound, outside a render too. Outside a render, each is D1's as it is.
 */
function refusedSession(session: unknown): unknown {
  if (typeof session !== 'object' || session === null || session instanceof Promise) {
    return session;
  }
  const held = new Proxy(session, {
    get: (target, key) => {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      const refused = refusedInRender(target, key, value as (...args: unknown[]) => unknown);
      return (...args: unknown[]): unknown =>
        refusedSession(refused(...args.map((each) => ownOf(each))));
    },
  });
  SESSION_OWN.set(held, session);
  TRACKED.add(held);
  return held;
}

/**
 * `binding`, a D1 binding the application's Drizzle is given, whose renders note what they read of
 * `followed`'s tables: the same binding, by its own type, for `drizzle(binding)`.
 */
export function trackedD1<B extends D1Binding>(binding: B, followed: FollowedSqlite): B {
  const plans = PLANS.get(followed) ?? new SqlitePlans(followed);
  PLANS.set(followed, plans);
  const following = new Proxy(binding, {
    get: (target, key) => {
      if (key === 'prepare') {
        return (sql: string) => {
          const statement = preparedOwn(target, sql) as D1Statement;
          return tracked({ sql, statement, values: [] }, plans, target);
        };
      }
      if (key === 'batch') {
        return (statements: readonly unknown[]) => {
          const prepared = statements.map((each) =>
            typeof each === 'object' && each !== null ? PREPARED.get(each) : undefined,
          );
          const own = prepared.filter((each) => each !== undefined);
          if (own.length < statements.length) {
            const note = tableReads();
            if (note === undefined) {
              const texts = prepared.map(
                (each, at) => each?.sql ?? sessionText(ownStatement(statements[at])),
              );
              return sentCall(texts, { args: [statements], binding: target, name: key }, () =>
                target.batch(statements.map((each) => ownStatement(each))),
              );
            }
            const refused = new Error(
              'A render batches the statements of its tracked D1 binding alone.',
            );
            noteFault(note, refused);
            return Promise.reject(refused);
          }
          const sent = own.map((each) => each.statement);
          return noted(own, plans, target, {
            args: [statements],
            name: key,
            run: async () => batchedOwn(target, sent),
          });
        };
      }
      const value: unknown = Reflect.get(target, key);
      // An object's own methods (`toString`) are the binding's not, and are of no query; an object
      // the binding holds (`alwaysPrimarySession`) is held to a session's refusals.
      if (Object.hasOwn(Object.prototype, key)) return value;
      if (typeof value !== 'function') return refusedSession(value);
      const refused = refusedInRender(target, key, value as (...args: unknown[]) => unknown);
      // A session is refused in a render wherever it was opened: a module's, made outside one, too.
      if (key !== 'withSession') return refused;
      return (...args: unknown[]): unknown => {
        const opened = refused(...args);
        return tableReads() === undefined ? refusedSession(opened) : opened;
      };
    },
  });
  TRACKED.add(following);
  return following;
}
