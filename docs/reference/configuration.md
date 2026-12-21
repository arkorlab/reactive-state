# Configuration

Everything you can set: `withReactiveState`'s options, the plugins of a build without an authority,
the TypeScript paths, and the environment.

## `withReactiveState` options

```ts title="next.config.ts"
import { withReactiveState } from '@arkorlab/reactive-state/next/config';

export default withReactiveState(
  { cacheComponents: true },
  {
    session: '@/session#session',
    sessionChange: '@/session-change#applySessionChange',
    prepareOperation: '@/prepare#prepareOperation',
    prefetch: '30/60/300',
    prefetchCache: 'private',
  },
);
```

`reactive dev` and the build adapter read these from your config. Without a `withReactiveState`,
every option takes its default. An option that names a module takes `'<specifier>#<export>'`: an
import specifier (with your path alias), `#`, then the export's name, as in `'@/session#session'`.

| Option             | Default                      | Does                                                                                                                                                                                                                                                          | Compile flag              |
| ------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `src`              | `'src'`                      | where your components are, from the app's root                                                                                                                                                                                                                | the positional `<srcDir>` |
| `out`              | `'.reactive'`                | where the compile writes, from the app's root                                                                                                                                                                                                                 | `--out`                   |
| `root`             | the directory `next` runs in | your app's root                                                                                                                                                                                                                                               |                           |
| `database`         | `'@/db#db'`                  | the module and export of your database (`reactiveDb`'s `db`, or `followedDb`'s)                                                                                                                                                                               | `--database`              |
| `session`          | demo sessions                | your [`SessionSource`](../guides/authentication.md#your-own-sessions)                                                                                                                                                                                         | `--session`               |
| `sessionChange`    | logged, not applied          | your [`SessionChange`](../guides/authentication.md#changing-the-session-from-an-operation)                                                                                                                                                                    | `--session-change`        |
| `prepareOperation` | none                         | your [`OperationPreparation`](../guides/authentication.md#preparing-an-operation); needs `session`                                                                                                                                                            | `--prepare-operation`     |
| `prefetch`         | none                         | renders each per-request root in the private cache, for a link's prefetch: a `cacheLife` profile of your config, or `'<stale>/<revalidate>/<expire>'` in seconds, stale at least 30, revalidate above 0, expire at least 300, revalidate no later than expire | `--prefetch`              |
| `prefetchCache`    | `'private'`                  | `'remote'` keeps prefetched roots in the deployment's cache too, keyed by session; needs `prefetch` and `session`                                                                                                                                             | `--prefetch-cache`        |
| `share`            | `true`                       | `false` shares nothing: every root and child renders for its own session                                                                                                                                                                                      | `--no-share`              |
| `authority`        | `true`                       | `false` runs no authority: the framework renders each component's server part itself. None of the authority's options (`database`, `session`, `sessionChange`, `prepareOperation`, `prefetch`, `prefetchCache`) may be given beside it                        | `--no-authority`          |

See [Sharing and caching](../concepts/sharing-and-caching.md) before you set `prefetch`,
`prefetchCache` or `share`, and [A build without an authority](../guides/no-authority.md) before you
set `authority: false`. `reactive dev` refuses an application that says `authority: false`: run
`next dev` and `next build` themselves, through the adapter, or after the compiler's CLI with
`--no-authority`.

### What the config must also say

- **`cacheComponents: true`.** The build adapter turns it on where your config leaves it unset. It
  refuses a config that sets `cacheComponents: false`, `experimental.useCache: false` or
  `partialPrefetching: false`, and one that computes its options (a function, a call, a spread)
  while Cache Components is off: write `cacheComponents: true` in it. Without the adapter, a config
  wrapped in `withReactiveState` must set it, unless `share` is `false`. A build without an authority
  needs no Cache Components.
- **No other page extensions** than Next.js's own (`tsx`, `ts`, `jsx`, `js`).
- **Turbopack.** A webpack build is not supported.
- **No second rule** of your own for `*.reactive.tsx`.

The package README says how the adapter reads the config
([An application's hook-up](../../packages/reactive-state/README.md#an-applications-hook-up)).

## The plugins of a build without an authority

Where the framework is not Next.js, a plugin of the bundler compiles the components, as the compile's
CLI does with `--no-authority`. List the Vite plugin before the framework's own.

```ts title="vite.config.ts (vinext)"
import { reactiveState } from '@arkorlab/reactive-state/vite';
import vinext from 'vinext';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [reactiveState(), vinext({ react: { compiler: true } })],
});
```

```ts title="waku.config.ts"
import { reactiveState } from '@arkorlab/reactive-state/vite';
import { defineConfig } from 'waku/config';

export default defineConfig({
  vite: {
    plugins: [reactiveState({ app: false })],
    resolve: { tsconfigPaths: true },
  },
});
```

```ts title="rshono.config.ts"
import { reactiveState } from '@arkorlab/reactive-state/rspack';
import { defineConfig } from '@rshono/core';

export default defineConfig({
  rspack: reactiveState({ skip: ['.rshono', 'dist'] }),
});
```

| Option         | Default                                                        | Does                                                                                                                                |
| -------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `src`          | `'src'`                                                        | where your components are, from the bundler's root                                                                                  |
| `out`          | `'.reactive'`                                                  | where the compile writes, from the root                                                                                             |
| `app`          | Vite: found as Next.js finds it; Rspack: none                  | the App Router's `app` directory, from the root, or `false` of a framework with none                                                |
| `tsconfigPath` | `tsconfig.json`, or `jsconfig.json`                            | the TypeScript configuration, from the root                                                                                         |
| `projectDir`   | the configuration's `context`, or the directory Rspack runs in | the root of the application (Rspack only)                                                                                           |
| `skip`         | none                                                           | directories, from the root, that the framework's other compilers or commands write into, which the compile leaves out (Rspack only) |

A route middleware in an `app` directory the plugin reads is refused. See
[A build without an authority](../guides/no-authority.md) for what else it refuses.

## TypeScript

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

- `@/*` is how components import your modules. The compiler refuses relative imports in what it
  compiles, and finds each module through the `paths` of the `tsconfig.json` nearest the importer.
- `allowImportingTsExtensions` lets `tsc` read the package's TypeScript sources, which import `.ts`
  paths. It needs `noEmit`, which Next.js's own tsconfig sets.
- `useReactiveState` needs no path: `@arkorlab/reactive-state` resolves through the package's
  `exports`.

The compiler parses your code with TypeScript 7.1 but runs no type checker: it knows only the types
your code writes out. Where it needs one (a state's, a value an update captures), write it, or let it
follow from a literal it can see.

## Files the framework reads

| Path                                | Read by                     | Holds                                                                                                                     |
| ----------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `src/**/*.reactive.tsx`             | the compiler                | reactive components                                                                                                       |
| `src/db.ts`                         | the compiler, the authority | your database: `export const { db, orm } = await reactiveDb(schema)`                                                      |
| `src/**/*.operations.ts`            | the compiler                | server operations registered even if no component imports them                                                            |
| `src/app/**/middleware.ts`          | the compiler                | [route middleware](../guides/route-middleware.md)                                                                         |
| `src/seed.ts`                       | `reactive dev`              | `export async function seed()`: run once for each database of `reactiveDb`, at every start of the authority for any other |
| `drizzle/`                          | `reactive dev`              | Drizzle's migrations, where `drizzle/meta/_journal.json` lists any                                                        |
| `src/proxy.ts`, `src/middleware.ts` | the compiler                | your Next.js proxy, beside your `app` directory: its presence turns route sharing off                                     |
| `.env`, `.env.local`, …             | `reactive dev`              | the variables below, as `next dev` reads them                                                                             |

## Files the framework writes

| Path                                                          | Commit it |
| ------------------------------------------------------------- | --------- |
| `.reactive/**`                                                | yes       |
| `api/reactive-state/[...path]/route.ts` in your app directory | yes       |
| `.reactive/.input-digest`, `.reactive/.lock`                  | no        |
| `.data/authority`, `.data/pglite`, `.data/d1.sqlite`          | no        |

A build without an authority writes only each component's root and client (and a view, where a
component has one): no program, registry, route, `durable-object.mjs` or manifest. See
[What a compile writes](../../packages/reactive-state/README.md#what-a-compile-writes) and
[A build that runs no authority](../../packages/reactive-state/README.md#a-build-that-runs-no-authority).

## Environment variables

See the full table in [Deployment](../guides/deployment.md#environment-variables). In development,
`reactive dev` sets `REACTIVE_ENGINE_URL`, `REACTIVE_ENGINE_TOKEN`, `REACTIVE_ENGINE_PORT`,
`NODE_ENV` and `NEXT_ADAPTER_PATH` for you. `DATABASE_URL` names a PostgreSQL server for `reactiveDb`
of a PostgreSQL schema; without it, PGlite keeps the data in `.data/pglite` (or the directory
`PGLITE_DIR` names). A SQLite schema keeps a file in D1's shape, `.data/d1.sqlite` (or the file
`D1_FILE` names).
