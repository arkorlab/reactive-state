import { pgTable, text as column } from 'drizzle-orm/pg-core';
import { sqliteTable, text as sqliteColumn } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';

import { followedTable } from '../src/server/followed-table.ts';
import { database, definitionOf, text } from '../src/server/schema.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { followInternals } from './support/follow-store.ts';

/**
 * A table read through a store is one a follow of the application's Drizzle schema declares
 * (`followed-table.ts`), which `database()` takes as the follow made it. What a follow's tables may
 * not be — a store's name that is none, a field's that is none — is refused where they are made.
 */

const tasks = pgTable('tasks', { id: column().primaryKey(), title: column().notNull() });
const cards = sqliteTable('cards', { id: sqliteColumn().primaryKey() });

/**
 * A store's name as a caller in JavaScript, or through `any`, may give one that is no text: each
 * converts to text that reads as a name.
 */
const NO_TEXT: readonly (readonly [string, unknown])[] = [
  ['a boolean', true],
  ['a number', NaN],
  ['a list of a name', ['store']],
  ['an object', { toString: () => 'store' }],
];

describe('a table read through a store', () => {
  it('is taken of database() as a follow declared it, its store named', () => {
    const { tables } = followInternals(followDrizzle({ tasks }, { store: 'web' }));
    const declared = definitionOf(database(tables)).tables;

    expect(declared.get('tasks')).toBe(tables['tasks']);
    expect(declared.get('tasks')?.external).toBe('web');
    expect(Object.isFrozen(declared.get('tasks'))).toBe(true);
    expect(Object.isFrozen(declared.get('tasks')?.fields)).toBe(true);
  });

  it('is taken of the database of follows under the name `transaction`, and refused under `session`', () => {
    // An export of the schema named as the database had a method of that name, which it has not.
    const db = followedDb(followDrizzle({ transaction: tasks }, { store: 'ledger' }));

    expect(definitionOf(db).tables.get('transaction')?.external).toBe('ledger');
    expect((db as unknown as Record<string, { where?: unknown }>)['transaction']?.where).toBeTypeOf(
      'function',
    );
    // The authority's own resource keeps its name.
    expect(() => followedDb(followDrizzle({ session: tasks }, { store: 'sessions' }))).toThrow(
      "database(): `session` is not a table's name: a letter, then letters, digits or _, and not `session`",
    );
  });
});

describe("a follow's tables", () => {
  it.each([
    ['PostgreSQL', { tasks }],
    ['D1', { cards }],
  ])('of %s refuse a store whose name is none', (_, schema) => {
    expect(() => followDrizzle(schema, { store: 'not-a-name' })).toThrow(
      "followDrizzle(): `not-a-name` is not a store's name: a letter, then letters, digits or _",
    );
  });

  it.each(NO_TEXT)('refuse a store whose name is %s, though it converts to one', (_, store) => {
    expect(() => followDrizzle({ tasks }, { store: store as string })).toThrow(
      "followDrizzle(): a store's name is text",
    );
  });

  it.each([
    ['PostgreSQL', { tasks }],
    ['D1', { cards }],
  ])('of %s are of the store `sql` where its name is `null`, as of none', (_, schema) => {
    const { storeName, tables } = followInternals(followDrizzle(schema, { store: null as never }));

    expect(storeName).toBe('sql');
    expect(Object.keys(tables)).toContain('reactive_state_schema_sql');
    expect(Object.values(tables).map((each) => each.external)).toStrictEqual(
      Object.values(tables).map(() => 'sql'),
    );
  });

  it.each(['id', '1st', 'with-dash', 'k_é', ''])(
    'refuse a field whose name is none, `%s`, where they are made',
    (name) => {
      expect(() => followedTable({ [name]: text() }, 'sql')).toThrow(
        `followDrizzle(): \`${name}\` is not a field's name: a letter, then letters, digits or _, and never \`id\``,
      );
    },
  );

  it('take a field of a key column, `k_<column>`, and of no field', () => {
    const keyed = followedTable({ k_id: text(), k_2: text() }, 'sql');

    expect(Object.keys(keyed.fields)).toStrictEqual(['k_id', 'k_2']);
    expect(followedTable({}, 'sql').fields).toStrictEqual({});
  });
});
