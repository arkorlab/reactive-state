import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// V5 target, in D1: the same four tables as SQLite's. No globally public fields.
// Every id is text the application gives: the seed's, or a UUID an operation makes. No column has
// a default that reads `crypto` or the clock: every component that imports a table would be read
// as reading it, and none of them shared.
// A bound state writes its column through no operation, so what holds a column is here: a length
// is a CHECK (SQLite's `length()` counts code points), a range is a CHECK, a unique pair an index.
// A render's read is followed by the columns a key or an index holds. To-dos are listed and
// counted by their project, so `project_id` is indexed: a list is then followed by its project,
// not by the whole table.
export const projects = sqliteTable(
  'projects',
  {
    id: text().primaryKey(),
    ownerId: text('owner_id').notNull(),
    title: text().notNull(),
    published: integer({ mode: 'boolean' }).notNull(),
    internalNote: text('internal_note').notNull(),
  },
  table => [
    check('projects_owner_id_length', sql`length(${table.ownerId}) <= 64`),
    check('projects_title_length', sql`length(${table.title}) <= 200`),
    check('projects_internal_note_length', sql`length(${table.internalNote}) <= 2000`),
  ],
);

export const memberships = sqliteTable(
  'memberships',
  {
    id: text().primaryKey(),
    projectId: text('project_id').notNull(),
    userId: text('user_id').notNull(),
    canEdit: integer('can_edit', { mode: 'boolean' }).notNull(),
  },
  table => [
    uniqueIndex('memberships_project_user').on(table.projectId, table.userId),
    check('memberships_project_id_length', sql`length(${table.projectId}) <= 64`),
    check('memberships_user_id_length', sql`length(${table.userId}) <= 64`),
  ],
);

export const projectNotes = sqliteTable(
  'project_notes',
  {
    id: text().primaryKey(),
    projectId: text('project_id').notNull(),
    userId: text('user_id').notNull(),
    memo: text().notNull(),
  },
  table => [
    uniqueIndex('project_notes_project_user').on(table.projectId, table.userId),
    check('project_notes_project_id_length', sql`length(${table.projectId}) <= 64`),
    check('project_notes_user_id_length', sql`length(${table.userId}) <= 64`),
    check('project_notes_memo_length', sql`length(${table.memo}) <= 2000`),
  ],
);

export const todos = sqliteTable(
  'todos',
  {
    id: text().primaryKey(),
    projectId: text('project_id').notNull(),
    title: text().notNull(),
    completed: integer({ mode: 'boolean' }).notNull(),
    estimate: integer().notNull(),
  },
  table => [
    index('todos_project').on(table.projectId),
    check('todos_project_id_length', sql`length(${table.projectId}) <= 64`),
    check('todos_title_length', sql`length(${table.title}) <= 200`),
    check('todos_estimate_range', sql`${table.estimate} BETWEEN 0 AND 1000000`),
  ],
);
