import { identifierOf, type QuotedRun, quotedRuns, sqlTokens, type StringSyntax } from './lex.ts';

/** The query context changes that a text can make directly, outside its quoted literal values. */
const CONTEXT_COMMANDS = new Set(['abort', 'commit', 'discard', 'end', 'reset', 'rollback', 'set']);

/**
 * Whether the `SET` at `at` sets a transaction's options (`SET TRANSACTION READ ONLY`), which no
 * plan reads: not a setting of that prefix (`SET transaction.name = 1`).
 */
function setsTransaction(tokens: readonly string[], at: number): boolean {
  return tokens[at] === 'set' && tokens[at + 1] === 'transaction' && tokens[at + 2] !== '.';
}

/**
 * Whether SQL changes the session or transaction context that a cached plan was asked under.
 * Unknown string syntax and Unicode-escaped identifiers are conservative mutations. The latter
 * can spell `set_config` without its name appearing in the text.
 */
export function changesContext(sql: string, conforming: boolean): boolean {
  const tokens = sqlTokens(sql, conforming);
  if (tokens === undefined) return true;
  return tokens.some((token, at) => {
    return (
      token === '`' ||
      ((at === 0 || tokens[at - 1] === ';') &&
        CONTEXT_COMMANDS.has(token) &&
        !setsTransaction(tokens, at)) ||
      (identifierOf(token) === 'set_config' && tokens[at + 1] === '(')
    );
  });
}

/** The commands that change a session's settings. */
const SESSION_COMMANDS = new Set(['discard', 'reset', 'set']);

/**
 * Whether the `SET` at `at` sets what holds for the transaction alone and no plan reads: its
 * constraints' deferral (`SET CONSTRAINTS ALL DEFERRED`), not a setting of that prefix
 * (`SET constraints.name = 1`).
 */
function setsConstraints(tokens: readonly string[], at: number): boolean {
  return tokens[at] === 'set' && tokens[at + 1] === 'constraints' && tokens[at + 2] !== '.';
}

/** What the code of a `DO` block may do of the settings of the session (`readBody`). */
interface Block {
  /** A setting that stays beyond the transaction: `SET`, `RESET`, `DISCARD`, `set_config(…, false)`. */
  readonly beyond: boolean;
  /** A setting of the transaction alone: `SET LOCAL`, `set_config(…, true)`. */
  readonly local: boolean;
  /** A statement it builds at run time (`EXECUTE`), which may be any of them. */
  readonly dynamic: boolean;
  /** Code no reading reads: a body in a single-quoted string, or one the lexer cannot read. */
  readonly unread: boolean;
}

const NO_BLOCK: Block = { beyond: false, dynamic: false, local: false, unread: false };
const UNREAD_BLOCK: Block = { ...NO_BLOCK, unread: true };

/** The two readings of the code of a block, as one that may do what either does. */
function joined(first: Block, second: Block): Block {
  return {
    beyond: first.beyond || second.beyond,
    dynamic: first.dynamic || second.dynamic,
    local: first.local || second.local,
    unread: first.unread || second.unread,
  };
}

const SQL_STARTS: ReadonlySet<string> = new Set([';']);

/** What a statement of a `DO` block's code may follow: the words that open one in PL/pgSQL. */
const BODY_STARTS: ReadonlySet<string> = new Set([';', 'begin', 'else', 'loop', 'then']);

/** A query supplied to FOR … IN, OPEN … FOR or RETURN QUERY may itself be dynamic. */
function acceptsDynamicQuery(tokens: readonly string[], at: number): boolean {
  const before = tokens[at - 1];
  return before === 'in' || before === 'for' || (before === 'query' && tokens[at - 2] === 'return');
}

/**
 * What the code of a `DO` block, `body`, does of the settings at a statement of its own (`SET`,
 * `RESET`, `DISCARD`) or by `set_config`, read as outside a block: not `UPDATE … SET`.
 */
