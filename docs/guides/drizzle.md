# Drizzle, PostgreSQL and D1

Instead of tables the authority keeps, your records can live in your own database, declared by your
own [Drizzle](https://orm.drizzle.team/) schema. Your code reads and writes them with Drizzle as
usual; the authority follows their changes and renders again what read a changed table.

| Schema of   | Where it runs                                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL  | the server `DATABASE_URL` names, through a `pg.Pool`; without it, [PGlite](https://pglite.dev/) in the process, in `.data/pglite` |
| SQLite (D1) | the D1 your deployment publishes to its Function, or a Worker's D1 binding; locally, a file in D1's shape                         |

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
import { boolean, integer, pgTable, text } from 'drizzle-orm/pg-core';

export const tasks = pgTable('tasks', {
  id: text().primaryKey(),
  projectId: text('project_id').notNull(),
  title: text().notNull().default(''),
  done: boolean().notNull().default(false),
  estimate: integer().notNull().default(0),
});
```

```ts title="src/db.ts"
import { reactiveDb } from '@arkorlab/reactive-state/db';

import * as schema from '@/schema';

export const { orm, db } = await reactiveDb(schema);
```

What it opens:

- **PostgreSQL schema on Node**: `DATABASE_URL`'s server through a `pg.Pool`. Where `DATABASE_URL`
  is unset or blank, PGlite in this process, kept in `.data/pglite`.
- **SQLite schema on Node**: the D1 the deployment publishes to its Function, or locally a file in
  D1's shape.
- **SQLite schema in a Worker** (the `workerd` export condition): the Worker's D1 binding, its only
  one or the one `options.binding` names.

`options` takes `store` (the name of the change store, `sql` unless given; one per database the
authority follows), `namespace` (PostgreSQL's schema for the change log, `reactive_state` unless
given) and `binding` (D1's, of several).

## The pieces, by hand

`reactiveDb` is three calls from `@arkorlab/reactive-state/drizzle`, which you may make yourself:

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

## The change log

Each followed table gets triggers that log every statement that changed it, in a log the authority
reads (a schema of its own in PostgreSQL, `reactive_state` unless named). The host makes the log and
the triggers as it starts.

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

```tsx
import { and, eq } from 'drizzle-orm';
import { useReactiveState } from 'framework/react';

import { db } from '@/db';
import { tasks } from '@/schema';

const row = db.tasks.where(and(eq(tasks.id, id), eq(tasks.projectId, projectId)));
const [title, setTitle] = useReactiveState(row.title);
const [done] = useReactiveState(db.tasks.where(eq(tasks.id, id)).done);
```

The condition is `eq`s, alone or under `and`, that hold a primary key or a unique index whole. Any
other `eq` in it (`projectId` above) is held on every read and every write as well, as a tenant's
would be. The setter writes through your own connection, and the database answers how it went:

| Answer    | Meaning                                                      |
| --------- | ------------------------------------------------------------ |
| `written` | the row took the value                                       |
| `absent`  | no row is there, or none still holds what the condition asks |
| `taken`   | another row holds that value of a unique key                 |
| `invalid` | the database refuses the value (a CHECK, a type)             |
| `denied`  | a privilege or a policy of the database refuses the write    |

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

`reactive dev`, before it starts the authority, for a database of `reactiveDb`:

1. runs Drizzle's migrations from `drizzle/` at your project's root, where `drizzle/meta/_journal.json`
   says there are any;
2. then runs the export `seed` of `src/seed.ts`, where there is one, once for that database.

```ts title="src/seed.ts"
import { orm } from '@/db';
import { tasks } from '@/schema';

export async function seed(): Promise<void> {
  await orm.insert(tasks).values({ id: 't1', projectId: 'p1', title: 'First task' });
}
```

In production, these are your deploy's to run, never the Function's: `migrate(db, folder)` from
`@arkorlab/reactive-state/db` on Node, or `wrangler d1 migrations apply` for D1. A Worker refuses to
migrate or seed.

## D1 specifics

- A D1 write answers its own changes, not the rows the log's triggers wrote beside them. A Worker of
  your own that writes followed tables reads the same through `ownChanges(binding)` from the light
  `@arkorlab/reactive-state/own-changes` entry.
- The log is pruned from the authority's alarm. A host that prunes it over its own connection calls
  `pruneChanges` from `@arkorlab/reactive-state/d1` (or `/cloudflare`) with a `D1Executor`
  (`d1Executor(env.DB)`).
- Text in SQLite is counted in code points, and sorts by code point.
