import type { Column } from 'drizzle-orm';
import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';

import type { RowWrite } from '../../program.ts';
import {
  boolean,
  type FieldDefinition,
  integer,
  type TableRows,
  text,
} from '../../server/schema.ts';
import { type Named, rowsOf, type RowUpdate, type RowValue } from '../rows.ts';
import { quoted } from './capture.ts';
import type { D1Binding } from './client.ts';
import type { SqliteKeyColumn } from './keys.ts';
import { saidBy } from './sent.ts';
import { sqliteKeyText } from './values.ts';

/**
 * A row of a table in D1, as its statements read and write it (`rows.ts`): by `?`s, as Drizzle
 * writes them, so that a read's condition is one the client follows (`where.ts`); its keys as the
 * log keeps their text. Each column is named by its table, as SQLite takes a quoted name of no
 * column for a string, and read by its place, as SQLite answers it by the name the database spells.
 * D1 answers no SQLSTATE: what it refuses is told by the text of its error —
 * `D1_ERROR: UNIQUE constraint failed: t.c: SQLITE_CONSTRAINT (extended: …)` — and an error of any
 * other text, or an error D1 keeps to itself (`internal error; reference = …`, of a deferred foreign
 * key), is a fault.
 *
 * A row holds a value already where a write of it would leave the row as it is: the column holds
 * the same type and the same bytes (`holding`). SQLite compares more loosely: an integer equals a
 * real of the same number, a column of text makes text of a number it is compared with, and a
 * collation of the column's (`NOCASE`) finds text of another case equal — each a value the row
 * does not hold, which is written.
 *
 * A `set` is one batch, which D1 runs as one transaction: the statement that writes a row of
 * another value, and a read of whether the row holds the value. The statement answered a row: it
 * wrote. Else the read answered none: no row is there. Else the row holds the value: it was left
 * as it is. Else it holds another value that the statement wrote not, which no other writer came
 * between: the database kept the row from the statement — a trigger's `RAISE(IGNORE)` — as it
 * keeps it from any write of it, which answers no row. Nothing is sent after the batch: what a
 * trigger does beside keeping the row is done once, and no write starts once the batch is sent.
 */

/** A key's value another row holds, of a primary key or a unique column set. */
const TAKEN = /\bUNIQUE constraint failed\b|\bSQLITE_CONSTRAINT_(?:PRIMARYKEY|UNIQUE)\b/u;
/** What SQLite refuses of a value: a constraint, a trigger's `RAISE`, a type a column holds not. */
const REFUSED = /\bSQLITE_CONSTRAINT\b|\bSQLITE_MISMATCH\b/u;

/** A statement of D1's, as much of it as a row's are run by: alone, or as one of a batch. */
interface D1Statement {
  readonly bind: (...values: unknown[]) => { readonly raw: () => Promise<unknown> };
}

/** The names a `set`'s two statements answer by: a batch's rows are read by their columns' names. */
const SET = { held: 'held', wrote: 'wrote' } as const;

/** What a write may put in `column`, of a type a state may hold; nothing of any other. */
function definitionOf(column: Column): FieldDefinition | undefined {
  switch (column.columnType) {
    case 'SQLiteBoolean': {
      return boolean();
    }
    case 'SQLiteInteger': {
      return integer();
    }
    case 'SQLiteText': {
      return text();
    }
    default: {
      return undefined;
    }
  }
}

/**
 * Whether `column` holds the value its three `?`s bind, each the same, exactly — never NULL, which
 * a condition would take for false: of a column that holds NULL, that it holds another value.
 * Equal, by no collation of the column's, and of one type. D1 binds every number as a real, and a
 * column of integers makes an integer of a whole one as it stores it: a real is also the integer
 * the column holds where the column would make that integer of it again — one of an integer's or
 * a number's affinity, which compares its integer with the integer's own text as two numbers. A
 * column of no declared type compares them as an integer and text, and would hold the real: its
 * integer is another value.
 */
function holding(column: string): string {
  const stored = `typeof(${column}) is 'integer' and typeof(?) is 'real' and ${column} is cast(${column} as text)`;
  return `(${column} collate binary is ? and (typeof(${column}) is typeof(?) or (${stored})))`;
}

/**
 * The rows D1 answered of one statement of a batch, each by its columns' names; a fault of an
 * answer of no rows, which a batch of two statements gives of neither.
 */
