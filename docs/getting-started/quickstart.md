# Quickstart

Add reactive-state to a Next.js app, write one reactive component, and watch a value change in one
tab and update by itself in another.

> [!NOTE]
> The package is not on npm yet. Until it is, follow along in the
> [fixture application](https://github.com/arkorlab/reactive-state/tree/main/fixtures/next-project-todo),
> which shows every file of a working app; the commands below are the ones you will run once it is.

```prompt title="Do this quickstart in my Next.js app"
You are working in my Next.js (App Router) application. Follow the reactive-state quickstart:
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/quickstart.md

Rules:
- Read the whole page before changing anything, and do the steps in order.
- Check the requirements first. If the app uses webpack, the Pages Router, custom
  `pageExtensions`, or a Next.js or React version the page does not list, stop and tell me.
- @arkorlab/reactive-state is pre-release. If it cannot be installed from the registry, stop and
  tell me. Do not copy the package's sources into the app.
- Keep my existing files. Where the page creates a file that already exists (`src/db.ts`,
  `src/auth.ts`, `src/app/page.tsx`), show me the conflict and ask before replacing it.
- If the compile refuses a component, fix the component as
  https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/reference/compiler-rules.md
  explains. Never work around a refusal.

When done, start the app with `pnpm exec reactive dev`, open it, sign in as Alice, and confirm the
title and the like count change in a second tab without a reload. Report the files you created or
changed and the commands you ran.
```

## Before you begin

You need:

- a Next.js 16 app that uses the App Router and builds with Turbopack (the default for `next dev`
  and `next build` in Next.js 16). The package is tested with Next.js 16.4.5;
- React 19.3 (tested with 19.3.1);
- Node.js 24.15 or later;
- your code under `src/`, with `@/*` pointing at `./src/*` (another folder is
  [configurable](../reference/configuration.md));
- Cache Components: `reactive dev` and the build turn `cacheComponents` on, and refuse a config that
  sets it `false`. Routes that read the request then render inside `<Suspense>`;
- the default `pageExtensions` (`tsx`, `ts`, `jsx`, `js`). The compiler reads your app directory by
  those, and refuses a config that changes them.

<!-- steps -->

### Install the package

<!-- tabs -->

```sh title="pnpm"
pnpm add @arkorlab/reactive-state
```

```sh title="npm"
npm install @arkorlab/reactive-state
```

```sh title="yarn"
yarn add @arkorlab/reactive-state
```

<!-- /tabs -->

The package is published as its TypeScript sources; Next.js compiles it with your app. Its peer
dependencies are `next` and `react`, which your app already has. `drizzle-orm`, `pg` and
`@electric-sql/pglite` are optional: you need them only to [follow your own
schema](../guides/drizzle.md).

### Point TypeScript at the framework's hook

Reactive components import `useReactiveState` from `framework/react`. The compiler replaces that
import in what it writes; your editor and `tsc` find its types through a path. Components also
import your own modules through `@/`: the compiler resolves those through the same `paths` entry.
The package ships its TypeScript sources, which import `.ts` paths: `allowImportingTsExtensions` lets
`tsc` read them (it needs `noEmit`, which Next.js's tsconfig already sets).

```json title="tsconfig.json"
{
  "compilerOptions": {
    "allowImportingTsExtensions": true,
    "paths": {
      "@/*": ["./src/*"],
      "framework/*": ["./node_modules/@arkorlab/reactive-state/src/framework/*.ts"]
    }
  }
}
```

### Declare the database

The authority keeps your records. Declare the tables in `src/db.ts`; the compiler finds the database
as the export `db` of `@/db` unless you [configure another](../reference/configuration.md).

```ts title="src/db.ts"
import { database, integer, table, text } from '@arkorlab/reactive-state/server';

export const db = database(
  {
    boards: table({
      title: text({ maxLength: 100 }),
      likes: integer({ min: 0 }),
    }),
  },
  {
    seed: {
      boards: { b1: { title: 'Hello, reactive-state', likes: 0 } },
    },
  },
);
```

Every field says what it may hold. The authority refuses a write of anything else, whoever sends it.
See [Database](../guides/database.md) for every field type and option.

### Add sign-in

Until you [connect your own sign-in](../guides/authentication.md), reactive-state brings a demo
one: a session the authority opens, without a password, for one of three demo users, `alice`, `bob`
or `carol`. It is for development only.

```ts title="src/auth.ts"
// The demo sign-in. Replace it before you deploy: see the authentication guide.
export { requireUser, currentUser } from '@arkorlab/reactive-state/server';
```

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

A file whose name ends in `.reactive.tsx` is a reactive component. This one is a root that checks
for a session and renders an editor; the editor binds two fields of one record.

```tsx title="src/components/board.reactive.tsx"
import { currentUser } from '@/auth';
import BoardEditor from '@/components/board-editor.reactive';

export default async function Board({ id }: { id: string }) {
  const user = await currentUser();
  return user === null ? <p>Sign in to see the board.</p> : <BoardEditor id={id} />;
}
```

```tsx title="src/components/board-editor.reactive.tsx"
import { useReactiveState } from 'framework/react';

import { requireUser } from '@/auth';
import { db } from '@/db';

export default async function BoardEditor({ id }: { id: string }) {
  await requireUser();

  const board = db.boards.ref(id);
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

- The lines before the first `useReactiveState` are the **server part**. They run on the authority,
  for the first render and again for every write.
- `useReactiveState(board.title)` binds a **field state**: its value is the record's, and its setter
  writes the record.
- `setLikes((current) => current + 1)` is an **update**. The compiler registers it, and the authority
  runs it on the current value, so two people liking at once count twice.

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

`reactive dev` compiles your components, starts the authority, and runs `next dev` beside it. It
takes the same options as `next dev`, and compiles again when a component or a module it reads
changes. Open the URL `next dev` prints.

### See it update live

1. Choose **Sign in as Alice**.
2. Open the same URL in a second tab.
3. Edit the title in one tab. The other tab shows it without a reload.
4. Choose **Like** in both tabs. The count goes up once for each click.

Sign in as Bob in a private window to see a second user's page update as well.

<!-- /steps -->

## What the compiler wrote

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

Commit `.reactive/` and the generated route. Add what the compile and the local authority keep for
themselves to `.gitignore`:

```gitignore title=".gitignore"
# What a compile keeps beside its output.
.reactive/.input-digest
.reactive/.lock

# The local authority's and PGlite's data.
.data/
```

Run the compile with `--check` in CI to fail a build whose committed output is out of
date: see [CLI](../reference/cli.md#check-the-output-in-ci).

## Next steps

<!-- cards -->

- [Tutorial](tutorial.md) — Add members, permissions, lists and server operations.
- [Reactive components](../concepts/reactive-components.md) — What the server part, the states and
  the JSX may each do.
- [Authentication](../guides/authentication.md) — Replace the demo sign-in.

<!-- /cards -->
