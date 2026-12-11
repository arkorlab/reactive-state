# Drizzle, PostgreSQL and D1

Instead of tables the authority keeps, your records can live in your own database, declared by your
own [Drizzle](https://orm.drizzle.team/) schema. Your code reads and writes them with Drizzle as
usual; the authority follows their changes and renders again what read a changed table.

| Schema of   | Where it runs                                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL  | the server `DATABASE_URL` names, through a `pg.Pool`; without it, [PGlite](https://pglite.dev/) in the process, in `.data/pglite` |
| SQLite (D1) | the D1 your deployment publishes to its Function, or a Worker's D1 binding; locally, a file in D1's shape, `.data/d1.sqlite`      |

```prompt title="Move my reactive-state tables to my Drizzle schema"
You are working in my Next.js app that uses reactive-state with tables the authority keeps
(`database()` in src/db.ts). Move them to my own Drizzle schema, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/drizzle.md

Rules:
- Ask me first whether the schema is PostgreSQL or SQLite (D1), unless the repository already shows
  it (drizzle.config.ts, an existing schema, a wrangler config).
- Keep every field's limits as database constraints (CHECK for lengths and ranges, a unique index
  for each `unique` group), as the guide shows.
- Rewrite each state binding from `db.<table>.ref(id).<field>` to `db.<table>.where(eq(<table>.id, id)).<column>`.
- Rewrite each server operation's writes as single statements whose WHERE clause holds the
  permission, as the guide's "Writing" section shows. Do not rely on `db.transaction` for these tables.
- Generate migrations with drizzle-kit into `drizzle/`, and move the seed to `src/seed.ts`.

Run `pnpm exec reactive dev`, check that the pages still update live in two tabs, and report each
file you changed and each permission check you moved into a WHERE clause.
```

## Install

```sh
pnpm add drizzle-orm
pnpm add pg                    # for a PostgreSQL server
pnpm add @electric-sql/pglite  # for PostgreSQL in the process, in development
pnpm add -D drizzle-kit
```

All three are optional peers of `@arkorlab/reactive-state`: install those your schema needs.

## Declare `@/db` in one call

`reactiveDb(schema, options?)` from `@arkorlab/reactive-state/db` opens the database for the schema's
dialect and answers what your code reads and writes with (`orm`) and what the authority is given
(`db`):

```ts title="src/schema.ts"
import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

export const tasks = pgTable(
  'tasks',
  {
    id: text().primaryKey(),
    projectId: text('project_id').notNull(),
    title: text().notNull().default(''),
    done: boolean().notNull().default(false),
    estimate: integer().notNull().default(0),
  },
  (t) => [
    check('tasks_title_length', sql`length(${t.title}) <= 200`),
    check('tasks_estimate_range', sql`${t.estimate} BETWEEN 0 AND 1000000`),
    uniqueIndex('tasks_project_title').on(t.projectId, t.title),
  ],
);
```

The checks and the unique index are the field limits and the `unique` group that tables the
authority keeps declare with `text({ maxLength })`, `integer({ min, max })` and `unique`.

```ts title="src/db.ts"
import { reactiveDb } from '@arkorlab/reactive-state/db';

import * as schema from '@/schema';

export const { orm, db } = await reactiveDb(schema);
```

What it opens:

- **PostgreSQL schema on Node**: `DATABASE_URL`'s server through a `pg.Pool`. Where `DATABASE_URL`
  is unset or empty, PGlite in this process, kept in `.data/pglite` (or the directory `PGLITE_DIR`
  names). One process at a time may open it.
- **SQLite schema on Node**: the D1 the deployment publishes to its Function, or locally a file in
  D1's shape, `.data/d1.sqlite` (or the file `D1_FILE` names).
- **SQLite schema in a Worker** (the `workerd` export condition): the Worker's D1 binding, its only
  one or the one `options.binding` names. It is looked up when the first statement runs, not when
  your `db` module loads: Cloudflare evaluates a Worker's modules while it validates an upload,
  before any binding is in the environment. A Worker with no D1 binding fails at its first
  statement.

`options` takes:

- `store`: the name of the change store, `sql` unless given; one for each database the authority
  follows;
- `namespace`: the PostgreSQL schema that holds the change log, `reactive_state` unless given;
- `binding`: the name of the D1 binding to use, where a Worker has more than one.

## The pieces, by hand

`reactiveDb` is built from three calls of `@arkorlab/reactive-state/drizzle`, which you may make
yourself:

```ts title="src/db.ts"
import { followDrizzle, followedDb } from '@arkorlab/reactive-state/drizzle';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

import * as schema from '@/schema';

export const follow = followDrizzle(schema);
export const pg = await PGlite.create('.data/pglite');
export const orm = drizzle({ client: follow.client(pg), schema });
export const db = followedDb(follow);
```

- `followDrizzle(schema, options?)` declares every table of the schema as one the authority follows,
  through a change store.
- `follow.client(connection)` wraps your connection so each statement a render runs notes the tables
  it read.
- `followedDb(follow)` is the database the authority is given.
- `follow.captureSql()` answers the statements that make the change log and each table's triggers.

`reactiveDb` also hosts the database, which these calls do not: it makes the change log and the
triggers as the authority starts, listens for changes, prunes the log, and runs migrations and the
seed once. With `followedDb`, run `follow.captureSql()`'s statements and prune with `follow.prune`
yourself. No migrations run, and `src/seed.ts` runs at every start of the authority.

## The change log

Each followed table gets triggers that log every statement that changed it, in a log the authority
reads (a schema of its own in PostgreSQL, `reactive_state` unless named). A database of `reactiveDb`
makes the log and the triggers as the authority starts.

A production role need not be allowed to make them. Where it is not, it reads the log an operator
made, and says so: run the statements of `followDrizzle(schema).captureSql()` as the role that owns
the tables, after each migration, and grant the application's role `USAGE` on the log's schema and
`SELECT` on its tables. A table without its triggers fails the start, since no change of it would
reach a page.

## Reading in a component

Read with your own Drizzle in a server part, a permission helper or an operation:

```tsx title="src/components/task-list.reactive.tsx"
import { asc, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { tasks } from '@/schema';

export default async function TaskList({ projectId }: { projectId: string }) {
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

The authority notes the tables each statement read. A logged change to one of them renders the
component again.

## Bind a row to a state

A followed table's handle has no `ref(id)`; a row is named by a condition instead:

```tsx title="src/components/task-title.reactive.tsx"
import { and, eq } from 'drizzle-orm';
import { useReactiveState } from 'framework/react';

import { db } from '@/db';
import { tasks } from '@/schema';

export default function TaskTitle({ id, projectId }: { id: string; projectId: string }) {
  const row = db.tasks.where(and(eq(tasks.id, id), eq(tasks.projectId, projectId)));
  const [title, setTitle] = useReactiveState(row.title);
  const [done] = useReactiveState(row.done);
  return (
    <label>
      <input type="checkbox" checked={done} readOnly />
      <input value={title} onChange={(event) => setTitle(event.currentTarget.value)} />
    </label>
  );
}
```

The condition is `eq`s, alone or under `and`, that hold a primary key or a unique index whole. Any
other `eq` in it (`projectId` above) is held on every read and every write as well, as a tenant's
would be. The setter writes through your own connection. When the database does not take the write,
the page drops the pending value and `useReactiveStatus().error` says why:

| Code               | Status | Why                                                          |
| ------------------ | ------ | ------------------------------------------------------------ |
| `NOT_FOUND`        | 404    | no row is there, or none still holds what the condition asks |
| `UNIQUE_VIOLATION` | 409    | another row holds that value of a unique key                 |
| `INVALID_VALUE`    | 422    | the database refuses the value (a CHECK, a type)             |
| `FORBIDDEN`        | 403    | a privilege or a policy of the database refuses the write    |
| `ROW_CHANGED`      | 409    | a computed update found the row changed three times running  |

A row's limits are the database's: declare lengths and ranges as `CHECK` constraints and `unique`
groups as unique indexes. A bound write is also held to the framework's cap of 2,000 UTF-16 units of
text.

## Writing

`db` does not write followed tables: your own code does, with `orm`, in a server operation.
`db.transaction` belongs to the tables the authority keeps; D1 in particular holds no transaction an
operation's code runs in. So write each change as **one statement whose condition holds the
permission**, so that no row is written the user may not write, whatever changed since the operation
read it:

```ts title="src/actions/tasks.ts"
'use server';

import { forbidden } from '@arkorlab/reactive-state/server';
import { and, eq } from 'drizzle-orm';

import { requireUser } from '@/auth';
import { orm } from '@/db';
import { mayEdit } from '@/permissions'; // an SQL condition: the user may edit the project
import { tasks } from '@/schema';

export async function deleteTask(projectId: string, id: string): Promise<void> {
  const user = await requireUser();
  const deleted = await orm
    .delete(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.projectId, projectId), mayEdit(user.id, projectId)))
    .returning({ id: tasks.id });
  if (deleted.length === 0) forbidden();
}
```

The test application's
[`writes.ts`](https://github.com/arkorlab/reactive-state/blob/main/packages/reactive-state/test/support/todo-app/writes.ts)
writes every operation this way.

## Migrations and first records

The Node authority (`reactive dev`'s, and the one you deploy) does this each time it starts, before it
serves:

1. for a database of `reactiveDb`, runs Drizzle's migrations from `drizzle/` at your project's root,
   where `drizzle/meta/_journal.json` says there are any (generate them with `drizzle-kit generate`);
2. then runs the export `seed` of `src/seed.ts`, where there is one: once for a database of
   `reactiveDb`, and at every start for any other database.

```ts title="src/seed.ts"
import { orm } from '@/db';
import { tasks } from '@/schema';

export async function seed(): Promise<void> {
  await orm.insert(tasks).values({ id: 't1', projectId: 'p1', title: 'First task' });
}
```

To run migrations from your deploy instead, call `migrate(db, folder)` from
`@arkorlab/reactive-state/db`. On Cloudflare, a Worker refuses to migrate or seed: run
`wrangler d1 migrations apply` from your deploy, with `migrations_dir = "drizzle"` in your wrangler
config's D1 binding, so it reads the folder drizzle-kit writes.

## D1 specifics

- A D1 write answers its own changes, not the rows the log's triggers wrote beside them. A Worker of
  your own that writes followed tables reads the same through `ownChanges(binding)` from the light
  `@arkorlab/reactive-state/own-changes` entry.
- The log is pruned from the authority's alarm. A host that prunes it over its own connection calls
  `pruneChanges(executor, before)` from `@arkorlab/reactive-state/d1` (or `/cloudflare`), with a
  `D1Executor` and a cutoff in epoch milliseconds:
  `await pruneChanges(d1Executor(env.DB), Date.now() - 3_600_000)`.
- Text in SQLite is counted in code points, and sorts by code point.