function readBody(body: string, conforming: StringSyntax): Block {
  const tokens = settingsTokens(body, conforming, BODY_STARTS);
  if (tokens === undefined) return UNREAD_BLOCK;
  let block = NO_BLOCK;
  for (const [at, token] of tokens.entries()) {
    const starts = at === 0 || BODY_STARTS.has(tokens[at - 1] ?? '');
    const configures = identifierOf(token) === 'set_config' && tokens[at + 1] === '(';
    const sets =
      starts &&
      SESSION_COMMANDS.has(token) &&
      !setsTransaction(tokens, at) &&
      !setsConstraints(tokens, at);
    // Ordinary SQL may also use this word as a table or column name, or in a trigger definition.
    if (token === 'execute' && (starts || acceptsDynamicQuery(tokens, at))) {
      block = { ...block, dynamic: true };
    } else if (configures && setsForTransaction(tokens, at + 1)) {
      block = { ...block, local: true };
    } else if (token === '`' || configures || (sets && !setsLocal(tokens, at))) {
      block = { ...block, beyond: true };
    } else if (sets) {
      block = { ...block, local: true };
    }
  }
  return block;
}

/** A word that may be the `DO` of a statement: what a text with none is spared the reading of. */
const DO_WORD = /\bdo\b/iu;

/**
 * The statement each `'` of `tokens` stands in, by the index of its first token, and whether it
 * names a language (`LANGUAGE 'plpgsql'`): the order of the strings `quotedRuns` hands back.
 */
function quotesIn(
  tokens: readonly string[],
): readonly { readonly language: boolean; readonly start: number }[] {
  const quotes: { language: boolean; start: number }[] = [];
  let start = 0;
  for (const [at, word] of tokens.entries()) {
    if (at === 0 || tokens[at - 1] === ';') start = at;
    if (word === "'") quotes.push({ language: tokens[at - 1] === 'language', start });
  }
  return quotes;
}

/** The initial classification of a DO statement's language. String literals are read with its body. */
function blockLanguage(tokens: readonly string[], start: number): Block {
  for (let at = start + 1; at < tokens.length && tokens[at] !== ';'; at += 1) {
    if (tokens[at] !== 'language') continue;
    const name = tokens[at + 1];
    if (name !== "'" && identifierOf(name) !== 'plpgsql') return UNREAD_BLOCK;
  }
  return NO_BLOCK;
}

/** The part of a DO statement supplied as a string, either its language name or its body. */
function blockString(run: QuotedRun | undefined, language: boolean, syntax: StringSyntax): Block {
  if (language) return run?.text === 'plpgsql' ? NO_BLOCK : UNREAD_BLOCK;
  return run?.dollar === true ? readBody(run.text, syntax) : UNREAD_BLOCK;
}

/**
 * What each `DO` statement of `sql`, read as `tokens` in the string syntax `syntax`, does of the
 * settings, by the index of its first token. A dollar-quoted body is a string to the lexer, which
 * `quotedRuns` hands back in the order the `'` of the tokens stand for it; the strings of a
 * statement are its code, but for the name of its language, and a code that is a string of
 * its own (`DO '…'`) is not read.
 */
function blocksOf(
  sql: string,
  syntax: StringSyntax,
  tokens: readonly string[],
): ReadonlyMap<number, Block> {
  const blocks = new Map<number, Block>();
  if (!DO_WORD.test(sql)) return blocks;
  for (const [at, word] of tokens.entries()) {
    if (word === 'do' && (at === 0 || tokens[at - 1] === ';')) {
      blocks.set(at, blockLanguage(tokens, at));
    }
  }
  const runs = quotedRuns(sql, syntax) ?? [];
  const quotes = quotesIn(tokens);
  // A count of strings that is not the tokens' says the text is not read as it was written.
  const aligned = quotes.length === runs.length;
  for (const [index, { language, start }] of quotes.entries()) {
    const block = blocks.get(start);
    if (block === undefined || block.unread) continue;
    const run = aligned ? runs[index] : undefined;
    blocks.set(start, joined(block, blockString(run, language, syntax)));
  }
  return blocks;
}

/**
 * Whether a block may change a setting the pool must refuse on one connection of many: one it
 * sets, or one it may, by a statement it builds as it runs or code that is not read.
 */
function changesBlock(block: Block): boolean {
  return block.beyond || block.local || block.dynamic || block.unread;
}

/** Whether a block may leave a setting beyond the transaction, which closes a connection. */
function leavesBlock(block: Block): boolean {
  return block.beyond || block.dynamic || block.unread;
}

/** Whether a block may set one for the transaction, which a render through it is refused. */
function holdsBlock(block: Block): boolean {
  return block.local || block.dynamic || block.unread;
}

