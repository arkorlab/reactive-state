# Add to an existing app

You do not have to rewrite your app. reactive-state adds one kind of component, the
`.reactive.tsx` file, which you render from your existing pages like any other. Start with one
screen where live, editable data matters, and leave the rest of the app as it is.

```prompt title="Add reactive-state to my existing Next.js app"
You are working in my existing Next.js app. Add reactive-state to it and convert ONE screen, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/adopt-in-existing-app.md

Steps:
1. Check the requirements in the guide (Next.js 16 App Router, Turbopack, Cache Components,
   React 19.3, Node 24.15 or later). If one is not met, stop and tell me what would have to change.
2. Ask me which screen to convert first, unless I already said. Suggest one that shows data people
   edit and that others should see change live.
3. Ask me whether the screen's data should move into tables the authority keeps, or stay in my
   existing database through Drizzle. Do not decide this yourself.
4. Install the package, add the tsconfig paths, set up `withReactiveState` and `src/db.ts`, and
   connect my existing sign-in with a session source.
5. Write the screen's `.reactive.tsx` components. Copy my existing permission checks into each
   component's server part and each server operation; do not loosen them.
6. Render the new root from the existing page, inside `<Suspense>`, and leave every other page alone.

Run `pnpm exec reactive dev`, open the screen in two tabs, and check an edit in one reaches the
other. Report each file you changed or added, and anything you could not convert.
```

## Check the requirements

| Requirement            | Why                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| Next.js 16, App Router | roots render from Server Components; Cache Components must be on                                               |
| Turbopack              | the loader that swaps a `.reactive` import for its root is a Turbopack rule; a webpack build does not apply it |
| React 19.3             | the compiled Client Components use it                                                                          |
| Node.js 24.15+         | the compiler and the local authority run TypeScript directly                                                   |
| TypeScript paths       | the compiler reads `@/…` imports; relative imports are refused in compiled modules                             |

If your app has a Next.js proxy (`proxy.ts`, or `middleware.ts` by its older name, beside your `app`
directory), it keeps working, but the compiler then shares no route: every root renders for its request. See
[Sharing and caching](../concepts/sharing-and-caching.md).

## Install and configure

> [!NOTE]
> The package is not on npm yet. The commands below are the ones you will run once it is; until
> then, the [fixture application](../../fixtures/next-project-todo/) in the repository shows every
> file of a working app.

<!-- steps -->

### Install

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

### Add the paths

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

Keep your existing `@/*` alias if it already points at `src`. If your code is not under `src`, pass
your folder as the `src` option of `withReactiveState` in the next step (`src: 'app'`), and point
`@/*` at it.

### Wrap the config

```ts title="next.config.ts"
import { withReactiveState } from '@arkorlab/reactive-state/next/config';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  cacheComponents: true,
  // ...your existing options
};

export default withReactiveState(nextConfig, {
  session: '@/session#session', // once you connect your sign-in, below
});
```

### Run through `reactive dev`

```json title="package.json"
{
  "scripts": {
    "dev": "reactive dev",
    "build": "NEXT_ADAPTER_PATH=\"$PWD/node_modules/@arkorlab/reactive-state/src/next/adapter.ts\" next build"
  }
}
```

`reactive dev` compiles your components, starts the local authority, and runs `next dev` through the
build adapter, with the variables that connect them. It takes `next dev`'s options. `next build`
goes through the same adapter when `NEXT_ADAPTER_PATH` names it: the adapter compiles first, and
reads its options from your `withReactiveState`. See [CLI](../reference/cli.md).

<!-- /steps -->

## Decide where the data lives

| Your data                                           | Choose                                                                 |
| --------------------------------------------------- | ---------------------------------------------------------------------- |
| New, or simple enough to move                       | [tables the authority keeps](database.md): `database()` in `src/db.ts` |
| Already in PostgreSQL or D1, read by other code too | [your Drizzle schema, followed](drizzle.md): `reactiveDb(schema)`      |

Followed tables stay yours: other code may keep reading and writing them, and the authority sees
those changes through the change log.

## Connect your sign-in

Write a session source that reads your existing sign-in's session and answers who the user is. The
authority never sees your cookies or tokens. See
[Authentication](authentication.md#your-own-sessions).

## Convert one screen

1. **Find the permission rule.** Note what your existing page and Server Actions check before they
   show or change the data. You will write the same check into the new components.
2. **Write the stateless root.** It reads the session, checks access, reads what the page shows, and
   renders the editors. Copy your check into its server part.
3. **Write the editors.** Each binds the fields it edits with `useReactiveState(db.<table>.ref(id).<field>)`
   (for a Drizzle table, `db.<table>.where(eq(<table>.id, id)).<column>`) and writes through the
   setters. Repeat the **write** check in its own server part: the authority replays it for every
   write.
4. **Move the other writes into server operations.** Creating and deleting records, and anything that
   changes several records, become `'use server'` functions that check access inside
   `db.transaction` (for Drizzle tables, in one statement whose `WHERE` holds the permission: see
   [Drizzle](drizzle.md#writing)).
5. **Render the root from your page**, in `<Suspense>`:

   ```tsx title="src/app/projects/[projectId]/page.tsx"
   import { Suspense } from 'react';

   import ProjectBoard from '@/components/project-board.reactive';

   export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
     const { projectId } = await params;
     return (
       <Suspense fallback={<p>Loading…</p>}>
         <ProjectBoard projectId={projectId} />
       </Suspense>
     );
   }
   ```

The [tutorial](../getting-started/tutorial.md) builds such a screen step by step.

## Living next to the rest of your app

- **Your other pages** keep working as they are. A Server Component that reads the same data is not
  followed live; it shows what it read when it rendered.
- **Your existing Server Actions** keep working. A write they make to tables the authority keeps is
  not possible (only the authority writes those); a write to a followed Drizzle table is seen by the
  authority and reaches every page that read it.
- **Your Client Components** can be rendered inside reactive components, with JSON props, React nodes
  and the browser's functions (setters, handlers).
- **Your layouts, `error.tsx` and `loading.tsx`** work as usual around the root.
- **Caching:** a reactive root renders per request, or shared where it reads no session. Your own
  `'use cache'` functions are unaffected.
