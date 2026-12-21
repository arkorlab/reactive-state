import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { eq } from 'drizzle-orm';
import { boolean, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { BoundRow, FieldRef, Value } from '../src/program.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';

/**
 * A `set` of a row in PostgreSQL, over a grid: of each type a database may hold a column of —
 * those a state binds, an enum whose cast to text is the application's own, and those a schema
 * calls text, a whole number or a boolean of a column the database holds otherwise — each value it
 * may hold there, NULL among them, and each value a state may set, the row a `set` leaves is the
 * row a statement that writes whatever the row holds leaves, of the same type and the same bytes,
 * whether the `set` wrote it or found the value there. A value such a statement fails of, a `set`
 * is not answered as written of.
 */

const OWNER = '11111111-1111-4111-8111-111111111111';
const LETTERED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
/** Each column of the grid: its type in the database, and what it holds before a write. */
const COLUMNS = {
  c_boolean: ['boolean', ['true', 'false']],
  c_char: ['char(4)', ["'a'", "'A'", "'ab'", "'1'"]],
  c_citext: ['citext', ["'a'", "'A'", "'1.0'"]],
  c_enum: ['mood', ["'a'", "'A'"]],
  c_float: ['float8', ['1', '1.5', '0', "'-0'"]],
  c_folded: ['text COLLATE folded', ["'a'", "'A'", "''", "'ab  '"]],
  c_integer: ['integer', ['1', '0', '-1']],
  c_numeric: ['numeric', ['1', '1.0', '1.00', '0', '1.5']],
  c_scaled: ['numeric(6,2)', ['1', '0']],
  c_smallint: ['smallint', ['1', '0']],
  c_text: ['text', ["'a'", "'A'", "'1'", "'1.0'", "''", "'ab  '", "'true'", 'NULL']],
  c_uuid: ['uuid', [`'${OWNER}'`, `'${LETTERED}'`]],
  c_varchar: ['varchar(4)', ["'a'", "'A'", "'ab  '", "'1'"]],
} as const;
type ColumnName = keyof typeof COLUMNS;
const NAMES = Object.keys(COLUMNS) as readonly ColumnName[];
/** Each value a state may set of a column of each type a schema declares it of. */
const SET: readonly (readonly ['boolean' | 'integer' | 'text', readonly Value[]])[] = [
  ['boolean', [true, false]],
  ['integer', [1, 0, -1]],
  [
    'text',
    [
      'a',
      'A',
      '1',
      '1.0',
      '1.00',
      '',
      'ab',
      'ab  ',
      'true',
      't',
      OWNER,
      OWNER.replaceAll('-', ''),
      LETTERED,
      LETTERED.toUpperCase(),
    ],
  ],
];
/** Cases a `set` leaves the row as it was in: where the column's text is the value's. */
const HELD = [
  'c_boolean holding true, set boolean true',
  'c_char holding \'ab\', set text "ab  "',
  'c_enum holding \'A\', set text "A"',
  'c_citext holding \'A\', set text "A"',
  'c_enum holding \'a\', set text "a"',
  'c_float holding 1, set integer 1',
  'c_folded holding \'a\', set text "a"',
  'c_integer holding -1, set integer -1',
  'c_numeric holding 1.0, set text "1.0"',
  'c_numeric holding 1, set integer 1',
  'c_scaled holding 1, set text "1.00"',
  'c_smallint holding 0, set integer 0',
  'c_text holding \'ab  \', set text "ab  "',
  `c_uuid holding '${LETTERED}', set text "${LETTERED}"`,
  'c_varchar holding \'ab  \', set text "ab  "',
];
/** A PGlite of thirteen columns, and a write of each of them a case: a while under load. */
const GRID_TIMEOUT_MS = 120_000;

const columnsOf = <C>(column: () => C) =>
  Object.fromEntries(NAMES.map((name) => [name, column()])) as Record<ColumnName, C>;
const tables = {
  boolean: pgTable('grid', { id: text().primaryKey(), ...columnsOf(() => boolean().notNull()) }),
  integer: pgTable('grid', { id: text().primaryKey(), ...columnsOf(() => integer().notNull()) }),
  text: pgTable('grid', { id: text().primaryKey(), ...columnsOf(() => text().notNull()) }),
};

/** A PGlite of the grid's table, an audit of each update of a row of it, and its two rows. */
async function opened(): Promise<PGlite> {
  const pg = await PGlite.create({ extensions: { citext } });
  onTestFinished(async () => {
    await pg.close();
  });
  const declared = NAMES.map((name) => `${name} ${COLUMNS[name][0]}`).join(', ');
  await pg.exec(`
    CREATE EXTENSION citext;
    CREATE COLLATION folded (provider = icu, locale = '@colStrength=secondary', deterministic = false);
    CREATE TYPE mood AS ENUM ('a', 'A', 'b');
    CREATE FUNCTION mood_text(m mood) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(format('%s', m)) $$;
    CREATE CAST (mood AS text) WITH FUNCTION mood_text(mood);
    CREATE TABLE grid (id text PRIMARY KEY, ${declared});
    CREATE TABLE grid_audit (id text NOT NULL);
    CREATE FUNCTION audited() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO grid_audit VALUES (NEW.id);
        RETURN NEW;
      END
    $$;
    CREATE TRIGGER grid_audited AFTER UPDATE ON grid FOR EACH ROW EXECUTE FUNCTION audited();
    INSERT INTO grid (id) VALUES ('set'), ('written');
  `);
  return pg;
}

/** The row `set` of the grid's table, as a state of the schema `table` binds its columns. */
function rowOf(pg: PGlite, table: (typeof tables)[keyof typeof tables]): BoundRow {
  const follow = followDrizzle({ grid: table });
  follow.client(pg);
  const references: Readonly<Record<string, FieldRef>> = followedDb(follow).grid.where(
    eq(table.id, 'set'),
  );
  const row = references['c_text']?.row;
  if (row === undefined) throw new Error('The reference names no row.');
  return row;
}

/** What became of `writing`: what it answered, or that it failed. */
async function outcomeOf(writing: () => Promise<unknown>): Promise<unknown> {
  try {
    return await writing();
  } catch {
    return 'failed';
  }
}

/** One case: what a column holds, and the value a state of a schema of `kind` sets. */
interface GridCase {
  readonly name: string;
  readonly column: ColumnName;
  readonly stored: string;
  readonly kind: keyof typeof tables;
  readonly value: Value;
}

/** The cases of `column`: each value it may hold, under each value set. */
function casesOf(column: ColumnName): readonly GridCase[] {
  const cases: GridCase[] = [];
  const [, held] = COLUMNS[column];
  for (const stored of held) {
    for (const [kind, values] of SET) {
      for (const value of values) {
        const name = `${column} holding ${stored}, set ${kind} ${JSON.stringify(value)}`;
        cases.push({ column, kind, name, stored, value });
      }
    }
  }
  return cases;
}

/**
 * What a row holds of `column`, of its type and its bytes: text as it is padded, a number of its
 * scale.
 */
async function imageOf(pg: PGlite, column: ColumnName, id: string): Promise<string | undefined> {
  const { rows } = await pg.query<{ image: string }>(
    `SELECT to_jsonb(${column})::text AS image FROM grid WHERE id = $1`,
    [id],
  );
  return rows[0]?.image;
}

/**
 * Runs one case: a `set` of the row `set`, beside a write of whatever the row `written` holds.
 * Whether the two agree — of a write that failed, a `set` that wrote nothing and says so; of one
 * made, the same row — and whether the `set` left its row as it was.
 */
async function ran(pg: PGlite, row: BoundRow, { column, stored, value }: GridCase) {
  await pg.exec(`UPDATE grid SET ${column} = ${stored}; DELETE FROM grid_audit;`);
  const before = await imageOf(pg, column, 'set');
  const answered = await outcomeOf(async () => row.write(column, value));
  const written = await outcomeOf(async () =>
    pg.query(`UPDATE grid SET ${column} = $1 WHERE id = 'written'`, [value]),
  );
  const [set, other] = [await imageOf(pg, column, 'set'), await imageOf(pg, column, 'written')];
  const agreed =
    written === 'failed'
      ? answered !== 'written' && set === before
      : answered === 'written' && set === other;
  const { rows: audited } = await pg.query("SELECT 1 FROM grid_audit WHERE id = 'set'");
  return {
    agreed,
    held: answered === 'written' && audited.length === 0,
    said: `${String(answered)}, ${String(set)} beside ${String(other)}`,
  };
}

describe('a `set` of a row in PostgreSQL, of each value a column may hold', () => {
  it(
    'leaves what a write of whatever the row holds leaves, and finds no value that write would change',
    async () => {
      const pg = await opened();
      const rows = {
        boolean: rowOf(pg, tables.boolean),
        integer: rowOf(pg, tables.integer),
        text: rowOf(pg, tables.text),
      };
      const apart: string[] = [];
      const held: string[] = [];
      const cases = NAMES.flatMap((column) => casesOf(column));
      for (const each of cases) {
        const outcome = await ran(pg, rows[each.kind], each);
        if (!outcome.agreed) apart.push(`${each.name}: ${outcome.said}`);
        if (outcome.held) held.push(each.name);
      }

      expect(apart).toStrictEqual([]);
      expect(cases.length).toBeGreaterThan(800);
      // And it does leave rows as they are: of each case named, no statement wrote the row.
      expect(held).toStrictEqual(expect.arrayContaining(HELD));
    },
    GRID_TIMEOUT_MS,
  );
});
