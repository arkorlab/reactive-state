import type { Column } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';

import type { RowWrite } from '../program.ts';
import { boolean, type FieldDefinition, integer, type TableRows, text } from '../server/schema.ts';
import { qualified, quoted } from './capture.ts';
import { codeOf } from './client-plans.ts';
import type { Queryable } from './digest.ts';
import type { KeyColumn } from './keys.ts';
import { keyDigest } from './reads.ts';
import { type Named, rowsOf, type RowUpdate, type RowValue } from './rows.ts';
import { valueText } from './values.ts';

/**
 * A row of a table in PostgreSQL or PGlite, as its statements read and write it (`rows.ts`): by
 * parameters of PostgreSQL's numbers, its values as the log keeps their digests, and what the
 * database refuses as its SQLSTATE says.
 *
 * A row holds a value already where a write of it would leave the row as it is: the text the
 * column's type writes of it is the value's, byte for byte (`exactly`). The column's own equality
 * is looser — a collation that is not deterministic, `citext`, a `numeric` of another scale — and
 * a UUID or a boolean spelled otherwise than PostgreSQL writes it is the same value of another
 * text: each is a value the row does not hold, which is written.
 *
 * A `set` is one statement: an `UPDATE` of a row of another value, in a `WITH`, and a read of the
 * row as the statement began — the two read one snapshot. No row: none is there. The `UPDATE`
 * wrote: written. The row held the value: it was left as it is. Else the row held another value
 * that the `UPDATE` wrote not: it waited for another writer's lock of the row, and found the row
 * gone or of this value once it had it, or the database kept the row from it — a trigger that
 * answers `NULL`, a policy. One read settles which: the row holds the value now, or the write
 * found no row to write, as a write of no row answers. Nothing that writes is sent after the
 * statement: what a trigger does beside keeping the row is done once.
 */

/** The columns' types a state may hold, as a value of JSON a page sends back the same. */
const INTEGERS = {
  PgInteger: { max: 2_147_483_647, min: -2_147_483_648 },
  PgSmallInt: { max: 32_767, min: -32_768 },
} as const;
/**
 * What the database says of a write, by SQLSTATE: of a unique key held twice, of a right or a policy
 * that refuses it, and of what the application's trigger raised; and the classes of what it refuses
 * of a value — its data, a constraint, a limit of what it can hold.
 */
const SQLSTATE = {
  classes: ['22', '23', '54'],
  data: '22',
  privilege: '42501',
  raised: 'P0001',
  unique: '23505',
} as const;

/** What a write may put in `column`, of a type a state may hold; nothing of any other. */
function definitionOf(column: Column): FieldDefinition | undefined {
  switch (column.columnType) {
    case 'PgBoolean': {
      return boolean();
    }
    case 'PgInteger':
    case 'PgSmallInt': {
      return integer(INTEGERS[column.columnType]);
    }
    case 'PgEnumColumn':
    case 'PgEnumObjectColumn':
    case 'PgText':
    case 'PgUUID':
    case 'PgVarchar': {
      return text();
    }
    default: {
      return undefined;
    }
  }
}

/** The log's image of the row `named` holds: each key among them, as the log keeps it. */
function imageOf(named: Named, keys: readonly KeyColumn[]): Readonly<Record<string, string>> {
  const image: Record<string, string> = {};
  for (const key of keys) {
    const written = named.has(key.column) ? valueText(key.kind, named.get(key.column)) : undefined;
    if (written !== undefined) image[key.field] = keyDigest(written);
  }
  return Object.freeze(image);
}

/** Whether `error` is the database's refusal of data, which no row of it could hold. */
function isOfData(error: unknown): boolean {
  return String(codeOf(error)).startsWith(SQLSTATE.data);
}

/**
 * What a write that failed with `error` became, where sending it again would answer the same; a
 * fault of anything else, which the page sends again.
 */
function writeRefusedBy(error: unknown): RowWrite {
  const code = String(codeOf(error));
  if (code === SQLSTATE.unique) return 'taken';
  if (code === SQLSTATE.privilege) return 'denied';
  if (code === SQLSTATE.raised || SQLSTATE.classes.some((kind) => code.startsWith(kind))) {
    return 'invalid';
  }
  throw error;
}

/**
 * `column` as a statement compares it exactly: the text its type's output writes of it, as the
 * change log's image reads a key (`capture.ts`) — by no cast, which an application may define of a
 * type of its own, an enum's to text, to write a value otherwise — of no collation, which may find
 * text of other bytes equal, and NULL of NULL, which is no text. Of a `boolean` column, its cast to
 * text, which is PostgreSQL's own: the output writes `t`, and a value is sent as `true`.
 */
