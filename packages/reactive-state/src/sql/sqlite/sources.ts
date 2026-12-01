import type { SchemaEntry } from './bytecode.ts';
import { type Comparison, comparisonOf, type Edge, edgesOf, termsOf } from './closure.ts';
import type { Occurrence, StatementRead } from './scopes.ts';
import {
  BYTE_ORDER_MARK,
  folded,
  isChar,
  isWord,
  pastTable,
  runEnd,
  type Term,
  type Token,
} from './where.ts';

/**
 * What a statement read scope by scope (`scopes.ts`) reads of the database's tables, of what a plan's
 * batch says they are: each source of a table its bytecode opens, and the terms that restrict it. Its
 * tables are read whole where it names what is no table — a view reads tables its text does not name,
 * of rows no term of the text restricts — or opens one it names not; and every followed table is, of
 * a virtual table among them, whose reads no root page names, and which a function of JSON the text
 * names, left out of its bytecode, may stand beside in the count of what it opens.
 */

/** A table of a module of its own, whose rows no b-tree of it holds. */
const VIRTUAL_TABLE = /^\s*create\s+virtual\b/iu;
/** A table's SQL that may compare its columns otherwise than by their bytes. */
export const COLLATED = /\bcollate\b/iu;

/** A run of name characters, and the quotes SQLite may accept around a relation's name. */
const NAME_RUN = /[\w$\u{80}-\u{10FFFF}]+/uy;
const NAME_QUOTES = new Set(['"', "'", '[', '`']);

/** A token, and the name it could have if the SQL uses it as a relation. */
type CatalogToken = Token & { readonly catalogName?: string };

/** A quoted name or a string SQLite may accept as a name in a relation position. */
function quotedToken(sql: string, at: number, end: number, quote: string): CatalogToken {
  const text = sql.slice(at + 1, end - 1);
  const name = folded(quote === '[' ? text : text.split(quote.repeat(2)).join(quote));
  return quote === "'"
    ? { catalogName: name, kind: 'other', text: quote }
    : { catalogName: name, kind: 'name', text: name };
}

/** A statement's tokens for finding names and common table declarations, past comments. */
function* catalogTokens(sql: string): Generator<CatalogToken> {
  let at = 0;
  while (at < sql.length) {
    const end = runEnd(sql, at);
    if (end > at) {
      const quote = sql[at] ?? '';
      if (NAME_QUOTES.has(quote)) yield quotedToken(sql, at, end, quote);
      at = end;
      continue;
    }
    NAME_RUN.lastIndex = at;
    const [word] = NAME_RUN.exec(sql) ?? [];
    if (word !== undefined) {
      const name = folded(word);
      yield { catalogName: name, kind: 'word', text: name };
      at += word.length;
      continue;
    }
    const char = sql[at] ?? '';
    if (!/\s/u.test(char)) yield { kind: 'other', text: char };
    at += 1;
  }
}

/** Where a statement's top-level `WITH` declares its common tables, and their names. */
interface CommonTables {
  readonly declarations: ReadonlySet<number>;
  readonly names: ReadonlySet<string>;
}

/** The common tables of a top-level `WITH … SELECT` whose declarations are all read. */
function commonTables(tokens: readonly CatalogToken[]): CommonTables | undefined {
  if (!isWord(tokens[0], 'with')) return undefined;
  let at = isWord(tokens[1], 'recursive') ? 2 : 1;
  const declarations = new Set<number>();
  const names = new Set<string>();
  for (;;) {
    const past = pastTable(tokens, at);
    const name = tokens[at]?.catalogName;
    if (past === undefined || name === undefined) return undefined;
    declarations.add(at);
    names.add(name);
    if (!isChar(tokens[past], ',')) {
      return isWord(tokens[past], 'select') ? { declarations, names } : undefined;
    }
    at = past + 1;
  }
}

/** An unqualified source reference, without the parentheses of a table function. */
function unqualifiedSource(tokens: readonly CatalogToken[], at: number): boolean {
  const token = tokens[at];
  if (token?.kind !== 'word' && token?.kind !== 'name') return false;
  const previous = tokens[at - 1];
  const next = tokens[at + 1];
  return (
    (isWord(previous, 'from') || isWord(previous, 'join')) &&
    !isChar(next, '.') &&
    !isChar(next, '(')
  );
}

/** The catalog names the text may use, after excluding the common tables it resolves plainly. */
function catalogNamed(sql: string, catalog: ReadonlySet<string>): boolean {
  const tokens = [...catalogTokens(sql)];
  const ctes =
    sql.includes('\0') || sql.includes(BYTE_ORDER_MARK) || !sql.isWellFormed()
      ? undefined
      : commonTables(tokens);
  for (const [at, { catalogName }] of tokens.entries()) {
    if (catalogName === undefined || !catalog.has(catalogName)) continue;
    if (ctes?.declarations.has(at) === true) continue;
    if (ctes?.names.has(catalogName) === true && unqualifiedSource(tokens, at)) continue;
    return true;
  }
  return false;
}

/** Main schema rows and the temporary objects that may open a virtual cursor. */
export interface PlanCatalog {
  readonly main: readonly SchemaEntry[];
  readonly temporary: readonly SchemaEntry[];
}

