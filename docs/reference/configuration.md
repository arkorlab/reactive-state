# Configuration

Everything you can set: `withReactiveState`'s options, the TypeScript paths, and the environment.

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
every option takes its default. A module is named as `<specifier>#<export>`, with your path alias.

| Option             | Default                      | Does                                                                                                                                                             | Compile flag              |
| ------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `src`              | `'src'`                      | where your components are, from the app's root                                                                                                                   | the positional `<srcDir>` |
| `out`              | `'.reactive'`                | where the compile writes, from the app's root                                                                                                                    | `--out`                   |
| `root`             | the directory `next` runs in | your app's root                                                                                                                                                  |                           |
| `database`         | `'@/db#db'`                  | the module and export of your database                                                                                                                           | `--database`              |
| `session`          | demo sessions                | your [`SessionSource`](../guides/authentication.md#your-own-sessions)                                                                                            | `--session`               |
| `sessionChange`    | logged, not applied          | your [`SessionChange`](../guides/authentication.md#changing-the-session-from-an-operation)                                                                       | `--session-change`        |
| `prepareOperation` | none                         | your [`OperationPreparation`](../guides/authentication.md#preparing-an-operation); needs `session`                                                               | `--prepare-operation`     |
| `prefetch`         | none                         | renders each per-request root in the private cache, for a link's prefetch: a `cacheLife` profile of your config, or `'<stale>/<revalidate>/<expire>'` in seconds | `--prefetch`              |
| `prefetchCache`    | `'private'`                  | `'remote'` keeps prefetched roots in the deployment's cache too, keyed by session; needs `prefetch` and `session`                                                | `--prefetch-cache`        |
| `share`            | `true`                       | `false` shares nothing: every root and child renders for its own session                                                                                         | `--no-share`              |

See [Sharing and caching](../concepts/sharing-and-caching.md) before you set `prefetch`,
`prefetchCache` or `share`.

### What the config must also say

- **`cacheComponents: true`.** The build adapter turns it on where your config leaves it unset. A
  config that sets it `false` is refused; a config wrapped in `withReactiveState` without the adapter
  must set it.
- **No other page extensions** than Next.js's own (`tsx`, `ts`, `jsx`, `js`).
- **Turbopack.** A webpack build is not supported.
- **No second rule** of your own for `*.reactive.tsx`.

## TypeScript

```json title="tsconfig.json"
{
  "compilerOptions": {
    "paths": {
      "@/*": ["./src/*"],
      "framework/*": ["./node_modules/@arkorlab/reactive-state/src/framework/*.ts"]
    }
  }
}
```

- `@/*` is how components import your modules. The compiler refuses relative imports in what it
  compiles.
- `framework/*` gives `useReactiveState` its types.

The compiler reads TypeScript 7.1's syntax, and no types but those your code writes: a type it needs
(a state's, a captured value's) must be written or inferable from what it reads.

## Files the framework reads

| Path                       | Read by                     | Holds                                                              |
| -------------------------- | --------------------------- | ------------------------------------------------------------------ |
| `src/**/*.reactive.tsx`    | the compiler                | reactive components                                                |
| `src/db.ts`                | the compiler, the authority | your database, as `database` names it                              |
| `src/**/*.operations.ts`   | the compiler                | server operations registered even if no component imports them     |
| `src/app/**/middleware.ts` | the compiler                | [route middleware](../guides/route-middleware.md)                  |
| `src/seed.ts`              | `reactive dev`              | `export async function seed()`, for a database of `reactiveDb`     |
| `drizzle/`                 | `reactive dev`              | Drizzle's migrations, where `drizzle/meta/_journal.json` lists any |
| `proxy.ts`                 | the compiler                | its presence turns route sharing off                               |
| `.env`, `.env.local`, …    | `reactive dev`              | the variables below, as `next dev` reads them                      |

## Files the framework writes

| Path                                            | Commit it |
| ----------------------------------------------- | --------- |
| `.reactive/**`                                  | yes       |
| `src/app/api/reactive-state/[...path]/route.ts` | yes       |
| `.reactive/.input-digest`, `.reactive/.lock`    | no        |
| `.data/authority`, `.data/pglite`               | no        |

## Environment variables

See the full table in [Deployment](../guides/deployment.md#environment-variables). In development,
`reactive dev` sets `REACTIVE_ENGINE_URL`, `REACTIVE_ENGINE_TOKEN` and `REACTIVE_ENGINE_PORT` for you.