function exactly(column: string, ofBoolean: boolean): string {
  const written = ofBoolean
    ? `${column}::pg_catalog.text`
    : `CASE WHEN ${column} IS NULL THEN NULL ELSE pg_catalog.format('%s', ${column}) END`;
  return `(${written}) COLLATE pg_catalog."C"`;
}

/** The condition `named` as a statement writes it, of the parameters from `$first` on. */
function matching(named: Named, first: number): string {
  const columns = [...named.keys()];
  return columns.map((column, at) => `${quoted(column)} = $${String(first + at)}`).join(' AND ');
}

/** The rows of `table`, of the keys `keys`, a state may bind, through what `connected` answers. */
export function postgresRows(
  table: PgTable,
  keys: readonly KeyColumn[],
  connected: () => Queryable,
): TableRows<unknown> {
  const config = getTableConfig(table);
  const relation = qualified({ name: config.name, schema: config.schema ?? 'public' });
  const booleans = new Set(
    config.columns.filter((each) => each.columnType === 'PgBoolean').map((each) => each.name),
  );
  /** The column `column` as a statement compares it exactly, of the type the schema says. */
  const exact = (column: string): string => exactly(quoted(column), booleans.has(column));
  const read = async (named: Named, columns: readonly string[]) => {
    const list = columns.map((column) => quoted(column)).join(', ');
    const statement = `SELECT ${list} FROM ${relation} WHERE ${matching(named, 1)}`;
    try {
      const { rows } = await connected().query(statement, [...named.values()]);
      return (rows as readonly (Readonly<Record<string, unknown>> | undefined)[])[0];
    } catch (error) {
      if (isOfData(error)) return;
      throw error;
    }
  };
  /**
   * Of a value it was to hold, exactly: which may find what another writer left equal to it by the
   * column's collation.
   */
  const write = async (named: Named, { column, held, value }: RowUpdate): Promise<RowWrite> => {
    const name = quoted(column);
    const values = [value, ...named.values(), String(held)];
    const guard = `${exact(column)} = $${String(values.length)}`;
    const statement = `UPDATE ${relation} SET ${name} = $1 WHERE ${matching(named, 2)} AND ${guard} RETURNING 1`;
    try {
      const { rows } = await connected().query(statement, values);
      return rows.length > 0 ? 'written' : 'absent';
    } catch (error) {
      // A condition's own value may be what the database refuses, of which there is no row.
      if (isOfData(error) && (await read(named, [column])) === undefined) return 'absent';
      return writeRefusedBy(error);
    }
  };
  /** Whether the row holds `value` of `column` exactly; nothing of no row. */
  const holds = async (named: Named, { column, value }: RowValue) => {
    const held = `${exact(column)} IS NOT DISTINCT FROM $${String(named.size + 1)}`;
    const statement = `SELECT ${held} AS "held" FROM ${relation} WHERE ${matching(named, 1)}`;
    try {
      const { rows } = await connected().query(statement, [...named.values(), String(value)]);
      const [row] = rows as readonly (Readonly<Record<string, unknown>> | undefined)[];
      return row === undefined ? undefined : row['held'] === true;
    } catch (error) {
      if (isOfData(error)) return;
      throw error;
    }
  };
  const set = async (named: Named, update: RowValue): Promise<RowWrite> => {
    const { column, value } = update;
    const values = [value, ...named.values(), String(value)];
    const sent = `$${String(values.length)}`;
    const condition = matching(named, 2);
    const wrote = `UPDATE ${relation} SET ${quoted(column)} = $1 WHERE ${condition} AND ${exact(column)} IS DISTINCT FROM ${sent} RETURNING 1`;
    const statement = `WITH "wrote" AS (${wrote}) SELECT EXISTS (SELECT 1 FROM "wrote") AS "wrote", ${exact(column)} IS NOT DISTINCT FROM ${sent} AS "held" FROM ${relation} WHERE ${condition}`;
    let row: Readonly<Record<string, unknown>> | undefined;
    try {
      const { rows } = await connected().query(statement, values);
      [row] = rows as readonly (Readonly<Record<string, unknown>> | undefined)[];
    } catch (error) {
      // A condition's own value may be what the database refuses, of which there is no row.
      if (isOfData(error) && (await read(named, [column])) === undefined) return 'absent';
      return writeRefusedBy(error);
    }
    if (row === undefined) return 'absent';
    if (row['wrote'] === true || row['held'] === true) return 'written';
    // Of another value as the statement began, and unwritten: one read of what the row holds now.
    return (await holds(named, update)) === true ? 'written' : 'absent';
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
