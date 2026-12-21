import { sql } from 'drizzle-orm';
import { check, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const projects = sqliteTable('projects', {
  id: text().primaryKey(),
  title: text().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const members = sqliteTable(
  'members',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    role: text({ enum: ['owner', 'editor', 'viewer'] }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.userId] })],
);

export const tasks = sqliteTable(
  'tasks',
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    done: integer({ mode: 'boolean' }).notNull().default(false),
    assigneeId: text('assignee_id'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  // A state bound to `title` writes it through no operation: what holds it to a length is here.
  (table) => [check('tasks_title_length', sql`length(${table.title}) <= 200`)],
);

export type Role = (typeof members.$inferSelect)['role'];