/** Virtual tables and views of one schema, by the names SQLite compares. */
function virtualNames(schema: readonly SchemaEntry[]): Set<string> {
  return new Set(
    schema
      .filter((entry) => entry.type === 'view' || (entry.type === 'table' && entry.rootpage === 0))
      .map((entry) => folded(entry.name)),
  );
}

/**
 * Whether a statement may read a catalog virtual table, directly or through a view. Its plan
 * needs catalog evidence to attribute a virtual cursor to a JSON function. An explicit
 * main-schema relation is matched in that schema. Unresolved names are checked in both schemas.
 */
export function namesVirtualTable(
  sql: string,
  catalog: PlanCatalog,
  scoped: StatementRead | undefined,
): boolean {
  const mainNames = virtualNames(catalog.main);
  const temporaryNames = virtualNames(catalog.temporary);
  if (mainNames.size === 0 && temporaryNames.size === 0) return false;
  if (scoped !== undefined) {
    return (
      scoped.functions.some((name) => mainNames.has(name) || temporaryNames.has(name)) ||
      scoped.occurrences.some(({ main, table }) => {
        if (table === undefined) return false;
        const name = folded(table);
        return mainNames.has(name) || (!main && temporaryNames.has(name));
      })
    );
  }
  for (const name of temporaryNames) mainNames.add(name);
  return catalogNamed(sql, mainNames);
}

/** Each column's declared type, by the column's name. */
export type ColumnTypes = ReadonlyMap<string, string>;

/** What a plan's batch says of a statement read scope by scope. */
export interface PlanAnswers {
  /** Each table's columns, by the name the text gives it. */
  readonly columns: ReadonlyMap<string, ColumnTypes>;
  /** The tables the bytecode opens, by the schema's names. */
  readonly opened: ReadonlySet<string>;
  readonly schema: readonly SchemaEntry[];
  /** How many virtual tables the bytecode opens. */
  readonly virtuals: number;
}

/** A time a statement reads a table, by the schema's name, and what restricts its rows. */
export interface TableSource {
  readonly columns: ColumnTypes;
  readonly occurrence: Occurrence;
  readonly table: string;
  readonly terms: readonly Term[];
}

/** What a statement reads: every followed table, its own tables whole, or each by its sources. */
export type Sources =
  | { readonly kind: 'every' }
  | { readonly kind: 'whole' }
  | {
      readonly kind: 'sources';
      readonly sources: readonly TableSource[];
      /** The equalities between columns compared alike, which a candidate names a source's rows by. */
      readonly edges: readonly Edge[];
    };

/** The tables `read` names, once each, by a name of the text. */
export function tablesNamed(read: StatementRead | undefined): readonly string[] {
  if (read === undefined) return [];
  const named = new Set<string>();
  for (const { table } of read.occurrences) {
    if (table !== undefined) named.add(table);
  }
  return [...named];
}

/** The tables of `schema`, by their names as SQLite compares them. */
function tablesOf(schema: readonly SchemaEntry[]): ReadonlyMap<string, SchemaEntry> {
  const tables = new Map<string, SchemaEntry>();
  for (const entry of schema) {
    if (entry.type === 'table') tables.set(folded(entry.name), entry);
  }
  return tables;
}

/** The schema's names of what `sources` name, where each is a table with rows of its own. */
function plainTables(
  sources: readonly Occurrence[],
  tables: ReadonlyMap<string, SchemaEntry>,
): ReadonlySet<string> | undefined {
  const named = new Set<string>();
  for (const source of sources) {
    const entry = tables.get(folded(source.table ?? ''));
    if (entry === undefined || VIRTUAL_TABLE.test(entry.sql ?? '')) return undefined;
    named.add(entry.name);
  }
  return named;
}

/** What `read` reads, of what its plan's batch answered. */
export function sourcesOf(read: StatementRead, answers: PlanAnswers): Sources {
  const { columns, opened, schema, virtuals } = answers;
  const tables = tablesOf(schema);
  if (read.functions.some((name) => tables.has(name))) return { kind: 'every' };
  const named = read.occurrences.filter((each) => each.table !== undefined);
  const plain = plainTables(named, tables);
  const whole: Sources = { kind: virtuals > 0 ? 'every' : 'whole' };
  if (plain === undefined) return whole;
  for (const name of opened) {
    if (!plain.has(name)) return whole;
  }
  const entryOf = (of: Occurrence) => tables.get(folded(of.table ?? ''));
  const typesOf = (of: Occurrence): ColumnTypes => columns.get(of.table ?? '') ?? new Map();
  const comparison: Comparison = ({ column, occurrence }) => {
    const collated = COLLATED.test(entryOf(occurrence)?.sql ?? '');
    return comparisonOf(typesOf(occurrence).get(column), collated);
  };
  const terms = termsOf(read, comparison);
  const sources = named.flatMap((source) => {
    const table = entryOf(source)?.name;
    // A source the bytecode opens not is SQLite's left join left out: the schema's digest holds it.
    if (table === undefined || !opened.has(table)) return [];
    return [
      { columns: typesOf(source), occurrence: source, table, terms: terms.get(source) ?? [] },
    ];
  });
  return { edges: edgesOf(read, comparison), kind: 'sources', sources };
}
