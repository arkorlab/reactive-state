import type { Catalog } from './catalog.ts';
import { castsClock } from './clock-casts.ts';
import { argumentsOf } from './clock-reads.ts';
import { identifierOf, sqlTokens, stringsOf } from './lex.ts';
import type { PlanReads } from './plans.ts';

/**
 * Whether a statement of PostgreSQL's reads the database's own clock or chance, which answers
 * otherwise with no commit of a row it read (`client-plans.ts`). A read missed is a page that stays
 * as it was; a read noted without need costs a render's sharing. So a rule that takes a statement
 * for no such read holds only where what it reads is certain for each use it covers, and in any
 * doubt — a count that does not match, a plan that holds what the statement may have written
 * otherwise — the statement is taken for one; a form a rule does not follow is doubt, not a reason
 * to follow it further. It is told as its plan writes back what it
 * computes and filters by (`PlanReads.expressions`) — of a view's body and an inlined SQL
 * function's too, of each call by the name PostgreSQL resolved, a quoted one too — and as its words
 * say, of what no node of a plan writes: a `LIMIT`, an `OFFSET`, a `VALUES` list, and a special
 * value of a date, which PostgreSQL reads as it parses the statement (`'today'::date`), and which
 * the plan holds as the date it was then.
 *
 * It reads it of a call of a function the catalog holds `VOLATILE` (`Catalog.volatile`) — whose
 * answer PostgreSQL says may change from one call to the next: `clock_timestamp()`, `timeofday()`,
 * `random()`, `gen_random_uuid()`, `nextval()`, an application's function of no volatility
 * declared, which is `VOLATILE`, and an aggregate one of whose support functions is, though
 * PostgreSQL holds the aggregate itself `IMMUTABLE` — and of one of `CLOCKED`, whatever the catalog holds: the `STABLE`
 * functions of the clock (`now()` and its kin), and the `VOLATILE` ones of chance and the clock. It
 * reads it of `CURRENT_DATE`, `CURRENT_TIME`, `CURRENT_TIMESTAMP`, `LOCALTIME` and `LOCALTIMESTAMP`
 * (keywords, unquoted), and of `age(x)` of one argument, of the current date. Not of a function
 * declared `STABLE` or `IMMUTABLE` else: most read a setting (`to_char`, `date_trunc` of a time
 * zone), and the application declares its own so. A string of the statement or of its plan reads
 * it where its text names `now`, `today`, `tomorrow` or `yesterday` as a word — PostgreSQL reads a
 * date's punctuation as a space, `'now()'` as `'now'`: no rule tells for certain that such a text
 * stayed a text, as PostgreSQL may have read it as a date as it parsed the statement and folded
 * that into a number or a truth, or a view's body may hold the same text (`'today' AS label` is
 * taken for one). A conversion of what is computed to a type that may read the clock is one
 * (`clock-casts.ts`: `('to' || 'day')::date`). Of a text that cannot be read, it is taken to. A
 * plan's node
 * that samples its table (`TABLESAMPLE`, of the statement or of a view) reads chance: of a seed
 * too, as a seeded sample picks rows by their place in the table, which a `VACUUM FULL` or a
 * `CLUSTER` moves with no commit. A value the code binds reads it of the run where its text — of
 * each text an array of it holds, of an object's JSON — names such a word anywhere, as an array's,
 * a range's or a composite's text may (`'{"now"}'`, `'[now,infinity)'`): no plan says of what type
 * a parameter is, and one of a text is taken for it too. `epoch`, `infinity`, `-infinity` and
 * `allballs` are dates and times of their own, of no clock.
 */

/** The functions that read the clock or chance, whatever the catalog holds of them. */
const CLOCKED: ReadonlySet<string> = new Set([
  'array_sample',
  'array_shuffle',
  'clock_timestamp',
  // The input functions of a date and a time, which read the clock of a special value's text.
  'date_in',
  'gen_random_bytes',
  'gen_random_uuid',
  'now',
  'pg_conf_load_time',
  'pg_postmaster_start_time',
  'random',
  'random_normal',
  'statement_timestamp',
  'time_in',
  'timeofday',
  'timestamp_in',
  'timestamptz_in',
  'timetz_in',
  'transaction_timestamp',
  'uuid_generate_v1',
  'uuid_generate_v1mc',
  'uuid_generate_v4',
  'uuidv4',
  'uuidv7',
]);
/** The value functions of SQL's standard that read the clock, by their keywords. */
const KEYWORDS: ReadonlySet<string> = new Set([
  'current_date',
  'current_time',
  'current_timestamp',
  'localtime',
  'localtimestamp',
]);
/** The function that reads the clock of one argument alone: `age(x)`, of the current date. */
const OF_ONE = 'age';
/** A special value of a date that PostgreSQL reads as the clock, as a word of a string's text. */
const SPECIAL = /\b(?:now|today|tomorrow|yesterday)\b/iu;

/** How many arguments the call whose `(` is at `open` of `pieces`, a text's tokens, is given. */
function argumentsAt(pieces: readonly string[], open: number): number {
  return pieces[open + 1] === ')' ? 0 : argumentsOf(pieces.slice(open + 1));
}

/**
 * Whether `text`, a statement or an expression of its plan, calls a function that reads the clock
 * or chance — of `CLOCKED`, of `volatile`, or `age` of one argument — or names a keyword of one:
 * also where it cannot be read.
 */
function callsClock(text: string, conforming: boolean, volatile: ReadonlySet<string>): boolean {
  const pieces = sqlTokens(text, conforming);
  if (pieces === undefined || castsClock(pieces)) return true;
  for (const [at, piece] of pieces.entries()) {
    if (KEYWORDS.has(piece)) return true;
    const name = pieces[at + 1] === '(' ? identifierOf(piece) : undefined;
    if (name === undefined) continue;
    if (CLOCKED.has(name) || volatile.has(name)) return true;
    if (name === OF_ONE && argumentsAt(pieces, at + 1) === 1) return true;
  }
  return false;
}

/** Whether `text`, a statement or an expression of its plan, holds a string of a special word. */
function specialString(text: string, conforming: boolean): boolean {
  const strings = stringsOf(text, conforming);
  return strings === undefined || strings.some((each) => SPECIAL.test(each));
}

/** The texts `value`, bound, may be read as a date of: its own, its array's, its object's JSON. */
function textsOf(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return (value as unknown[]).flatMap((each) => textsOf(each));
  if (typeof value !== 'object' || value === null || value instanceof Date) return [];
  if (ArrayBuffer.isView(value)) return [];
  return [JSON.stringify(value)];
}

/**
 * Whether `values`, a statement's run with them, hold a text PostgreSQL may read as the clock where
 * it reads a date of it: one that names `now`, `today`, `tomorrow` or `yesterday` as a word.
 */
export function boundClock(values: unknown): boolean {
  return textsOf(values).some((text) => SPECIAL.test(text));
}

/**
 * Whether `sql`, of the plan `read`, reads the database's own clock or chance, as `catalog` says
 * which functions are `VOLATILE`.
 */
export function readsDatabaseClock(sql: string, read: PlanReads, catalog: Catalog): boolean {
  const { expressions, samples } = read;
  if (samples) return true;
  const conforming = catalog.conforming === true;
  const volatile = catalog.volatile ?? new Set<string>();
  const reads = (text: string): boolean =>
    specialString(text, conforming) || callsClock(text, conforming, volatile);
  return [sql, ...expressions].some((text) => reads(text));
}
