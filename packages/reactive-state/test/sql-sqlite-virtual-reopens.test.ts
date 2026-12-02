import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import { type Evaluation, evaluate, type TableRead } from '../src/server/context.ts';
import { followDrizzle } from '../src/sql/index.ts';
import { bytecodeReads, type Instruction } from '../src/sql/sqlite/bytecode.ts';
import { localD1 } from '../src/sql/sqlite/local-d1.ts';
import { statementRead } from '../src/sql/sqlite/scopes.ts';
import { namesVirtualTable } from '../src/sql/sqlite/sources.ts';

/**
 * A virtual table is one table however many times a statement opens it: SQLite names the table's
 * own object in each `VOpen`, so a function of JSON that a statement reads twice (a `WITH` it
 * uses twice) opens it twice, and is no unknown read for it. Of a text no plan says the tables of
 * by its words, the render every visitor shares stays so where each virtual table the plan opens
 * is one of the functions the words call; one more — an FTS table, one a view holds — is a read
 * no plan says, and makes the render the request's.
 */

const cards = sqliteTable('cards', { id: text().primaryKey(), title: text().notNull() });
const schema = { cards };

/** A schema of one table, whose root page 5 the bytecode opens. */
const SCHEMA = [
  { name: 'cards', rootpage: 5, sql: null, tableName: 'cards', type: 'table' },
] as const;

/** The program of a statement that reads `cards` and opens the virtual tables `opens` names. */
function program(opens: readonly (string | undefined)[]): readonly Instruction[] {
  return [
    ...opens.map((p4, at) => ({ opcode: 'VOpen', p1: at, p2: 0, p3: 0, p4 })),
    { opcode: 'OpenRead', p1: 9, p2: 5, p3: 0 },
    { opcode: 'Transaction', p1: 0, p2: 0, p3: 5 },
    { opcode: 'Halt', p1: 0, p2: 0, p3: 0 },
  ];
}

/** What a render every visitor shares noted of a statement: of the request, and of the tables. */
interface Noted {
  readonly bound: readonly string[];
  readonly read: readonly string[];
}

/**
 * Runs `statement` in a render every visitor shares, over a database of the card `c1` and an FTS5
 * table of its title, and answers what the render noted.
 */
async function shared(
  statement: (orm: ReturnType<typeof drizzle<typeof schema>>) => unknown,
): Promise<Noted> {
  const follow = followDrizzle(schema, { store: 'cards' });
  const local = localD1(':memory:');
  onTestFinished(() => {
    local.close();
  });
  const created = [
    'CREATE TABLE cards (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)',
    "CREATE VIRTUAL TABLE cards_fts USING fts5(title, content='cards', content_rowid='rowid')",
    'CREATE VIEW listed_cards AS SELECT id, title FROM cards',
    ...follow.captureSql(),
  ];
  await local.batch(created.map((each) => local.prepare(each)));
  await local.batch([
    local.prepare("INSERT INTO cards VALUES ('c1', 'First')"),
    local.prepare('INSERT INTO cards_fts (rowid, title) SELECT rowid, title FROM cards'),
  ]);
  const orm = drizzle(follow.client(local) as never, { schema });
  const bound: string[] = [];
  const reads: TableRead[] = [];
  const evaluation = {
    readTables: async (taken: () => Promise<readonly TableRead[]>) => {
      reads.push(...(await taken()));
    },
    shared: {
      boundToRequest: (what: string) => {
        bound.push(what);
      },
    },
  } as unknown as Evaluation;
  await evaluate(evaluation, async () => {
    await statement(orm);
  });
  return { bound, read: reads.map((each) => each.table) };
}

const IDS = '["c1"]';