/** Whether `tokens` change a setting of the session (`changesSession`). */
function changesIn(tokens: readonly string[]): boolean {
  return tokens.some((token, at) => {
    return (
      token === '`' ||
      ((at === 0 || tokens[at - 1] === ';') &&
        SESSION_COMMANDS.has(token) &&
        !setsTransaction(tokens, at) &&
        !setsConstraints(tokens, at)) ||
      (identifierOf(token) === 'set_config' && tokens[at + 1] === '(')
    );
  });
}

/**
 * Whether SQL changes the settings of the session it runs on: of a pool, one connection of many,
 * which the others and the store would not share. A Unicode-escaped identifier may spell `set_config`
 * as `changesContext` says. With an unknown string syntax, both settings must find the same quote boundaries.
 * A text that cannot be read may change one and is refused: what is let run
 * on a pool's connection may be given to the next to take it, which the text cannot say it leaves
 * as it was. A checked-out connection runs such a text and is closed as it is given back. The code
 * of a `DO` block is read for a statement that changes one (`readBody`), and a block whose code is
 * a string of its own (`DO '…'`), or that builds a statement as it runs (`EXECUTE`), is not read to
 * its end, and refused; what a function of the database's, named by a text, does is not seen.
 */
export function changesSession(sql: string, conforming: boolean): boolean {
  const syntax = conforming ? true : 'matching';
  const tokens = settingsTokens(sql, syntax);
  if (tokens === undefined || changesIn(tokens)) return true;
  for (const block of blocksOf(sql, syntax, tokens).values()) {
    if (changesBlock(block)) return true;
  }
  return false;
}

/**
 * Whether the `SET` at `at` sets for the transaction alone (`SET LOCAL x = 1`): not a setting of
 * that prefix (`SET local.theme = 'dark'`), which stays.
 */
function setsLocal(tokens: readonly string[], at: number): boolean {
  return tokens[at] === 'set' && tokens[at + 1] === 'local' && tokens[at + 2] !== '.';
}

/**
 * Whether the call of `set_config` whose parentheses open at `open` of `tokens` sets its setting
 * for the transaction alone: its third argument is the word `true`, as nothing else is known to be.
 */
function setsForTransaction(tokens: readonly string[], open: number): boolean {
  let depth = 0;
  for (let at = open; at < tokens.length; at += 1) {
    if (tokens[at] === '(') depth += 1;
    if (tokens[at] === ')') depth -= 1;
    if (depth === 0) return tokens[at - 2] === ',' && tokens[at - 1] === 'true';
  }
  return false;
}

/** Whether `tokens` change a setting beyond the transaction (`leavesSession`). */
function leavesIn(tokens: readonly string[]): boolean {
  return tokens.some((token, at) => {
    return (
      token === '`' ||
      ((at === 0 || tokens[at - 1] === ';') &&
        SESSION_COMMANDS.has(token) &&
        !setsTransaction(tokens, at) &&
        !setsConstraints(tokens, at) &&
        !setsLocal(tokens, at)) ||
      (identifierOf(token) === 'set_config' &&
        tokens[at + 1] === '(' &&
        !setsForTransaction(tokens, at + 1))
    );
  });
}

/**
 * Whether SQL changes the settings of the session beyond the transaction it runs in, which stay
 * with the connection after it: any change `changesSession` says but those of `SET LOCAL` and of
 * `set_config(…, true)`, which end with the transaction. A third argument of `set_config` that is
 * not the word `true` is read as a session's. With an unknown string syntax, both readings must agree
 * on quote boundaries. An unreadable text may change one, as a connection
 * that is closed as it is given back loses nothing but its reconnection. The code of a `DO` block
 * is read as `changesSession` reads it, and a statement it builds at run time (`EXECUTE`), or code
 * no reading reads, may too.
 */
export function leavesSession(sql: string, conforming: boolean): boolean {
  const syntax = conforming ? true : 'matching';
  const tokens = settingsTokens(sql, syntax);
  if (tokens === undefined || leavesIn(tokens)) return true;
  for (const block of blocksOf(sql, syntax, tokens).values()) {
    if (leavesBlock(block)) return true;
  }
  return false;
}

