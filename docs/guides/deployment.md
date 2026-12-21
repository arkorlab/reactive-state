# Deployment

A deployed application is three things: your **Next.js app**, the **authority** it calls, and the
**database** your Drizzle schema lives in. This page covers what each needs, the variables that
connect them, and the checks to run in CI. A build that [runs no authority](no-authority.md) needs
none of the authority.

> [!IMPORTANT]
> reactive-state is pre-release. The pieces below are in the repository and tested, but the package
> is not published, and the end-to-end deploy path is still being assembled.

```prompt title="Prepare my reactive-state app for deployment"
You are working in my Next.js app that uses reactive-state. Prepare it for deployment, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/deployment.md

Check and fix, one by one:
1. The app names its own `session` source; the demo sign-in (`/api/reactive-state/session`) is not
   used anywhere.
2. `.reactive/` is committed, except `.reactive/.input-digest` and `.reactive/.lock`, which are
   ignored.
3. CI runs the compile with `--check`, so a stale `.reactive/` fails the build.
4. Migrations: on Node, the authority applies `drizzle/` and runs `src/seed.ts` as it starts (the
   seed once, for a database of `reactiveDb`). On Cloudflare, the deploy runs
   `wrangler d1 migrations apply` before the new version takes traffic.
5. Every secret (`REACTIVE_SESSION_SECRET`, `DATABASE_URL`, `REACTIVE_ENGINE_TOKEN`) comes from the
   environment, is listed in `.env.example`, and is not committed.

Do not deploy anything. Report what you changed and what I still have to set in my host.
```

## Before you deploy

<!-- steps -->

### Use your own sessions