describe('the virtual tables a statement opens, counted by table', () => {
  it('counts a table once however often its cursor is opened', () => {
    expect(bytecodeReads(program(['vtab:A1', 'vtab:A1', 'vtab:B2']), SCHEMA)).toStrictEqual({
      kind: 'reads',
      tables: new Set(['cards']),
      virtuals: 2,
    });
  });

  it('counts each open of a table the bytecode does not name', () => {
    expect(bytecodeReads(program([undefined, undefined, 'plain', 'plain']), SCHEMA)).toStrictEqual({
      kind: 'reads',
      tables: new Set(['cards']),
      virtuals: 4,
    });
  });

  it('is every visitor’s of a function of JSON a `WITH` reads twice', async () => {
    const noted = await shared((orm) => {
      return orm.all(
        sql`with "j" as (select "value" as "v" from json_each(${IDS})) select "title" from "cards" /* cards_fts is a separate index */ where "id" in (select "v" from "j") and "id" in (select "v" from "j")`,
      );
    });

    expect(noted.bound).toStrictEqual([]);
    expect(noted.read).toContain('cards');
  });

  it('shares a JSON CTE whose name also names a catalog virtual table', async () => {
    const noted = await shared((orm) => {
      return orm.all(
        sql`with "cards_fts" as (select "value" from json_each(${IDS}))
          select "title" from "cards" where "id" in (select "value" from /* the CTE */ "cards_fts")`,
      );
    });

    expect(noted.bound).toStrictEqual([]);
    expect(noted.read).toContain('cards');
  });

  it('keeps a qualified catalog search request-bound despite the CTE name', async () => {
    const noted = await shared((orm) => {
      return orm.all(
        sql`with "cards_fts" as (select "value" from json_each(${IDS}))
          select f.rowid from main."cards_fts" as f where f.title match ${'First'}`,
      );
    });

    expect(noted.bound).toHaveLength(1);
    expect(noted.read).toContain('cards');
  });

  it('is every visitor’s of two calls of the same function in a text read plainly', async () => {
    const noted = await shared((orm) => {
      return orm.all(
        sql`select "title" from "cards" where "id" in (select "value" from json_each(${IDS})) or "id" in (select "value" from json_each(${IDS}))`,
      );
    });

    expect(noted.bound).toStrictEqual([]);
  });

  it('is the request’s where an FTS table is opened beside a function opened twice', async () => {
    const noted = await shared((orm) => {
      return orm.all(
        sql`with "j" as (select "value" as "v" from json_each(${IDS})) select "rowid" from "cards_fts" where "cards_fts" match ${'First'} and ("rowid" in (select "rowid" from "cards" where "id" in (select "v" from "j")) or "rowid" in (select "rowid" from "cards" where "id" in (select "v" from "j")))`,
      );
    });

    expect(noted.bound).toHaveLength(1);
  });

  it('notes the FTS dependency when SQLite leaves out a JSON left join', async () => {
    const noted = await shared((orm) => {
      return orm.all(
        sql`select distinct f.rowid from cards_fts as f left join json_each(${IDS}) as j on j.value = f.rowid where f.title match ${'First'}
          union all select "rowid" from "cards_fts" where "title" match ${'Second'}`,
      );
    });

    expect(noted.bound).toHaveLength(1);
    expect(noted.read).toContain('cards');
  });

  it('notes the FTS dependency when a JSON CTE is unused', async () => {
    const noted = await shared((orm) => {
      return orm.all(
        sql`with "j" as (select "value" from json_each(${IDS})) select "rowid" from "cards_fts" where "cards_fts" match ${'First'}`,
      );
    });

    expect(noted.bound).toHaveLength(1);
    expect(noted.read).toContain('cards');
  });

  it.each([
    'select "value" from json_each(?)',
    'with json_each as (select 1) select "value" from json_each(?)',
  ])('treats a catalog table function name as ambiguous in %s', (statement) => {
    const catalog = [
      ...SCHEMA,
      { name: 'json_each', rootpage: 0, sql: null, tableName: 'json_each', type: 'table' },
    ];

    expect(
      namesVirtualTable(statement, { main: catalog, temporary: [] }, statementRead(statement)),
    ).toBe(true);
  });

  it.each([
    'select "listed_cards"."title" from "listed_cards" join json_each(?) "items" on "listed_cards"."id" = "items"."value"',
    'with "cards_fts" as (select "value" from json_each(?)) select "title" from "listed_cards" where "id" in (select "value" from "cards_fts")',
  ])('treats a view as a possible source of a virtual cursor in %s', (statement) => {
    const catalog = [
      ...SCHEMA,
      { name: 'listed_cards', rootpage: 0, sql: null, tableName: 'listed_cards', type: 'view' },
      { name: 'cards_fts', rootpage: 0, sql: null, tableName: 'cards_fts', type: 'table' },
    ];

    expect(
      namesVirtualTable(statement, { main: catalog, temporary: [] }, statementRead(statement)),
    ).toBe(true);
  });

  it.each([
    ['select title from main.cards', false],
    ['select title from cards', true],
    ['select title from temp.cards', true],
  ] as const)(
    'checks the temporary catalog by relation qualification in %s',
    (statement, named) => {
      const temporary = [
        { name: 'cards', rootpage: 0, sql: null, tableName: 'cards', type: 'view' },
      ];
      const shape = statementRead(statement, 'catalog');

      expect(namesVirtualTable(statement, { main: SCHEMA, temporary }, shape)).toBe(named);
    },
  );

  it('is the request’s where one FTS table is opened twice, and no function is called', async () => {
    const noted = await shared((orm) => {
      return orm.all(
        sql`select "rowid" from "cards_fts" where "cards_fts" match ${'First'} union all select "rowid" from "cards_fts" where "cards_fts" match ${'First'}`,
      );
    });

    expect(noted.bound).toHaveLength(1);
  });
});