/** Whether the statement starting at `at` declares a SQL routine, which may have an atomic body. */
function declaresRoutine(tokens: readonly string[], at: number): boolean {
  if (tokens[at] !== 'create') return false;
  let kindAt = at + 1;
  if (tokens[kindAt] === 'or' && tokens[kindAt + 1] === 'replace') kindAt += 2;
  const kind = tokens[kindAt];
  return kind === 'function' || kind === 'procedure';
}

/**
 * The end of the routine declaration starting at `from`, past any statement separators inside
 * SQL-standard atomic bodies. An unclosed body has no known end.
 */
function routineEnd(tokens: readonly string[], from: number): number | undefined {
  let start = from;
  let parentheses = 0;
  let bodies = 0;
  for (let at = from; at < tokens.length; at += 1) {
    const word = tokens[at];
    if (word === '(') parentheses += 1;
    else if (word === ')') parentheses -= 1;
    else if (
      word === 'begin' &&
      parentheses === 0 &&
      tokens[at + 1] === 'atomic' &&
      declaresRoutine(tokens, start)
    ) {
      bodies += 1;
      start = at + 2;
    } else if (word === ';') {
      if (bodies === 0) return at;
      start = at + 1;
    } else if (at === start && word === 'end' && bodies > 0) {
      bodies -= 1;
    }
  }
  return bodies === 0 ? tokens.length : undefined;
}

/** Keep quote placeholders aligned with the original strings that `blocksOf` reads. */
function omitDeclaration(tokens: string[], start: number, end: number): void {
  for (let at = start; at < end; at += 1) {
    if (tokens[at] !== "'") tokens[at] = '';
  }
}

/** Routine declarations store their bodies and parameter defaults for a later call. */
function settingsTokens(
  sql: string,
  syntax: StringSyntax,
  statementStarts: ReadonlySet<string> = SQL_STARTS,
): readonly string[] | undefined {
  const tokens = sqlTokens(sql, syntax);
  if (tokens === undefined) return undefined;
  let commands: string[] | undefined;
  let start = tokens.indexOf('create');
  while (start !== -1) {
    let next = start + 1;
    const before = tokens[start - 1];
    if ((before === undefined || statementStarts.has(before)) && declaresRoutine(tokens, start)) {
      const end = routineEnd(tokens, start);
      if (end === undefined) break;
      commands ??= [...tokens];
      omitDeclaration(commands, start, end);
      next = end + 1;
    }
    start = tokens.indexOf('create', next);
  }
  return commands ?? tokens;
}

/** The words a statement that ends the transaction under way begins with. */
const TRANSACTION_ENDS = new Set(['abort', 'commit', 'end', 'rollback']);

/**
 * Whether the statement whose first word is at `at` of `tokens` ends the transaction under way: a
 * `COMMIT`, `END`, `ABORT` or `ROLLBACK`, with its options (`AND CHAIN`, `WORK`) — not a rollback to
 * a savepoint, which leaves the settings made before it, nor of a prepared transaction, another's.
 */
function endsTransactionAt(tokens: readonly string[], at: number): boolean {
  if (!TRANSACTION_ENDS.has(tokens[at] ?? '')) return false;
  const next = tokens[at + 1];
  const after = next === 'work' || next === 'transaction' ? tokens[at + 2] : next;
  return after !== 'prepared' && (after !== 'to' || tokens[at] !== 'rollback');
}

/**
 * Whether the settings a transaction holds for itself (`SET LOCAL`, `set_config(…, true)`) are held
 * after `tokens`, as `before` them: `sent`, while they go and where they stop short — one set stays,
 * and the end of the transaction is not told, for a statement that fails before it never ran it —
 * and `ran`, once every statement did, in the order the text has them.
 */
function scopedOver(
  tokens: readonly string[],
  before: boolean,
  blocks: ReadonlyMap<number, Block>,
): Scoped {
  let ran = before;
  let sent = before;
  for (const [at, token] of tokens.entries()) {
    const opens = at === 0 || tokens[at - 1] === ';';
    const block = opens ? blocks.get(at) : undefined;
    if (opens && endsTransactionAt(tokens, at)) {
      ran = false;
    } else if (
      (opens && setsLocal(tokens, at)) ||
      (identifierOf(token) === 'set_config' &&
        tokens[at + 1] === '(' &&
        setsForTransaction(tokens, at + 1)) ||
      (block !== undefined && holdsBlock(block))
    ) {
      ran = true;
      sent = true;
    }
  }
  return { ran, sent };
}