The demo's sessions let anyone sign in as anyone. Name your own `session` source: see
[Authentication](authentication.md#your-own-sessions).

### Commit the compile's output

The compiler writes `.reactive/` and the route `api/reactive-state/[...path]/route.ts` in your app
directory. Commit both, so a reviewer sees what changed in the authority's code. Ignore only the
digest file and the lock directory the compile keeps for itself, and the local data:

```gitignore title=".gitignore"
.reactive/.input-digest
.reactive/.lock
.data/
```

### Check the output in CI

Run the compiler with `--check` in CI. It writes nothing, and exits with status 1 if any file differs
from what a compile would write now, or if a component is refused:

```yaml title=".github/workflows/ci.yaml"
- name: Check reactive-state output
  run: node node_modules/@arkorlab/reactive-state/src/compiler/cli.ts src --out .reactive --app src/app --check
```

Give it the same options as your config (`--session`, `--database`, `--prefetch`, `--no-share` and so
on). See [CLI](../reference/cli.md).

### Plan your migrations

The Node authority (`authority.ts`, which `reactive dev` runs too) applies Drizzle's migrations from
`drizzle/` and runs the `seed` of `src/seed.ts` each time it starts: for a database of `reactiveDb`,
the seed runs once. To migrate from your deploy instead, call `migrate(db, folder)` from
`@arkorlab/reactive-state/db` there. On Cloudflare, a Worker neither migrates nor seeds: run
`wrangler d1 migrations apply` from your deploy, before the new version takes traffic. See
[Database](drizzle.md#migrations-and-first-records).

<!-- /steps -->

## Building the Next.js app

reactive-state builds with **Turbopack only**, with Cache Components on. There are two ways to add it
to the build:

- **The build adapter** (recommended). The build names the package's adapter in
  `NEXT_ADAPTER_PATH`, and the host's own adapter, if it has one, in
  `REACTIVE_STATE_PLATFORM_ADAPTER`. The adapter compiles your components, adds the Turbopack rule,
  turns on Cache Components and Partial Prefetching where your config leaves them unset, and hands
  the config on to the host's adapter. It reads its options (`session`, `prefetch`…) from a
  `withReactiveState` in your config, if there is one; without options, your `next.config.ts` need
  not mention reactive-state.

  ```sh
  NEXT_ADAPTER_PATH="$PWD/node_modules/@arkorlab/reactive-state/src/next/adapter.ts" next build
  ```

- **`withReactiveState` alone.** Wrap your config yourself, run the compile before `next build`,
  and set `cacheComponents: true`. Without the adapter, [route middleware](route-middleware.md) is
  not run around page requests (its headers are not added), and pages that await their params
  outside `<Suspense>` are not made to block: use the adapter if your app has route middleware.

  ```ts title="next.config.ts"
  import { withReactiveState } from '@arkorlab/reactive-state/next/config';

  export default withReactiveState({ cacheComponents: true }, { session: '@/session#session' });
  ```

A config that turns Cache Components or Partial Prefetching off, or adds page extensions other than
Next.js's own, is refused. A webpack build is not supported: it does not apply the package's
Turbopack rule. A production build says, once, which routes the server renders for each request and
why: see
[What a build says of the routes it renders for each request](../../packages/reactive-state/README.md#what-a-build-says-of-the-routes-it-renders-for-each-request).

## Running the authority

The Next.js server finds its authority when it makes a call, in this order:

1. a Durable Object namespace `REACTIVE_AUTHORITY`, where the deployment's runtime publishes one to
   the Function (a binding declared in a wrangler config alone is not read);
2. otherwise, the Node authority at `REACTIVE_ENGINE_URL`, with `REACTIVE_ENGINE_TOKEN`;
3. otherwise, none: every call answers `AUTHORITY_NOT_CONFIGURED` (503).

| Authority          | What it is                                                                   | Data                                                      | Use for                                 |
| ------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------- |
| **Node process**   | the process `reactive dev` starts, on a loopback port with an internal token | SQLite in `--state-dir` (`.data/authority` by default)    | development, tests, CI, a single server |
| **Durable Object** | one object of the class `ReactiveAuthority`, over the object's own SQLite    | the object's storage, and your D1 where your schema is D1 | deployments on Cloudflare               |

The authority keeps its own records (the demo's sessions, operation receipts, kept views); your
tables are in your database.

### The Node authority

Start it from your app's root, then start Next.js with its address and token:

```sh
export REACTIVE_ENGINE_TOKEN="$(openssl rand -hex 32)"
export REACTIVE_ENGINE_PORT=4011

node node_modules/@arkorlab/reactive-state/src/cli/authority.ts .reactive src --state-dir /var/lib/my-app/authority &
REACTIVE_ENGINE_URL=http://127.0.0.1:4011 pnpm next start
```

`authority.ts <outDir> <srcDir>` takes:

| Option                     | Does                                                                           |
| -------------------------- | ------------------------------------------------------------------------------ |
| `--state-dir <dir>`        | where the authority keeps its database; `.data/authority` unless given         |
| `--memory`                 | keeps it in memory, gone with the process                                      |
| `--no-share-views`         | shares no route's view among visitors                                          |
| `--no-share-children`      | renders no component once for every viewer: every render is the session's own  |
| `--no-shell-views`         | answers no route's visitors with its shell; every page renders for its request |
| `--test-mode`              | the authority's test mode; never for anything served                           |
| `--operations <id>=<file>` | runs a module of server operations beside the app's, under `<id>`, repeatable  |

It prints `authority <url>` once it listens. `SIGINT` and `SIGTERM` close it cleanly.
`REACTIVE_ENGINE_TOKEN` and `REACTIVE_ENGINE_PORT` (a decimal from 0 to 65535) are required.

> [!WARNING]
> `REACTIVE_ENGINE_TOKEN` is the only thing that keeps others from calling the Node authority as
> your server. It listens on a loopback address alone, so run Next.js on the same machine. Never
> forward its port, and keep the token secret.

### The Durable Object authority

The compile writes `.reactive/durable-object.mjs`:

```js title=".reactive/durable-object.mjs"
import { authorityObject } from '@arkorlab/reactive-state/cloudflare';

import * as application from './authority.mts';

export const ReactiveAuthority = authorityObject(application);
```

What the deployment provides:

- the class `ReactiveAuthority`, bound to your Next.js Function as the Durable Object namespace
  `REACTIVE_AUTHORITY`, with the `nodejs_compat` compatibility flag;
- where your schema is SQLite, the D1 database your `reactiveDb` opens;
- the object's variables, below.

A host that imports the object from a module of its own choosing names that module in
`REACTIVE_AUTHORITY_MODULE` as it builds. The compile then writes a one-line module there, which
re-exports `ReactiveAuthority`, and refuses to write over a file of yours at that path. An
application that needs more than the registry (a constructor of its own, a connection to a D1 that
is made as the object starts) writes a module of its own from the same registry and has its host
register that: see [On Cloudflare](../../packages/reactive-state/README.md#on-cloudflare).

`authorityObject(application, options)` takes these options:

```js
export const ReactiveAuthority = authorityObject(application, {
  onError(error, event, env) {
    console.error(event.kind, error);
  },
  externalPollMs: 1000,
});
```

| Option           | Default | Does                                                                                     |
| ---------------- | ------- | ---------------------------------------------------------------------------------------- |
| `onError`        | none    | your hook for the authority's errors, given the object's environment as a third argument |
| `externalPollMs` | 1000    | how often each followed store's change log is read while a stream follows                |

`AUTHORITY_OBJECT_NAME` from `@arkorlab/reactive-state/cloudflare` is the name of the one object
every call reaches.

## Environment variables

| Variable                          | Read by                                        | Holds                                                                                                                                               |
| --------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REACTIVE_ENGINE_URL`             | Next.js server                                 | the Node authority's address (`http://127.0.0.1:4011`)                                                                                              |
| `REACTIVE_ENGINE_TOKEN`           | Next.js server, Node authority, Durable Object | the internal token the authority's own routes take; the Durable Object presents it to your app's routes, and shares no view without it and its site |
| `REACTIVE_ENGINE_PORT`            | Node authority                                 | the port to listen on; `reactive dev` uses 4011 unless set                                                                                          |
| `REACTIVE_AUTHORITY_LOCATION`     | Next.js server                                 | where the Durable Object is placed when first made: near your data, if that is not near your visitors                                               |
| `REACTIVE_SITE_URL`               | Durable Object                                 | your app's origin, which the object asks for the pages a shared view's artifacts are made of                                                        |
| `REACTIVE_ACCESS_BYPASS`          | Durable Object                                 | a bypass of your site's access protection, if it has one                                                                                            |
| `REACTIVE_ACCESS_BYPASS_HEADER`   | Durable Object                                 | the header that bypass is sent in; without it, none is sent                                                                                         |
| `REACTIVE_DIAGNOSTICS`            | Durable Object, Node authority                 | `on` logs what the authority follows and counts, at most once a minute                                                                              |
| `DATABASE_URL`                    | `reactiveDb`                                   | your PostgreSQL server; unset or empty opens PGlite, one process at a time                                                                          |
| `PGLITE_DIR`                      | `reactiveDb`                                   | PGlite's directory; `.data/pglite` unless set                                                                                                       |
| `D1_FILE`                         | `reactiveDb`, on Node                          | the SQLite file a D1 schema uses locally; `.data/d1.sqlite` unless set                                                                              |
| `NEXT_ADAPTER_PATH`               | `next build`                                   | the build adapter's absolute path: `$PWD/node_modules/@arkorlab/reactive-state/src/next/adapter.ts`                                                 |
| `REACTIVE_STATE_PLATFORM_ADAPTER` | the build adapter                              | your host's own Next.js adapter, which the build adapter wraps                                                                                      |
| `REACTIVE_STATE_EDGE_GATE`        | the build adapter                              | `1` where the host's edge binds the route gate, so shared routes are served as one artifact                                                         |
| `REACTIVE_AUTHORITY_MODULE`       | the compile                                    | where the host imports the Durable Object from, from the app's root                                                                                 |

Your own secrets, such as the session secret, are yours to name.

## Errors from the authority

The authority logs its faults with `console.error`. Given an `onError` hook (an option of
`authorityObject` above, and of `startAuthority` where your own host starts the Node authority), it
tells the hook instead. The hook changes no answer, and an error it throws is logged and goes no
further.

| `event.kind`  | Fields                          | What failed                                                                          |
| ------------- | ------------------------------- | ------------------------------------------------------------------------------------ |
| `operation`   | `module`, `name`, `operationId` | a server operation threw something other than a refusal, or faulted                  |
| `render`      | `component`                     | a component's render faulted: a page's, a shared route's, a write's replay, a site's |
| `route`       | `route`                         | a route middleware's guard faulted                                                   |
| `log`         |                                 | a followed store's change log could not be read, ingested or scheduled               |
| `commit`      |                                 | a commit listener threw; the commit stands                                           |
| `shared-view` |                                 | a route's shared view could not make its artifacts                                   |

On your Next.js server, read refusals and operation outcomes from error digests: see
[Errors and status](errors-and-status.md#errors-in-your-own-logs).

## A new version

When you deploy a new build, pages still open on the old one find that their code no longer matches
the authority's: their writes are refused with `BUILD_MISMATCH`, `useReactiveStatus().mismatched`
turns `true`, and the page's notice asks the reader to reload.
