# Database: Drizzle, PostgreSQL and D1

Your records live in your own database, declared by your own [Drizzle](https://orm.drizzle.team/)
schema. Your code reads and writes them with Drizzle as usual; the authority follows their changes
and renders again whatever read a table that changed.

| Schema of   | Where it runs                                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL  | the server `DATABASE_URL` names, through a `pg.Pool`; without it, [PGlite](https://pglite.dev/) in the process, in `.data/pglite` |
| SQLite (D1) | the D1 your deployment publishes to its Function, or a Worker's D1 binding; locally, a file in D1's shape, `.data/d1.sqlite`      |

```prompt title="Set up my database for reactive-state with Drizzle"
You are working in my Next.js app that uses reactive-state. Put the data of my feature in my own
Drizzle schema, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/drizzle.md

Rules:
- Ask me first whether the schema is PostgreSQL or SQLite (D1), unless the repository already shows
  it (drizzle.config.ts, an existing schema, a wrangler config).
- Declare the tables in `src/schema.ts`, and `src/db.ts` as the guide shows. Keep every length and
  range limit as a database constraint (`CHECK`): a state's write passes through no operation.
- Bind a state to a column with `db.<table>.where(...)`, as the guide describes. The component's
  server part checks the permission, and runs again for every write.
- Write each server operation with `orm`, and check the permission with a read before its first write.
- Generate migrations with drizzle-kit into `drizzle/`, and put the first records in `src/seed.ts`.

Run `pnpm exec reactive dev`, check that the pages update live in two tabs, and report each file you
changed or added.
```

## Install

```sh
pnpm add drizzle-orm
pnpm add pg                    # for a PostgreSQL server
pnpm add @electric-sql/pglite  # for PostgreSQL in the process, in development
pnpm add -D drizzle-kit
```

`drizzle-orm`, `pg` and `@electric-sql/pglite` are optional peers of `@arkorlab/reactive-state`:
install those your schema needs. A PostgreSQL server must be version 16 or later.

## Declare `@/db` in one call

`reactiveDb(schema, options?)` from `@arkorlab/reactive-state/db` opens the database for the schema's
dialect and answers what your code reads and writes with (`orm`) and what the authority is given
(`db`):

```ts title="src/schema.ts"
import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const projects = pgTable('projects', {
  id: text().primaryKey(),
  title: text().notNull(),
});

export const members = pgTable(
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

export const tasks = pgTable(
  'tasks',
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    done: boolean().notNull().default(false),
  },
  // A state bound to `title` writes it through no operation: what holds it to a length is here.
  (table) => [check('tasks_title_length', sql`char_length(${table.title}) <= 200`)],
);

export type Role = (typeof members.$inferSelect)['role'];
```

```ts title="src/db.ts"
import { reactiveDb } from '@arkorlab/reactive-state/db';

import * as schema from '@/schema';

export const { db, orm } = await reactiveDb(schema);
```

A schema of SQLite's tables (`drizzle-orm/sqlite-core`) is D1's, and `orm` is then Drizzle's D1
database; `src/db.ts` stays the same line. Every table the schema exports is followed, so a new
table needs nothing but to be exported from `src/schema.ts`. A schema of both dialects is refused.

What `reactiveDb` opens:

- **PostgreSQL schema on Node**: `DATABASE_URL`'s server through a `pg.Pool`. Where `DATABASE_URL`
  is unset or empty, PGlite in this process, kept in `.data/pglite` (or the directory `PGLITE_DIR`
  names). One process at a time may open it.
- **SQLite schema on Node**: the D1 the deployment publishes to its Function, or locally a file in
  D1's shape, `.data/d1.sqlite` (or the file `D1_FILE` names).
- **SQLite schema in a Worker** (the `workerd` export condition): the Worker's D1 binding, its only
  one or the one `options.binding` names, looked up when the first statement runs.

`options` takes `store` (the name of the change store, `sql` unless given), `namespace` (the
PostgreSQL schema that holds the change log, `reactive_state` unless given) and `binding` (the D1
binding to use, where a Worker has several). The package README has the rest, for
[PostgreSQL](../../packages/reactive-state/README.md#drizzle-tables-in-postgresql) and for
[D1](../../packages/reactive-state/README.md#drizzle-tables-in-d1).

### The pieces, by hand

A host that opens its own connections makes the same database from `@arkorlab/reactive-state/drizzle`.
`followDrizzle(schema)` declares every table of the schema as followed; `follow.client(connection)`
wraps your connection so that each statement a render runs notes the tables it read; and
`followedDb(follow)` is the database the authority is given. Such a host makes the change log
(`follow.captureSql()`) and prunes it itself: see
[A database of follows](../../packages/reactive-state/README.md#a-database-of-follows).

## The change log

Each followed table gets triggers that log every statement that changed it, in a log the authority
reads: a schema of its own in PostgreSQL, `_rs_changes` in D1. The log tells of any writer, so a
change made from `psql`, a script or another service reaches the pages at the authority's next read
of the log, within about a second. A database of `reactiveDb` makes the log and the triggers as the
authority starts.

A production role need not be allowed to make them. Where it is not, it reads the log an operator
made, and says so: run the statements of `followDrizzle(schema).captureSql()` as the role that owns
the tables, after each migration, and grant the application's role `USAGE` on the log's schema and
`SELECT` on its tables. A table without its triggers fails the start, since no change of it would
reach a page.

## Reading in a component

Read with your own Drizzle in a server part, a permission helper or a shared child, as any server
code does. A render only reads: a statement that writes or locks rows, or a text of more than one
statement, is the render's fault.

```tsx title="src/reactive/task-list.reactive.tsx"
import { asc, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export default async function TaskList({ projectId }: { projectId: string }) {
  await requireRole(projectId);
  const rows = await orm
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.title));
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.id}>{row.title}</li>
      ))}
    </ul>
  );
}
```

```ts title="src/permissions.ts"
import { forbidden, requireUser } from '@arkorlab/reactive-state/server';
import { and, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { members, type Role } from '@/schema';

const RANK: Readonly<Record<Role, number>> = { viewer: 0, editor: 1, owner: 2 };

/** The signed-in user's role in the project, at least `least`; refused otherwise. */
export async function requireRole(projectId: string, least: Role = 'viewer') {
  const user = await requireUser();
  const [member] = await orm
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.projectId, projectId), eq(members.userId, user.id)));
  if (member === undefined || RANK[member.role] < RANK[least]) forbidden();
  return { user, role: member.role };
}
```

The authority notes the tables each statement read, and the rows its conditions name by the table's
keys: primary, foreign and unique keys, indexed columns, booleans and enums. A logged change renders
the component again where it touches such a row. A statement whose rows another condition names (an
`OR`, a range, a subquery's value) is rendered again for every change of its table.

## Bind a row to a state

A state binds one column of one row, which a condition names:

```tsx title="src/reactive/task-title.reactive.tsx"
import { useReactiveState } from '@arkorlab/reactive-state';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export default async function TaskTitle({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}) {
  await requireRole(projectId, 'editor');
  const row = db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));

  const [done, setDone] = useReactiveState(row.done);
  const [title, setTitle] = useReactiveState(row.title);

  return (
    <>
      <input
        type="checkbox"
        aria-label="Done"
        checked={done}
        onChange={(event) => setDone(event.currentTarget.checked)}
      />
      <input
        aria-label="Title"
        maxLength={200}
        value={title}
        onChange={(event) => setTitle(event.currentTarget.value)}
      />
    </>
  );
}
```

`requireRole` runs again for every write, so an access taken away stops the next write.

- **The condition** is `eq`s on the table's own columns, alone or under `and`, that hold a primary
  key, a unique column or constraint, or a unique index whole. Any other `eq` in it (`projectId`
  above) is held on every read and every write as well, as a tenant's would be. An `or`, a range, a
  column of another table or a value of `null` is a fault.
- **The column** is `NOT NULL` and of a type a state holds: in PostgreSQL `text`, `varchar`, an
  enum, `uuid`, `integer`, `smallint` or `boolean`; in D1 `text`, `text({ enum })`, `integer()` and
  `integer({ mode: 'boolean' })`. Text is held to 2,000 UTF-16 units, besides the database's own
  constraints.
- **The write** is one `UPDATE` of the row through your own connection, under the whole condition.
  It passes through no operation, so what holds a column to a length or a range is the database's:
  declare it as a `CHECK`.

When the database does not take the write, the page drops the pending value and
`useReactiveStatus().error` says why:

| Code               | Status | Why                                                          |
| ------------------ | ------ | ------------------------------------------------------------ |
| `NOT_FOUND`        | 404    | no row is there, or none still holds what the condition asks |
| `UNIQUE_VIOLATION` | 409    | another row holds that value of a unique key                 |
| `INVALID_VALUE`    | 422    | the database refuses the value (a CHECK, a type)             |
| `FORBIDDEN`        | 403    | a privilege or a policy of the database refuses the write    |
| `ROW_CHANGED`      | 409    | a computed update found the row changed three times running  |
| `TARGET_CHANGED`   | 409    | the component now binds another row than the page sent       |

See [Binding a row](../../packages/reactive-state/README.md#binding-a-row) for every rule.

A state may also start from a list your server part read, `useReactiveState(rows)`: it follows the
rows until the page sets it, as `TaskFilter` does in `fixtures/next-reactive-drizzle`.

## Writing

`db` writes nothing: your own code does, with `orm`, in a server operation. What an operation writes
as one is Drizzle's: a transaction in PostgreSQL (`orm.transaction`), and in D1 a batch
(`orm.batch([...])`), which D1 runs as one transaction, as it holds none that an operation's code
runs in.

```ts title="src/actions/tasks.ts"
'use server';

import { and, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export async function addTask(projectId: string, form: FormData): Promise<void> {
  await requireRole(projectId, 'editor');
  const title = form.get('title');
  if (typeof title !== 'string' || title.trim() === '' || title.length > 200) {
    throw new RangeError('title must be 1 to 200 characters');
  }
  await orm.insert(tasks).values({ projectId, title: title.trim() });
}

export async function deleteTask(projectId: string, taskId: string): Promise<void> {
  await requireRole(projectId, 'editor');
  await orm.delete(tasks).where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
}
```

Check the permission with a read **before** the first statement that may write, as `requireRole`
does, and put the row's own conditions (`projectId` above) in the statement's `WHERE`. Once a
statement may have landed, what the operation throws is a failure (500 `OPERATION_FAILED`), not a
refusal. To refuse after a write in PostgreSQL, throw inside `orm.transaction`: a rolled-back
transaction is refused as before. See
[Running a server operation](../../packages/reactive-state/README.md#running-a-server-operation).

The page shows what an operation changed because the route renders again once it has run: nothing in
the operation sends an event or invalidates a cache.

## Migrations and first records

The Node authority (`reactive dev` runs it, and so can you) does this each time it starts, before it
serves:

1. for a database of `reactiveDb`, runs Drizzle's migrations from `drizzle/` at your project's root,
   where `drizzle/meta/_journal.json` says there are any (generate them with `drizzle-kit generate`);
2. then runs the export `seed` of `src/seed.ts`, where there is one.

```ts title="src/seed.ts"
import { orm } from '@/db';
import { members, projects, tasks } from '@/schema';

export async function seed(): Promise<void> {
  await orm.transaction(async (tx) => {
    await tx.insert(projects).values({ id: 'launch', title: 'Launch' });
    await tx.insert(members).values({ projectId: 'launch', userId: 'alice', role: 'owner' });
    await tx.insert(tasks).values({ projectId: 'launch', title: 'Write the announcement' });
  });
}
```

The seed of a `reactiveDb` runs once for the database, which notes it, so it may be a plain insert.
Write it in a transaction: one that fails runs again at the next start. To start again from nothing,
delete `.data/`.

A host that starts the authority itself runs the migrations first, with `migrate(db, folder)` from
`@arkorlab/reactive-state/db`. On Cloudflare, a Worker neither migrates nor seeds: run
`wrangler d1 migrations apply` from your deploy, with `migrations_dir = "drizzle"` in your wrangler
config's D1 binding, so it reads the folder drizzle-kit writes.

## D1 specifics

- A D1 write answers its own changes, not the rows the log's triggers wrote beside them. `orm` of
  `reactiveDb` writes through `ownChanges(binding)` already; a Worker of your own that writes
  followed tables wraps its binding the same way, from the light
  `@arkorlab/reactive-state/own-changes` entry.
- The authority's Durable Object prunes the log from its alarm. A host that prunes it over its own
  connection calls `pruneChanges(executor, before)` from `@arkorlab/reactive-state/d1` (or
  `/cloudflare`), with a `D1Executor` and a cutoff in epoch milliseconds:
  `await pruneChanges(d1Executor(env.DB), Date.now() - 3_600_000)`.
- D1 answers no SQLSTATE, so what a write refuses is told apart by the text of D1's error:
  `UNIQUE constraint failed` is `UNIQUE_VIOLATION`, any other constraint `INVALID_VALUE`. D1 holds no
  roles, so no write of it is `FORBIDDEN`.
- A deployment's authority is a Durable Object: see [Deployment](deployment.md).
