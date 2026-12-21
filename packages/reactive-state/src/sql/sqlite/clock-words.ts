import {
  ALWAYS,
  CLOCKED,
  type ClockRead,
  DATES,
  KEYWORDS,
  NO_CLOCK,
  readsAsClock,
  timePlaces,
  eitherClock,
} from './clock-rules.ts';
import { folded, namedAt, runEnd } from './where.ts';

/**
 * What a statement's words say it reads of SQLite's own clock or chance (`clock-rules.ts`), of a
 * statement of no plan: its keywords, its calls by name — a quoted one too — and each call's
 * arguments, past its strings, quoted names and comments; of a text of a named parameter, which
 * SQLite reads to its own end, they say nothing, and it is taken for a read. A time value is of no
 * read only where the words show it certainly: a number, a NULL, a text that begins as a date does,
 * a value bound (read of its run's), or a column of a statement of no subquery — whose words name
 * followed tables alone where the statement is read plainly, and any other is noted as of no plan
 * besides (`unplanned.ts`). Any other — a call, a concatenation, a `CASE`, a cast, a subquery, a
 * parenthesised expression, none at all — is taken for a read.
 */

/** A token of a statement's words: a word, a quoted name, a string, a parameter, a number, or else. */
interface Word {
  readonly kind: 'name' | 'number' | 'other' | 'param' | 'string' | 'word';
  readonly text: string;
  /** Of a parameter, its place among the values the statement is run with. */
  readonly place?: number;
}

/** A call the words show: of the function's name, folded, and the tokens of each argument. */
interface Call {
  readonly name: string;
  readonly args: readonly (readonly Word[])[];
}

const SPACE = /[\t\n\f\r ]+/uy;
/** A word as SQLite's tokenizer reads one (`where.ts`). */
const WORD = /[A-Z_\u{80}-\u{10FFFF}][\w$\u{80}-\u{10FFFF}]*/iuy;
const NUMBER = /\.?\d[\w.]*/uy;
/** A parameter of a number, or of none: `?2`, `?`. */
const PARAM = /\?(\d*)/uy;
/** How many tokens a column's name is at most: a schema's, a table's, its own, and two points. */
const COLUMN = { tokens: 5 } as const;
/** The words a statement holds of each query of it: a second is a subquery's, or a `WITH`'s. */
const NESTED: ReadonlySet<string> = new Set(['select', 'values', 'with']);
/** The plain tokens of a statement but its characters, by the pattern each is read of. */
const PLAIN: readonly (readonly [RegExp, 'number' | 'word'])[] = [
  [WORD, 'word'],
  [NUMBER, 'number'],
];

/** The token of a quoted run of `sql` from `at` to `end`: none of a comment. */
function quotedWord(sql: string, at: number, end: number): Word | undefined {
  const quote = sql[at] ?? '';
  if (quote === '[') return { kind: 'name', text: sql.slice(at + 1, end - 1) };
  if (quote !== "'" && quote !== '"' && quote !== '`') return undefined;
  const text = sql
    .slice(at + 1, end - 1)
    .split(`${quote}${quote}`)
    .join(quote);
  return { kind: quote === "'" ? 'string' : 'name', text };
}

/** The word or number of `sql` at `at`, and where it ends. */
function plainAt(sql: string, at: number): { readonly word: Word; readonly end: number } {
  for (const [pattern, kind] of PLAIN) {
    pattern.lastIndex = at;
    const [found] = pattern.exec(sql) ?? [];
    if (found !== undefined) return { end: at + found.length, word: { kind, text: found } };
  }
  return { end: at + 1, word: { kind: 'other', text: sql[at] ?? '' } };
}

/** The token of `sql` at `at` but a parameter, and where it ends: none of a space or a comment. */
function wordAt(
  sql: string,
  at: number,
): { readonly word?: Word | undefined; readonly end: number } {
  SPACE.lastIndex = at;
  const space = SPACE.exec(sql);
  if (space !== null) return { end: at + space[0].length };
  const end = runEnd(sql, at);
  return end > at ? { end, word: quotedWord(sql, at, end) } : plainAt(sql, at);
}

/**
 * The tokens of `sql`, past its comments, each parameter of its place among the values as SQLite
 * numbers them (a `?` one past the largest before it). None of a text of a named parameter.
 */
function wordsOf(sql: string): readonly Word[] | undefined {
  const words: Word[] = [];
  let largest = 0;
  let at = 0;
  while (at < sql.length) {
    if (namedAt(sql, at)) return undefined;
    PARAM.lastIndex = at;
    const param = PARAM.exec(sql);
    if (param === null) {
      const { end, word } = wordAt(sql, at);
      if (word !== undefined) words.push(word);
      at = end;
    } else {
      const number = param[1] === '' ? largest + 1 : Number(param[1]);
      largest = Math.max(largest, number);
      words.push({ kind: 'param', place: number - 1, text: param[0] });
      at += param[0].length;
    }
  }
  return words;
}

