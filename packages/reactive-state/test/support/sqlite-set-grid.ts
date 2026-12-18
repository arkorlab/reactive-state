import { eq } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { BoundRow, Value } from '../../src/program.ts';
import { followDrizzle, followedDb } from '../../src/sql/index.ts';

/**
 * A `set` of a row in SQLite, over a grid: of each type a database may declare a column of, each
 * value it may hold there and each value a state may set, the row a `set` leaves is the row a
 * statement that writes whatever the row holds leaves — of the same type and the same bytes —
 * whether the `set` wrote it or found the value there. What serves Node, of a file in D1's shape,
 * and workerd, of its D1, alike: each binds a value and stores one as its own SQLite does.
 */

/** A D1 statement, as much of it as the grid runs. */
interface GridStatement {
  bind(...values: unknown[]): GridStatement;
  first(column: string): Promise<unknown>;
  run(): Promise<unknown>;
}

/** A D1 binding the grid's tables are made in. */
export interface GridBinding {
  prepare(sql: string): GridStatement;
  batch(statements: unknown[]): Promise<readonly unknown[]>;
}

/** What the grid found of one declared type. */
export interface GridResult {
  /** The cases whose row a `set` left otherwise than a write of whatever it holds leaves it. */
  readonly apart: readonly string[];
  /** The cases whose row a `set` left as it was: no statement of it ran the table's trigger. */
  readonly held: readonly string[];
  readonly cases: number;
}

/** One case: what the column holds, and the value a state of a schema of `kind` sets. */
interface GridCase {
  readonly name: string;
  readonly stored: string;
  readonly kind: 'boolean' | 'integer' | 'text';
  readonly value: Value;
}

/** The types a database declares the column of: each affinity of SQLite's, and a collation. */
export const DECLARED = [
  'INTEGER',
  'NUMERIC',
  'REAL',
  'TEXT',
  'TEXT COLLATE NOCASE',
  '',
  'BLOB',
] as const;
/**
 * Cases a `set` leaves the row as it was in, of each declared type: where the row holds the value
 * already, of a number bound as a real, which D1 and `node:sqlite` both bind every number as.
 */
export const HELD: Readonly<Record<(typeof DECLARED)[number], readonly string[]>> = {
  '': ['holding 1.0, set integer 1', 'holding \'a\', set text "a"'],
  BLOB: ['holding 1.0, set integer 1', 'holding \'a\', set text "a"'],
  INTEGER: ['holding 1, set integer 1', 'holding 0, set boolean false'],
  NUMERIC: ['holding 1, set integer 1', 'holding 0, set boolean false'],
  REAL: ['holding 1, set integer 1', 'holding 1.0, set boolean true'],
  TEXT: ['holding \'a\', set text "a"', 'holding \'\', set text ""'],
  'TEXT COLLATE NOCASE': ['holding \'A\', set text "A"', 'holding \'1.0\', set text "1.0"'],
};
/** What the column holds before the write, as SQL's literals: of each type SQLite stores. */
const STORED = [
  '1',
  '0',
  '1.0',
  '1.5',
  "'1'",
  "'1.0'",
  "'a'",
  "'A'",
  "''",
  "x'61'",
  'NULL',
  '9007199254740993',
] as const;
/** Each value a state may set of a column of each type a schema declares it of. */
const SET = {
  boolean: [true, false],
  integer: [1, 0, 2, Number.MAX_SAFE_INTEGER],
  text: ['1', '1.0', 'a', 'A', ''],
} as const;

const tables = {
  boolean: sqliteTable('grid', {
    id: text().primaryKey(),
    v: integer({ mode: 'boolean' }).notNull(),
  }),
  integer: sqliteTable('grid', { id: text().primaryKey(), v: integer().notNull() }),
  text: sqliteTable('grid', { id: text().primaryKey(), v: text().notNull() }),
};

/** Every case of the grid: each value stored, under each value set. */
function casesOf(): readonly GridCase[] {
  const kinds = Object.keys(SET) as readonly GridCase['kind'][];
  const cases: GridCase[] = [];
  for (const stored of STORED) {
    for (const kind of kinds) {
      const values: readonly Value[] = SET[kind];
      for (const value of values) {
        const name = `holding ${stored}, set ${kind} ${JSON.stringify(value)}`;
        cases.push({ kind, name, stored, value });
      }
    }
  }
  return cases;
}

/** The row `set` of the grid's table, as a state of the schema `table` binds its column. */
function rowOf(binding: GridBinding, table: (typeof tables)[GridCase['kind']]): BoundRow {
  const follow = followDrizzle({ grid: table });
  follow.client(binding);
  const { row } = followedDb(follow).grid.where(eq(table.id, 'set')).v;
  if (row === undefined) throw new Error('The reference names no row.');
  return row;
}

/** What `value` binds as, as Drizzle writes it: a boolean as `1` or `0`. */
function boundOf(value: Value): number | string {
  return typeof value === 'boolean' ? Number(value) : value;
}

/**
 * Runs the grid of a column the database declares `declared` through `binding`, whose tables
 * `grid` and `grid_audit` it makes anew.
 */
export async function setGrid(binding: GridBinding, declared: string): Promise<GridResult> {
  const apart: string[] = [];
  const held: string[] = [];
  const rows = {
    boolean: rowOf(binding, tables.boolean),
    integer: rowOf(binding, tables.integer),
    text: rowOf(binding, tables.text),
  };
  const first = async (sql: string): Promise<unknown> => binding.prepare(sql).first('v');
  /** What the row `id` holds, of its type and its bytes. */
  const typed = async (id: string): Promise<unknown> =>
    first(`SELECT typeof(v) || ':' || quote(v) AS v FROM grid WHERE id = '${id}'`);
  const batch = async (statements: readonly string[]): Promise<unknown> =>
    binding.batch(statements.map((statement) => binding.prepare(statement)));
  await batch([
    'DROP TABLE IF EXISTS grid',
    'DROP TABLE IF EXISTS grid_audit',
    `CREATE TABLE grid (id TEXT PRIMARY KEY NOT NULL, v ${declared})`,
    'CREATE TABLE grid_audit (id TEXT NOT NULL)',
    'CREATE TRIGGER grid_audited AFTER UPDATE ON grid BEGIN INSERT INTO grid_audit VALUES (NEW.id); END',
  ]);
  const cases = casesOf();
  for (const { kind, name, stored, value } of cases) {
    await batch([
      'DELETE FROM grid',
      'DELETE FROM grid_audit',
      `INSERT INTO grid VALUES ('set', ${stored}), ('written', ${stored})`,
    ]);
    const answered = await rows[kind].write('v', value);
    await binding.prepare("UPDATE grid SET v = ? WHERE id = 'written'").bind(boundOf(value)).run();
    const [set, written] = [await typed('set'), await typed('written')];
    if (answered !== 'written' || set !== written) {
      apart.push(`${name}: ${answered}, ${String(set)} beside ${String(written)}`);
    }
    const audited = await first("SELECT count(*) AS v FROM grid_audit WHERE id = 'set'");
    if (audited === 0) held.push(name);
  }
  return { apart, cases: cases.length, held };
}
