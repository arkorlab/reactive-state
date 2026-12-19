# A team's task board, in Drizzle and PGlite

A Next.js application written as a developer writes one with Drizzle: its tables are a Drizzle
schema (`src/schema.ts`), its components (`src/reactive/*.reactive.tsx`) read them with Drizzle
queries, and its `'use server'` operations (`src/actions/`) write them with Drizzle. The
reactive-state authority follows the tables' change log, so every page that shows what changed
shows the change, and a page that may no longer see a project stops showing it. Nothing in the
application sends events or invalidates a cache.

## Running it

Nothing to install but Node and this repository's dependencies: PostgreSQL is PGlite, in the
authority's process, kept in `.data/`.

```sh
pnpm install
pnpm --filter @arkorlab/fixture-next-reactive-drizzle dev
```

Open <http://localhost:3000> in two browsers, sign in as Alice in one and Bob in the other, and open
the Launch project in both. Add, rename, finish and assign tasks in one, and watch the other. As Alice,
make Bob a viewer, then remove him: his page loses its controls, then the project. Alice's Roadmap
project, which the seed makes of a new `.data/`, is hers alone: a change of it renders no page of
Launch again.

`pnpm dev` is `reactive dev`: it compiles the components, runs the Drizzle migrations and
`src/seed.ts`, starts the authority and runs `next dev`. A change under `src/` compiles the components
again and restarts the authority, as a new migration does; `next dev` waits for it. The seed runs
once of a database. Delete `.data/` to start again from nothing.

## On a PostgreSQL server

Give it a server's address, and the same application runs there, through a `pg.Pool`:

```sh
createdb reactive_fixture
DATABASE_URL=postgres://localhost/reactive_fixture pnpm --filter @arkorlab/fixture-next-reactive-drizzle dev
```

Nothing of the application changes: `reactiveDb` (`src/db.ts`) reads the address, and the authority
opens the rest. Change a table from `psql` and each page shows it: the log tells of any writer. Drop
the database to start again from nothing.

## Editing a task

A task's title and whether it is done are states bound to their columns: what a setter sets shows at
once, and the authority writes the row. `TaskTitle` (`src/reactive/task-title.reactive.tsx`) binds
them by `db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)))`. Its
`requireRole` runs for each write, and the database's `tasks_title_length` check holds the title to
its length, as the operation that adds a task does in its own code: a write through a state goes
through no operation. Everything else goes through an operation.

## Changing the schema

Change `src/schema.ts`, run `pnpm db:generate`, and `pnpm dev` applies the migration as it starts.
A new table of the schema is followed once it is exported from `src/schema.ts`.

## What it does not do yet

- A change renders again the pages that read its rows, by the conditions of their queries' plans
  on the tables' keys — primary, foreign and unique keys, indexed columns, booleans and enums. A
  query whose rows another condition names (an `OR`, a range, a subquery's value) is rendered again
  for every change of its table.

A local state started of what the server part read follows it until the page sets it:
`TaskFilter` (`src/reactive/task-filter.reactive.tsx`) holds the project's tasks in one, and its
list shows a task another browser adds while "Hide done" filters it in the page.
