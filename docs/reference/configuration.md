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
every option takes its default. An option that names a module takes `'<specifier>#<export>'`: an
import specifier (with your path alias), `#`, then the export's name, as in `'@/session#session'`.

| Option             | Default                      | Does                                                                                                                                                                                                                                                 | Compile flag              |
| ------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `src`              | `'src'`                      | where your components are, from the app's root                                                                                                                                                                                                       | the positional `<srcDir>` |
| `out`              | `'.reactive'`                | where the compile writes, from the app's root                                                                                                                                                                                                        | `--out`                   |
| `root`             | the directory `next` runs in | your app's root                                                                                                                                                                                                                                      |                           |
| `database`         | `'@/db#db'`                  | the module and export of your database                                                                                                                                                                                                               | `--database`              |
| `session`          | demo sessions                | your [`SessionSource`](../guides/authentication.md#your-own-sessions)                                                                                                                                                                                | `--session`               |
| `sessionChange`    | logged, not applied          | your [`SessionChange`](../guides/authentication.md#changing-the-session-from-an-operation)                                                                                                                                                           | `--session-change`        |
| `prepareOperation` | none                         | your [`OperationPreparation`](../guides/authentication.md#preparing-an-operation); needs `session`                                                                                                                                                   | `--prepare-operation`     |
| `prefetch`         | none                         | renders each per-request root in the private cache, for a link's prefetch: a `cacheLife` profile of your config, or `'<stale>/<revalidate>/<expire>'` in seconds; at least 30 stale, 1 revalidate and 300 expire, and revalidate no more than expire | `--prefetch`              |
| `prefetchCache`    | `'private'`                  | `'remote'` keeps prefetched roots in the deployment's cache too, keyed by session; needs `prefetch` and `session`                                                                                                                                    | `--prefetch-cache`        |
| `share`            | `true`                       | `false` shares nothing: every root and child renders for its own session                                                                                                                                                                             | `--no-share`              |

See [Sharing and caching](../concepts/sharing-and-caching.md) before you set `prefetch`,
`prefetchCache` or `share`.

### What the config must also say

- **`cacheComponents: true`.** The build adapter turns it on where your config leaves it unset. It
  refuses a config that sets `cacheComponents: false`, `experimental.useCache: false` or
  `partialPrefetching: false`, and one that computes its options (a function, a call, a spread)
  while Cache Components is off: write `cacheComponents: true` in it. Without the adapter, a config
  wrapped in `withReactiveState` must set it, unless `share` is `false`.
- **No other page extensions** than Next.js's own (`tsx`, `ts`, `jsx`, `js`).
- **Turbopack.** A webpack build is not supported.
- **No second rule** of your own for `*.reactive.tsx`.

## TypeScript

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

- `@/*` is how components import your modules. The compiler refuses relative imports in what it
  compiles.
- `framework/*` gives `useReactiveState` its types.
- `allowImportingTsExtensions` lets `tsc` read the package's TypeScript sources, which import `.ts`
  paths. It needs `noEmit`, which Next.js's own tsconfig sets.

The compiler parses your code with TypeScript 7.1 but runs no type checker: it knows only the types
your code writes out. Where it needs one (a state's, a value an update captures), write it, or let it
follow from a literal it can see.

## Files the framework reads

| Path                                | Read by                     | Holds                                                                                                                     |
| ----------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `src/**/*.reactive.tsx`             | the compiler                | reactive components                                                                                                       |
| `src/db.ts`                         | the compiler, the authority | your database, as `database` names it                                                                                     |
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

## Environment variables

See the full table in [Deployment](../guides/deployment.md#environment-variables). In development,
`reactive dev` sets `REACTIVE_ENGINE_URL`, `REACTIVE_ENGINE_TOKEN`, `REACTIVE_ENGINE_PORT`,
`NODE_ENV` and `NEXT_ADAPTER_PATH` for you. `PGLITE_DIR` (`.data/pglite` unless set) and `D1_FILE`
(`.data/d1.sqlite` unless set) move the local database.