/** Whether `word` is the character `text`, of no word or string. */
function isCharacter(word: Word | undefined, text: string): boolean {
  return word?.kind === 'other' && word.text === text;
}

/** The arguments of the call whose `(` is at `open` of `words`, each of its tokens, to its `)`. */
function argumentsAt(words: readonly Word[], open: number): readonly (readonly Word[])[] {
  const args: Word[][] = [[]];
  const after = words.slice(open + 1);
  let depth = 0;
  for (const word of after) {
    if (depth === 0 && isCharacter(word, ')')) break;
    if (depth === 0 && isCharacter(word, ',')) {
      args.push([]);
      continue;
    }
    if (isCharacter(word, '(')) depth += 1;
    if (isCharacter(word, ')')) depth -= 1;
    args.at(-1)?.push(word);
  }
  return args.length === 1 && args[0]?.length === 0 ? [] : args;
}

/** Each call `words` show — a word or a quoted name before a `(` — by its name, folded. */
function callsOf(words: readonly Word[]): readonly Call[] {
  const calls: Call[] = [];
  for (const [at, word] of words.entries()) {
    const named = word.kind === 'word' || word.kind === 'name';
    if (named && isCharacter(words[at + 1], '(')) {
      calls.push({ args: argumentsAt(words, at + 1), name: folded(word.text) });
    }
  }
  return calls;
}

/** The one token of `arg`, an argument of a call, where it is of one. */
function soleOf(arg: readonly Word[] | undefined): Word | undefined {
  return arg?.length === 1 ? arg[0] : undefined;
}

/** Whether `words`, the tokens of a time value, are a number, signed or not. */
function isNumber(words: readonly Word[]): boolean {
  const [first, second] = words;
  if (words.length === 1) return first?.kind === 'number';
  const signed = isCharacter(first, '-') || isCharacter(first, '+');
  return words.length === 2 && signed && second?.kind === 'number';
}

/** Whether `words`, the tokens of a time value, name a column: `c`, `"t"."c"`, `s.t.c`. */
function isColumn(words: readonly Word[]): boolean {
  if (words.length % 2 === 0 || words.length > COLUMN.tokens) return false;
  const named = (word: Word | undefined): boolean => word?.kind === 'word' || word?.kind === 'name';
  return words.every((word, at) => (at % 2 === 0 ? named(word) : isCharacter(word, '.')));
}

/**
 * What a time value of the tokens `arg` reads of the clock, as the words show it, of a statement
 * whose words show a subquery or not (`nested`): nothing of a number, a NULL, a text of a date, or
 * a column of no subquery; its run's value, of a value bound (`place`); else the clock.
 */
function timeValueOf(arg: readonly Word[] | undefined, nested: boolean): ClockRead {
  const sole = soleOf(arg);
  if (arg === undefined || arg.length === 0) return ALWAYS;
  if (sole?.kind === 'string') return readsAsClock(sole.text) ? ALWAYS : NO_CLOCK;
  if (sole?.place !== undefined) return { always: false, times: [sole.place] };
  if (sole?.kind === 'word' && folded(sole.text) === 'null') return NO_CLOCK;
  if (isNumber(arg)) return NO_CLOCK;
  return !nested && isColumn(arg) ? NO_CLOCK : ALWAYS;
}

/**
 * What `sql` reads of the clock or chance, as its words say, of a statement of no plan: always, of
 * `CURRENT_TIMESTAMP` and its kin (keywords, not quoted), a call of `random` or `randomblob`, and
 * one of a date whose time value the words show not certainly of no read; of a value bound as a
 * time value, what its run's says; always, of words that cannot be read.
 */
export function clockOfWords(sql: string): ClockRead {
  const words = wordsOf(sql);
  if (words === undefined) return ALWAYS;
  if (words.some(({ kind, text }) => kind === 'word' && KEYWORDS.has(folded(text)))) return ALWAYS;
  const calls = callsOf(words);
  if (calls.some((call) => CLOCKED.has(call.name))) return ALWAYS;
  const nested = words.filter(({ kind, text }) => kind === 'word' && NESTED.has(folded(text)));
  const subquery = nested.length > 1;
  let clock = NO_CLOCK;
  for (const call of calls) {
    if (!DATES.has(call.name)) continue;
    for (const place of timePlaces(call.name)) {
      clock = eitherClock(clock, timeValueOf(call.args[place], subquery));
    }
  }
  return clock;
}
