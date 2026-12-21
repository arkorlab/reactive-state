/**
 * What SQLite's functions read of its own clock or chance, as `clock.ts` (of a statement's bytecode)
 * and `clock-words.ts` (of its words) judge a statement by. A read missed is a page that stays as it
 * was; a read noted without need costs a render's sharing. So a rule that takes a statement for no
 * such read holds only where what it reads is certain for each use it covers, and in any doubt — a
 * count that does not match, a register loaded more than one way, a time value computed — the
 * statement is taken for one; a form a rule does not follow is doubt, not a reason to follow it
 * further. SQLite 3.54.1, measured:
 *
 * - `random()`, `randomblob()`, and `CURRENT_TIMESTAMP`, `CURRENT_DATE` and `CURRENT_TIME` (calls of
 *   functions of those names) read it however they are called.
 * - A function of a date — `date`, `time`, `datetime`, `julianday`, `unixepoch`, `strftime` (after
 *   its format), `timediff` (both of its first two) — reads the clock of its time value: of none,
 *   and of the text `now`, `subsec` or `subsecond`, in any case of ASCII and of no space around it.
 *   Any other text of a modifier given in the time value's place (`localtime`, `start of month`,
 *   `+1 day`) makes it answer NULL, and a text of a date, a time or a number reads none. So a text
 *   given there reads the clock unless it begins as a date, a time or a number does — a digit, a
 *   sign or a point: a modifier too is taken for a read, as a word SQLite may come to read so. A
 *   number, a NULL and a stored column's value read none; any other time value is computed, of what
 *   no rule here follows, and is taken for a read.
 * - A modifier after the time value reads none: `subsec` there tells the seconds' fractions alone.
 */

/**
 * What a statement reads of the database's own clock or chance: whether it reads it whatever its
 * values are (`always`), and else the places of the values it is run with that a function of a
 * date is given as its time value (`times`), each read of its run's value.
 */
export interface ClockRead {
  readonly always: boolean;
  readonly times: readonly number[];
}

/** What a statement of no such read reads of the clock or chance. */
export const NO_CLOCK: ClockRead = { always: false, times: [] };
/** What a statement that reads the clock or chance whatever its values are reads of it. */
export const ALWAYS: ClockRead = { always: true, times: [] };

/** The keywords SQLite compiles to calls of functions of their names, unquoted. */
export const KEYWORDS: ReadonlySet<string> = new Set([
  'current_date',
  'current_time',
  'current_timestamp',
]);
/** The functions that read the clock or chance however they are called. */
export const CLOCKED: ReadonlySet<string> = new Set([
  'current_date',
  'current_time',
  'current_timestamp',
  'random',
  'randomblob',
]);
/** The functions of a date, which read the clock of their time value. */
export const DATES: ReadonlySet<string> = new Set([
  'date',
  'datetime',
  'julianday',
  'strftime',
  'time',
  'timediff',
  'unixepoch',
]);
/** The function of a date whose first argument is its format, and its time value the second. */
const FORMAT = 'strftime';
/** The function of a date of two time values, its first two arguments. */
const DIFFERENCE = 'timediff';
/** How a text of a date, a time or a number begins, which reads no clock as a time value. */
const TIME_VALUE = /^\s*[-+.\d]/u;

/** The places of the arguments of a call of `name`, a function of a date, that are time values. */
export function timePlaces(name: string): readonly number[] {
  if (name === FORMAT) return [1];
  return name === DIFFERENCE ? [0, 1] : [0];
}

/** Whether `value`, given a function of a date as its time value, reads the clock. */
export function readsAsClock(value: unknown): boolean {
  return typeof value === 'string' && !TIME_VALUE.test(value);
}

/** What two judgements of one statement say it reads of the clock or chance: the more of the two. */
export function eitherClock(first: ClockRead = NO_CLOCK, second: ClockRead = NO_CLOCK): ClockRead {
  const times = [...first.times, ...second.times.filter((place) => !first.times.includes(place))];
  return { always: first.always || second.always, times };
}

/** Whether a statement of `clock`, run with `values`, reads the clock or chance. */
export function readsClock(clock: ClockRead | undefined, values: readonly unknown[]): boolean {
  if (clock === undefined) return false;
  return clock.always || clock.times.some((place) => readsAsClock(values[place]));
}
