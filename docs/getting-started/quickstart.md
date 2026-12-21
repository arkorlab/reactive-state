# Quickstart

Add reactive-state to a Next.js app, write one reactive component over a table of your own, and
watch a value change in one tab and update by itself in another.

> [!NOTE]
> The package is not on npm yet. Until it is, follow along in the
> [fixture application](https://github.com/arkorlab/reactive-state/tree/main/fixtures/next-reactive-drizzle),
> which shows every file of a working app; the commands below are the ones you will run once it is.

```prompt title="Do this quickstart in my Next.js app"
You are working in my Next.js (App Router) application. Follow the reactive-state quickstart:
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/quickstart.md

Rules:
- Read the whole page before changing anything, and do the steps in order.
- Check the requirements first. If the app uses webpack, the Pages Router, custom
  `pageExtensions`, or a Next.js, React or Node version the page does not list, stop and tell me.
- @arkorlab/reactive-state is pre-release. If it cannot be installed from the registry, stop and
  tell me. Do not copy the package's sources into the app.
- Keep my existing files. Where the page creates a file that already exists (`src/schema.ts`,
  `src/db.ts`, `src/app/page.tsx`), show me the conflict and ask before replacing it.
- If the compile refuses a component, fix the component as
  https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/reference/compiler-rules.md
  explains. Never work around a refusal.

When done, start the app with `pnpm exec reactive dev`, open it, sign in as Alice, and confirm the
title and the like count change in a second tab without a reload. Report the files you created or
changed and the commands you ran.
```

## Before you begin

You need:

- a Next.js 16 app that uses the App Router and builds with Turbopack (the default in Next.js 16),
  with your code under `src/` and `@/*` pointing at `./src/*`. The package is tested with Next.js
  16.5.2;
- React 19.3 (tested with 19.3.1);
- Node.js 24.15 or later;
- the default `pageExtensions` (`tsx`, `ts`, `jsx`, `js`).

Nothing else is needed in `next.config.ts`. `reactive dev` runs `next dev` through the package's
build adapter, which compiles your components, adds the Turbopack rule, and turns Cache Components
and Partial Prefetching on where your config says nothing of them (it refuses a config that turns
either off). A `withReactiveState` in the config is for the options in
[Configuration](../reference/configuration.md), and for a build that does not go through the
adapter.

<!-- steps -->

### Install the package

<!-- tabs -->

```sh title="pnpm"
pnpm add @arkorlab/reactive-state drizzle-orm @electric-sql/pglite
pnpm add -D drizzle-kit
```

```sh title="npm"
npm install @arkorlab/reactive-state drizzle-orm @electric-sql/pglite
npm install -D drizzle-kit
```

```sh title="yarn"
yarn add @arkorlab/reactive-state drizzle-orm @electric-sql/pglite
yarn add -D drizzle-kit
```

<!-- /tabs -->

The package is published as its TypeScript sources; Next.js compiles it with your app. Its peer
dependencies are `next` and `react`, which your app already has. `drizzle-orm`, `pg` and
`@electric-sql/pglite` are optional peers: this quickstart keeps its table in
[PGlite](https://pglite.dev/), PostgreSQL inside the dev process, so it needs no database server.

### Point TypeScript at your sources

Components import your own modules through `@/`, and the compiler resolves those through the same
`paths` entry. The package ships TypeScript sources that import `.ts` paths:
`allowImportingTsExtensions` lets `tsc` read them (it needs `noEmit`, which Next.js's tsconfig
already sets).

```json title="tsconfig.json"
{
  "compilerOptions": {
    "allowImportingTsExtensions": true,
    "paths": {
      "@/*": ["./src/*"]
    }
  }
}
```

Reactive components import `useReactiveState` from `@arkorlab/reactive-state`. That import is types
only: the compiler replaces it in what it writes, so no path is needed for it.

### Declare a table

Your records live in your own [Drizzle](https://orm.drizzle.team/) schema. The authority follows the
tables' change log, so a component that read a table is rendered again when a statement changes it,
whoever ran the statement.

```ts title="src/schema.ts"
import { integer, pgTable, text } from 'drizzle-orm/pg-core';

export const boards = pgTable('boards', {
  id: text().primaryKey(),
  title: text().notNull(),
  likes: integer().notNull().default(0),
});
```

```ts title="src/db.ts"
import { reactiveDb } from '@arkorlab/reactive-state/db';

import * as schema from '@/schema';

export const { db, orm } = await reactiveDb(schema);
```

`orm` is your Drizzle client: read and write with it. `db` is what the authority is given, and what
a state binds a row through. Where `DATABASE_URL` names no server, `reactiveDb` opens PGlite in
`.data/pglite`; where it does, it connects to that PostgreSQL server. See
[Database](../guides/drizzle.md).

Let `drizzle-kit` write the migration, and give the app a first record. `reactive dev` runs the
migrations in `drizzle/`, then `seed()`, once for a new database.

```ts title="drizzle.config.ts"
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  out: './drizzle',
  schema: './src/schema.ts',
});
```

```ts title="src/seed.ts"
import { orm } from '@/db';
import { boards } from '@/schema';

export async function seed(): Promise<void> {
  await orm.insert(boards).values({ id: 'b1', title: 'Hello, reactive-state', likes: 0 });
}
```

```sh
pnpm exec drizzle-kit generate
```

### Add sign-in

Until you [connect your own sign-in](../guides/authentication.md), reactive-state brings a demo
one: a session the authority opens, without a password, for one of three demo users, `alice`, `bob`
or `carol`. It is for development only.

The compiler writes a route at `/api/reactive-state/[...path]`, which includes the demo's
`POST /api/reactive-state/session`. Add buttons that call it:

```tsx title="src/app/sign-in.tsx"
'use client';

import { useRouter } from 'next/navigation';

export function SignIn() {
  const router = useRouter();
  const signIn = async (user: string) => {
    await fetch('/api/reactive-state/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user }),
    });
    router.refresh();
  };
  return (
    <p>
      <button type="button" onClick={() => signIn('alice')}>
        Sign in as Alice
      </button>
      <button type="button" onClick={() => signIn('bob')}>
        Sign in as Bob
      </button>
      <button type="button" onClick={() => signIn('carol')}>
        Sign in as Carol
      </button>
    </p>
  );
}
```

### Write a reactive component

A file whose name ends in `.reactive.tsx` is a reactive component. The statements before its first
`useReactiveState` are the **server part**: the authority runs them as written, for every render
and again for every write. This one turns away a visitor who is not signed in, then binds two
columns of one row.

```tsx title="src/components/board.reactive.tsx"
import { useReactiveState } from '@arkorlab/reactive-state';
import { currentUser } from '@arkorlab/reactive-state/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { boards } from '@/schema';

export default async function Board({ id }: { id: string }) {
  const user = await currentUser();
  if (user === null) return <p>Sign in to see the board.</p>;

  const board = db.boards.where(eq(boards.id, id));
  const [title, setTitle] = useReactiveState(board.title);
  const [likes, setLikes] = useReactiveState(board.likes);

  return (
    <section>
      <input
        aria-label="Title"
        value={title}
        onChange={(event) => setTitle(event.currentTarget.value)}
      />
      <button type="button" onClick={() => setLikes((current) => current + 1)}>
        Like ({likes})
      </button>
    </section>
  );
}
```

Three things happen here:

- `db.boards.where(eq(boards.id, id))` names one row by its primary key, and `board.title` is one of
  its columns. `useReactiveState(board.title)` binds a **field state**: its value is the row's, and
  its setter writes the row.
- `setLikes((current) => current + 1)` is an **update**. The compiler registers it, and the
  authority runs it on the current value, so two people liking at once count twice.
- The server part runs again before each write, so a write from someone who may no longer see the
  board is refused.

The server part reads with your own Drizzle queries (`orm.select()…`) where it needs more than a
bound row; see [Reactive components](../concepts/reactive-components.md) for what each part may do.

### Render it from a page

A page imports the component as it would any other. Wrap it in `<Suspense>`: the component reads the
session, so it renders for each request.

```tsx title="src/app/page.tsx"
import { Suspense } from 'react';

import Board from '@/components/board.reactive';

import { SignIn } from './sign-in';

export default function Page() {
  return (
    <main>
      <SignIn />
      <Suspense fallback={<p>Loading…</p>}>
        <Board id="b1" />
      </Suspense>
    </main>
  );
}
```

### Start the app

```sh
pnpm exec reactive dev
```

`reactive dev` compiles your components, runs the migrations and the seed, starts the authority, and
runs `next dev` beside it. It takes the same options as `next dev`, and compiles again when a
component or a module it reads changes. Open the URL `next dev` prints. See
[CLI](../reference/cli.md).

### See it update live

1. Choose **Sign in as Alice**.
2. Open the same URL in a second tab.
3. Edit the title in one tab. The other tab shows it without a reload.
4. Choose **Like** in both tabs. The count goes up once for each click.

To start again from the seed, stop `reactive dev` and delete `.data/`.

<!-- /steps -->

## What the compile wrote

The compile writes into `.reactive/` beside `src/`, and one route into your app directory:

| Path                                            | What it is                                                                              |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| `.reactive/components/*.authority.mts`          | The program the authority runs for each component: its server part and its JSX as data. |
| `.reactive/components/*.client.tsx`             | The Client Component of each component with state. It holds nothing of the server's.    |
| `.reactive/components/*.root.tsx`               | What a page actually renders when it imports a `.reactive` component.                   |
| `.reactive/authority.mts`                       | The authority's registry of every component, operation and update.                      |
| `.reactive/elements.ts`, `server-functions.ts`  | What the roots import: the build's elements, and the Server Functions a page calls.     |
| `.reactive/routes.ts`, `manifest.json`          | The routes and the build's manifest.                                                    |
| `.reactive/durable-object.mjs`                  | The authority as a Cloudflare Durable Object, for a deployment.                         |
| `src/app/api/reactive-state/[...path]/route.ts` | The route a page follows its roots by and signs in with. Generated: do not edit it.     |

Commit `.reactive/` and the generated route. Add what the compile and the local database keep for
themselves to `.gitignore`:

```gitignore title=".gitignore"
# What a compile keeps beside its output.
.reactive/.input-digest
.reactive/.lock

# The local authority's and PGlite's data.
.data/
```

In CI, run the compile with `--check` to fail a build whose committed output is out of date: see
[CLI](../reference/cli.md#check-the-output-in-ci). To build for production, see
[Deployment](../guides/deployment.md).

## Next steps

<!-- cards -->

- [Tutorial](tutorial.md) — Add members, permissions, lists and server operations.
- [Reactive components](../concepts/reactive-components.md) — What the server part, the states and
  the JSX may each do.
- [Authentication](../guides/authentication.md) — Replace the demo sign-in.

<!-- /cards -->
