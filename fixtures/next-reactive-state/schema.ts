import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * The application's tables (`@/schema`), of SQLite's, D1's: the counters, whose `count` the public
 * page shows to anyone; the to-dos; and who besides a record's owner may edit it (`editors`, by the
 * record's table and id, `counters-main`).
 *
 * Every id is text the application gives, the seed's. No column has a default that reads `crypto`
 * or the clock: every component that imports a table would be read as reading it, and none of them
 * shared. A state bound to a column writes it through no operation, so what holds a column is here:
 * a length is a CHECK, of `length()`, which counts code points, and the count's range a CHECK. A
 * render's read is followed by the columns a key or an index holds, and every read here names its
 * row by the table's primary key, so no table holds an index beside it.
 */

export const counters = sqliteTable(
  'counters',
  {
    id: text().primaryKey(),
    ownerId: text('owner_id').notNull(),
    title: text().notNull(),
    count: integer().notNull(),
  },
  (table) => {
    return [
      check('counters_owner_id_length', sql`length(${table.ownerId}) <= 64`),
      check('counters_title_length', sql`length(${table.title}) <= 200`),
      check('counters_count_range', sql`${table.count} BETWEEN -1000000 AND 1000000`),
    ];
  },
);

export const todos = sqliteTable(
  'todos',
  {
    id: text().primaryKey(),
    ownerId: text('owner_id').notNull(),
    title: text().notNull(),
    completed: integer({ mode: 'boolean' }).notNull(),
  },
  (table) => {
    return [
      check('todos_owner_id_length', sql`length(${table.ownerId}) <= 64`),
      check('todos_title_length', sql`length(${table.title}) <= 200`),
    ];
  },
);

export const editors = sqliteTable('editors', {
  id: text().primaryKey(),
  bob: integer({ mode: 'boolean' }).notNull(),
});