function rowsIn(answer: unknown): readonly Readonly<Record<string, unknown>>[] {
  const results: unknown =
    typeof answer === 'object' && answer !== null ? Reflect.get(answer, 'results') : undefined;
  if (!Array.isArray(results)) {
    throw new TypeError('D1 answered a statement of a batch with no rows of its own.');
  }
  return results as readonly Readonly<Record<string, unknown>>[];
}

/** `statement`, bound to `values`, of the binding `binding`: what runs alone, or in a batch. */
function bound(binding: D1Binding, statement: string, values: readonly unknown[]) {
  return (binding.prepare(statement) as D1Statement).bind(...values);
}

/** The log's image of the row `named` holds: each key among them, as the log keeps it. */
function imageOf(named: Named, keys: readonly SqliteKeyColumn[]): Readonly<Record<string, string>> {
  const image: Record<string, string> = {};
  for (const key of keys) {
    const held = named.has(key.column) ? sqliteKeyText(key.kind, named.get(key.column)) : undefined;
    if (held !== undefined) image[key.field] = held;
  }
  return Object.freeze(image);
}

/**
 * What a write that failed with `error` became, where sending it again would answer the same; a
 * fault of anything else, which the page sends again.
 */
function writeRefusedBy(error: unknown): RowWrite {
  const said = saidBy(error);
  if (TAKEN.test(said)) return 'taken';
  if (REFUSED.test(said)) return 'invalid';
  throw error;
}

/** The rows of `table`, of the keys `keys`, a state may bind, through what `connected` answers. */
export function sqliteRows(
  table: SQLiteTable,
  keys: readonly SqliteKeyColumn[],
  connected: () => D1Binding,
): TableRows<unknown> {
  const config = getTableConfig(table);
  const relation = quoted(config.name);
  const matching = (named: Named): string =>
    [...named.keys()].map((column) => `${relation}.${quoted(column)} = ?`).join(' and ');
  /** The rows D1 answers of `statement`, run with `values`: each by its columns' places. */
  const answered = async (statement: string, values: readonly unknown[]) => {
    const rows: unknown = await bound(connected(), statement, values).raw();
    return rows as readonly (readonly unknown[])[];
  };
  const read = async (named: Named, columns: readonly string[]) => {
    const list = columns.map((column) => `${relation}.${quoted(column)}`).join(', ');
    const statement = `select ${list} from ${relation} where ${matching(named)}`;
    const [row] = await answered(statement, [...named.values()]);
    return row && Object.fromEntries(columns.map((column, at) => [column, row[at]]));
  };
  /** Of a value it was to hold, of no collation of the column's, which may find another equal. */
  const write = async (named: Named, { column, held, value }: RowUpdate): Promise<RowWrite> => {
    const name = quoted(column);
    const guard = `${relation}.${name} collate binary = ?`;
    const statement = `update ${relation} set ${name} = ? where ${matching(named)} and ${guard} returning 1`;
    try {
      const rows = await answered(statement, [value, ...named.values(), held]);
      return rows.length > 0 ? 'written' : 'absent';
    } catch (error) {
      return writeRefusedBy(error);
    }
  };
  const set = async (named: Named, { column, value }: RowValue): Promise<RowWrite> => {
    const name = quoted(column);
    const held = holding(`${relation}.${name}`);
    const same = [value, value, value];
    const update = `update ${relation} set ${name} = ? where ${matching(named)} and not ${held} returning 1 as "${SET.wrote}"`;
    const select = `select ${held} as "${SET.held}" from ${relation} where ${matching(named)}`;
    const binding = connected();
    let answers: readonly unknown[];
    try {
      answers = await binding.batch([
        bound(binding, update, [value, ...named.values(), ...same]),
        bound(binding, select, [...same, ...named.values()]),
      ]);
    } catch (error) {
      return writeRefusedBy(error);
    }
    if (rowsIn(answers[0]).length > 0) return 'written';
    const [row] = rowsIn(answers[1]);
    // Of a row of another value the statement wrote not, in one transaction: kept from it.
    return row?.[SET.held] === 1 ? 'written' : 'absent';
  };
  return rowsOf(table, {
    definitionOf,
    imageOf: (named) => imageOf(named, keys),
    keys: config,
    read,
    set,
    write,
  });
}