/** What a text does of the settings a transaction holds for itself (`scopedAfter`). */
export interface Scoped {
  /** Whether they are held while the text goes, or after a statement of it fails. */
  readonly sent: boolean;
  /** Whether they are held once every statement of it ran. */
  readonly ran: boolean;
}

/**
 * What `sql`, a text of a connection's, does of the settings a transaction holds for itself
 * (`SET LOCAL`, `set_config(…, true)`) where they `before` it were: set by a statement of it, let
 * go of where a statement of it ends the transaction, whichever way it is written (`COMMIT;`,
 * `END`, `COMMIT AND CHAIN`), in the order the text has them. Let go of only where the text ran to
 * its end (`ran`): while it goes, or where it fails part-way, the transaction may be as it was
 * (`sent`), and holds what it held. With an unknown string syntax, both readings must agree on quote boundaries.
 * An unreadable text may set a local setting, as a render
 * through the connection is refused only while its transaction is open. A `DO` block sets them
 * where its code does, or may: by `SET LOCAL`, `set_config(…, true)`, a statement built at run time
 * or code no reading reads.
 */
export function scopedAfter(sql: string, conforming: boolean, before: boolean): Scoped {
  const syntax = conforming ? true : 'matching';
  const tokens = settingsTokens(sql, syntax);
  return tokens === undefined
    ? { ran: true, sent: true }
    : scopedOver(tokens, before, blocksOf(sql, syntax, tokens));
}

/**
 * Whether the end of a transaction that begins at `at` of `tokens` starts another at once
 * (`COMMIT AND CHAIN`), with its options before it (`WORK`, `TRANSACTION`).
 */
function chainsAt(tokens: readonly string[], at: number): boolean {
  const next = tokens[at + 1];
  const from = at + (next === 'work' || next === 'transaction' ? 2 : 1);
  return tokens[from] === 'and' && tokens[from + 1] === 'chain';
}

/**
 * Whether `tokens`, a text's, leave a transaction open: one opened (`BEGIN`, `START TRANSACTION`)
 * that no later statement of it ends, or ends and chains to another.
 */
function opensIn(tokens: readonly string[]): boolean {
  let open = false;
  for (const [at, token] of tokens.entries()) {
    if (at !== 0 && tokens[at - 1] !== ';') continue;
    if (token === 'begin' || (token === 'start' && tokens[at + 1] === 'transaction')) open = true;
    else if (endsTransactionAt(tokens, at)) open &&= chainsAt(tokens, at);
  }
  return open;
}

/**
 * Whether SQL leaves a transaction open on the connection it runs on: of a pool, one that is given
 * to the next to take it, who would write into a transaction no one commits. A text that opens one
 * and ends it (`BEGIN; …; COMMIT`) leaves none, one that chains (`COMMIT AND CHAIN`) leaves another
 * open. A text with uncertain quote boundaries
 * is for `changesSession` to refuse.
 */
export function leavesTransactionOpen(sql: string, conforming: boolean): boolean {
  const tokens = settingsTokens(sql, conforming ? true : 'matching');
  return tokens !== undefined && opensIn(tokens);
}

/** A temporary table's row type, which ordinary staging-table DDL intentionally does not follow. */
export interface TemporaryRowType {
  readonly name: string;
  readonly schema: string;
  readonly visible: boolean;
}

/**
 * Whether a text names one of the temporary row types. Any occurrence of a visible name is
 * conservative: PostgreSQL also takes a type's name before a literal, without CAST or `::`.
 * A qualified name of another schema is not the temporary type. A literal's contents name none.
 */
export function namesTemporaryRowType(
  sql: string,
  types: readonly TemporaryRowType[],
  conforming: boolean,
): boolean {
  if (types.length === 0) return false;
  const tokens = sqlTokens(sql, conforming);
  if (tokens === undefined || tokens.includes('`')) return true;
  for (const at of tokens.keys()) {
    const name = identifierOf(tokens[at]);
    if (name === undefined || tokens[at + 1] === '.') continue;
    const qualified = tokens[at - 1] === '.';
    const schema = qualified ? identifierOf(tokens[at - 2]) : undefined;
    if (
      types.some((type) => {
        return (
          type.name === name &&
          (qualified ? schema === 'pg_temp' || schema === type.schema : type.visible)
        );
      })
    )
      return true;
  }
  return false;
}
