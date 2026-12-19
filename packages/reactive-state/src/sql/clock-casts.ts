/**
 * Whether a statement of PostgreSQL's, or an expression its plan writes back, converts to a type
 * that may read the clock what PostgreSQL computes as it runs (`clock-plans.ts`): a text read as a
 * date reads the clock where it names `now`, `today`, `tomorrow` or `yesterday`, and a computed one
 * (`('to' || 'day')::date`, whose plan writes `('today'::cstring)::date`, converted as it runs) may.
 * A conversion is of no such read only where it is certain: to a type of a text, a number, a truth,
 * JSON or an interval (`SAFE`), which no input reads the clock of; or of a constant (whose text the
 * strings' rule reads), a value bound (read of its run's), a column (its stored text, as a column's
 * of D1 is: a stored `'today'` is not seen), or a conversion of one of those. Any other — to a date,
 * a time, a range, a domain, a composite, a type of no name here, of what is computed — is a read.
 * Of `::` as a plan writes every conversion, and of `CAST(… AS …)` as a statement may.
 */

/** The types a text converted to reads no clock of, as `format_type` names them; their arrays too. */
const SAFE: ReadonlySet<string> = new Set([
  '"char"',
  'bigint',
  'bool',
  'boolean',
  'bpchar',
  'bytea',
  'character',
  'character varying',
  'cstring',
  'decimal',
  'double precision',
  'float4',
  'float8',
  'int',
  'int2',
  'int4',
  'int8',
  'integer',
  'interval',
  'json',
  'jsonb',
  'name',
  'numeric',
  'oid',
  'real',
  'smallint',
  'text',
  'uuid',
  'varchar',
]);
/** The words a type's name of more than one goes on in (`double precision`, `time with time zone`). */
const GOES_ON: ReadonlySet<string> = new Set([
  'precision',
  'time',
  'varying',
  'with',
  'without',
  'zone',
]);
/** A token of a name: a word, unquoted and folded, or a quoted name. */
const NAMED = /^["_a-z\P{ASCII}]/u;
/** The words before a `(` that open no call's arguments: an operator's, a clause's. */
const NOT_CALLS: ReadonlySet<string> = new Set([
  'all',
  'and',
  'any',
  'as',
  'between',
  'by',
  'case',
  'distinct',
  'else',
  'exists',
  'from',
  'having',
  'ilike',
  'in',
  'is',
  'like',
  'not',
  'on',
  'or',
  'select',
  'some',
  'then',
  'when',
  'where',
]);
/** How many tokens a column's name is at most: a schema's, a table's, its own, and two points. */
const COLUMN = { tokens: 5 } as const;
/** A token of a number, or a value bound (`$1`). */
const VALUE = /^(?:\$\d+|\.?\d)/u;

/** Whether `piece`, a token, is a name. */
function isName(piece: string | undefined): boolean {
  return piece !== undefined && NAMED.test(piece);
}

/** The type named from `at` of `pieces`, and where it ends: its words, of no schema, its array's `[]`. */
function typeAt(
  pieces: readonly string[],
  at: number,
): { readonly name: string; readonly end: number } {
  let end = at;
  while (isName(pieces[end]) && pieces[end + 1] === '.') end += 2;
  const words: string[] = [];
  if (isName(pieces[end])) words.push(pieces[end] ?? '');
  end += 1;
  while (GOES_ON.has(pieces[end] ?? '')) {
    words.push(pieces[end] ?? '');
    end += 1;
  }
  if (pieces[end] === '(') {
    const close = pieces.indexOf(')', end);
    end = close === -1 ? pieces.length : close + 1;
  }
  while (pieces[end] === '[' && pieces[end + 1] === ']') end += 2;
  return { end, name: words.join(' ') };
}

/** Where the `(` that the `)` at `close` of `pieces` closes stands; -1 of none. */
function openingOf(pieces: readonly string[], close: number): number {
  let depth = 0;
  for (let at = close; at >= 0; at -= 1) {
    if (pieces[at] === ')') depth += 1;
    if (pieces[at] === '(') depth -= 1;
    if (depth === 0) return at;
  }
  return -1;
}

/** Whether `pieces`, an operand of a conversion, are a constant, a value bound or a column. */
function isPlain(pieces: readonly string[]): boolean {
  if (pieces.length === 1) {
    const [piece = ''] = pieces;
    return piece === "'" || VALUE.test(piece) || isName(piece);
  }
  // A column of its table or schema: `t.c`, `s.t.c`.
  const chain = pieces.length % 2 === 1 && pieces.length <= COLUMN.tokens;
  return chain && pieces.every((piece, at) => (at % 2 === 0 ? isName(piece) : piece === '.'));
}

/**
 * Whether `pieces`, an operand of a conversion, are certainly of no read of the clock: a constant,
 * a value bound or a column, in parentheses or not, converted again or not.
 */
function isCertain(pieces: readonly string[]): boolean {
  let inner = pieces;
  for (;;) {
    if (isPlain(inner)) return true;
    const last = inner.length - 1;
    if (inner[0] === '(' && openingOf(inner, last) === 0) {
      inner = inner.slice(1, last);
      continue;
    }
    // A conversion of a conversion: its operand is what decides, its own type judged as it stands.
    const cast = lastCastOf(inner);
    if (cast <= 0 || typeAt(inner, cast + 2).end !== inner.length) return false;
    inner = inner.slice(0, cast);
  }
}

/** Where the last `::` of `pieces` begins; -1 of none. */
function lastCastOf(pieces: readonly string[]): number {
  return pieces.findLastIndex((piece, at) => piece === ':' && pieces[at + 1] === ':');
}

/** The operand of the conversion whose `::` begins at `at` of `pieces`: none of a call's answer. */
function operandOf(pieces: readonly string[], at: number): readonly string[] | undefined {
  const before = at - 1;
  if (pieces[before] !== ')') return before < 0 ? undefined : pieces.slice(before, at);
  const open = openingOf(pieces, before);
  // A call's parentheses: what it answers is computed.
  if (open < 0) return undefined;
  const word = pieces[open - 1] ?? '';
  if (isName(word) && !NOT_CALLS.has(word)) return undefined;
  return pieces.slice(open, at);
}

/** Whether a `CAST(… AS …)` of `pieces` whose `(` stands at `open` converts as `castsClock` reads. */
function castCallReads(pieces: readonly string[], open: number): boolean {
  let depth = 0;
  for (let at = open + 1; at < pieces.length; at += 1) {
    const piece = pieces[at];
    if (piece === '(') {
      depth += 1;
    } else if (piece === ')') {
      depth -= 1;
    }
    if (depth < 0) return true;
    if (piece === 'as' && depth === 0) {
      return !SAFE.has(typeAt(pieces, at + 1).name) && !isCertain(pieces.slice(open + 1, at));
    }
  }
  return true;
}

/**
 * Whether `pieces`, the tokens of a statement or of an expression its plan writes back
 * (`sqlTokens`), convert to a type that may read the clock what is not certainly of no read.
 */
export function castsClock(pieces: readonly string[]): boolean {
  for (const [at, piece] of pieces.entries()) {
    if (piece === 'cast' && pieces[at + 1] === '(' && castCallReads(pieces, at + 1)) return true;
    if (piece !== ':' || pieces[at + 1] !== ':') continue;
    if (SAFE.has(typeAt(pieces, at + 2).name)) continue;
    const operand = operandOf(pieces, at);
    if (operand === undefined || !isCertain(operand)) return true;
  }
  return false;
}
