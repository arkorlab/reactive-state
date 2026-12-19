# API reference

Every entry point of `@arkorlab/reactive-state` an application imports, what it is for, and what it
exports. The package is published as its TypeScript sources; your build compiles them. Each entry is
a subpath of the package's `exports`; the package README's table
([What is in it](../../packages/reactive-state/README.md#what-is-in-it)) lists them all.

| Entry                                     | Import it in                                                              | For                                        |
| ----------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------ |
| [`.`](#the-package-root)                  | reactive components, custom hooks                                         | `useReactiveState`                         |
| [`/server`](#server)                      | `@/db`, `@/auth`, permission helpers, server operations, route middleware | the user, refusals, `RouteMiddleware`      |
| [`/db`](#db)                              | `@/db`                                                                    | `reactiveDb`, `migrate`                    |
| [`/drizzle`](#drizzle)                    | `@/db`, by hand                                                           | `followDrizzle`, `followedDb`              |
| [`/react`](#react)                        | Client Components, `error.tsx`                                            | status, operation outcomes                 |
| [`/outcome`](#outcome)                    | error tracking                                                            | operation outcomes, with no React          |
| [`/next`](#next)                          | your server: session source, sign-out, logging                            | sessions, expiry of kept roots, refusals   |
| [`/next/config`](#nextconfig)             | `next.config.ts`                                                          | `withReactiveState`                        |
| [`/vite`](#vite) and [`/rspack`](#rspack) | a Vite or Rspack configuration                                            | the plugin of a build without an authority |
| [`/no-authority`](#no-authority)          | what the compile writes                                                   | the roots of a build without an authority  |
| [`/cloudflare`](#cloudflare)              | your Durable Object module                                                | `authorityObject`                          |
| [`/d1`](#d1)                              | a Worker that prunes D1's change log                                      | `pruneChanges`, `d1Executor`               |
| [`/own-changes`](#own-changes)            | a Worker of your own that writes followed tables                          | `ownChanges`                               |
| [`/program`](#program)                    | your types                                                                | `User`, `Json`, `FieldRef`, limits         |

The entries `/client`, `/store`, `/authority`, `/compiler`, `/routing`, `/next/route`,
`/next/adapter`, `/next/compile-on-build`, `/next/generated-elements` and `/next/no-authority` are what
the compile's output, the build adapter and a host import. You do not import them in an application.

## The package root

```ts
import { useReactiveState } from '@arkorlab/reactive-state';
```

```ts
type StateSetter<T> = (next: T | ((value: T) => T)) => void;

function useReactiveState<T extends Value>(field: FieldRef<T>): [T, StateSetter<T>];
function useReactiveState<T>(initial: T | (() => T)): [T, StateSetter<T>];
```

A declaration the compiler reads, with no code behind it: given a field reference
(`db.tasks.where(eq(tasks.id, id)).title`), the state is the column's; given anything else, it is a
local state. The compile replaces the import in what it writes. A build without an authority refuses
a runtime import of it: see [A build without an authority](../guides/no-authority.md). See
[State and updates](../concepts/state.md).

## `/server`

What your own modules are written with. Call what reads the session only while the authority renders a
component or runs a server operation; anywhere else it throws. Never import this module in browser
code.

### The user

| Export                                 | Does                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `requireUser(): Promise<User>`         | the session's user; the authority's 401 (`UNAUTHENTICATED`) when there is none  |
| `currentUser(): Promise<User \| null>` | the session's user, or `null`. Renders the component for the request either way |

### Refusals

| Export                          | Does                                                                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forbidden(message?): never`    | refuses with 403 (`FORBIDDEN`). In a render, nothing renders in the component's place; in an operation, refuses it                                                                                                          |
| `refuse(code, message?): never` | refuses an operation with 422 and a code of yours (`[A-Z][A-Z0-9_]*`, 64 characters at most, not reserved), if thrown before a statement that may have written your tables; after, the operation fails (`OPERATION_FAILED`) |

### Server operations

| Export                          | Does                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `changeSession(change): void`   | asks your `sessionChange` to change the session after the operation succeeds. JSON, 4 KiB at most, once |
| `prepared(): Json \| undefined` | what your `prepareOperation` hook answered for this operation                                           |

See [Server operations](../concepts/server-operations.md) and
[Authentication](../guides/authentication.md).

### Route middleware

```ts
type RouteMiddleware<
  Params extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
> = (
  context: Readonly<{ request: Request; params: Readonly<Params> }>,
  next: () => Promise<Response>,
) => Promise<Response>;
```

See [Route middleware](../guides/route-middleware.md).

Types: `AnyDatabase` (what `@/db` declares), and from `/program`: `FieldRef`, `Json`, `User`, `Value`.

## `/db`

| Export                         | Does                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `reactiveDb(schema, options?)` | opens the database for the schema's dialect; answers a promise of `{ orm, db }` |
| `migrate(db, folder)`          | runs Drizzle's migrations from `folder`, on Node                                |

Options (`ReactiveDbOptions`): `store` (`'sql'`), `namespace` (`'reactive_state'`, PostgreSQL alone)
and `binding` (the D1 binding's name, where a deployment has several). It answers a promise of a
`ReactiveDb`: `orm` reads and writes your tables with Drizzle, and `db` is what the authority is
given; of each table it holds `db.<table>.where(condition)`, the row a condition names, whose columns
a state binds. Under the `workerd` export condition, `/db` opens the Worker's D1 binding. See
[Database: Drizzle, PostgreSQL and D1](../guides/drizzle.md).

## `/drizzle`

| Export                            | Does                                                              |
| --------------------------------- | ----------------------------------------------------------------- |
| `followDrizzle(schema, options?)` | declares every table of a PostgreSQL or SQLite schema as followed |
| `followedDb(...follows)`          | the database the authority is given, of one or more follows       |

Options (`FollowDrizzleOptions`): `store` and `namespace`, as `/db`'s. A PostgreSQL schema answers
a `DrizzleFollow`: `client(connection)` wraps a PGlite or a `pg.Pool` so that renders note what they
read, `captureSql()` lists the statements that make the change log and its triggers, `channel` is
the notification channel, and `prune(client, before)` discards old log entries. A SQLite schema (D1)
answers a `DrizzleD1Follow`, which has `client(binding)`, `captureSql()` (run its statements in one
D1 batch) and `prune(binding, before)`, and no channel. `OfSqlite<S>` is the type that tells the two
schemas apart. See
[A database of follows](../../packages/reactive-state/README.md#a-database-of-follows).

## `/react`

For the browser. A `'use client'` module.

| Export                             | Does                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------ |
| `useReactiveStatus(): StoreStatus` | the page's status: `pending`, `error`, `offline`, `revoked`, `mismatched`, `primary` |
| `operationOutcome(error)`          | `'refused'`, `'unknown'`, or `undefined` for an error that is no operation's         |
| `operationRefusal(error)`          | `{ code }` of a refused operation, or `undefined`                                    |
| `LiveRoot`                         | the Client Component a root renders in; the compile's output renders it              |

Types: `StoreStatus`, `OperationOutcome`, `OperationRefusal`, `LiveRootProps`.

`useReactiveState`, `useSites`, `stateOf`, `localOf`, `slotOf` and their types (`StateInput`,
`LocalStateInput`, `ReactiveSetter`, `ClientPartProps`, `Sites`) are what the compiled Client
Components import. Write `useReactiveState` from the package root in your sources.

## `/outcome`

`operationOutcome`, `operationRefusal` and their types, from a module that imports nothing: for an
error-tracking hook whose bundle should hold no React.

## `/next`

For your Next.js server.

### Sessions

| Export                             | Does                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `type SessionSource`               | `() => AssertedSession \| null \| Promise<AssertedSession \| null>`: how your app reads its own session |
| `sessionKey(secret, appSessionId)` | a promise of an HMAC-SHA256 of your session's id under `secret`, base64url (43 characters)              |
| `endSession(key)`                  | ends every session asserted under `key`, and their streams: your sign-out                               |
| `type SessionChange`               | `(change: Json) => void \| Promise<void>`: applies an operation's `changeSession`                       |
| `type OperationPreparation`        | `(operation: OperationToPrepare) => unknown`: prepares an operation on your server                      |
| `type OperationToPrepare`          | `{ module, name, args }`                                                                                |

`AssertedSession`, what a `SessionSource` answers, is `{ id: string; user: string; expires: number }`,
where `id` and `user` are 1 to 64 letters, digits, `_` or `-`. The package does not export it by that
name: write `NonNullable<Awaited<ReturnType<SessionSource>>>` where you need the type. See
[Authentication](../guides/authentication.md#your-own-sessions).

### Kept roots

| Export                        | Does                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------- |
| `expireKeptRootsOfUser(user)` | expires every root the deployment's cache keeps for any session of `user`     |
| `expireKeptRoots(source?)`    | expires the roots kept for the request's own session; a Server Action's alone |
| `keptRootTag(session)`        | a promise of the cache tag of a session's kept roots                          |
| `keptUserTag(user)`           | a promise of the cache tag of a user's kept roots                             |
| `keptSessionOf(session)`      | the session whose roots the cache may keep, or `null`                         |

See [Sharing and caching](../concepts/sharing-and-caching.md).

### Refusals

| Export                    | Does                                                                        |
| ------------------------- | --------------------------------------------------------------------------- |
| `authorityRefusal(error)` | `{ status, code }` of a root's refused render, read from the error's digest |
| `type AuthorityRefusal`   | `{ status: number; code: string }`: what `authorityRefusal` answers         |
| `operationRefusal(error)` | as `/react`'s                                                               |
| `OperationError`          | the class of an operation's failure the stubs throw                         |

### What the compile's output calls

`renderRoot`, `viewRoot`, `updateField`, `operate`, `authority`, `requestSession`, `routeSession`,
`renderSharedChild`, `renderShellOuter`, `shellCounts`, `EVENTS_PATH`
(`/api/reactive-state/events`), and the types `RenderRootOptions`, `RootProps`, `ViewAnswer`,
`Elements`, `ShellCounts`, `ShellOuterProps`, `ShellOuterRendering`.

## `/next/config`

```ts
function withReactiveState(nextConfig?: NextConfig, options?: ReactiveStateOptions): NextConfig;
```

Adds the Turbopack rule that hands a page the root entry for a `.reactive` import, and this package
to what Next.js compiles. `ReactiveStateOptions` is the type of its options; see
[Configuration](configuration.md) for every one.

The module's other exports (`loaderOptions`, `reactiveRule`, `withRule`, `requirePageExtensions`,
`requirePrefetchLife`, `instantRule` and the like) are what the build adapter and the loader use to
read and check the same configuration. An application does not call them.

## `/vite`

`reactiveState(options?)`: the Vite plugin of a build without an authority (vinext, Waku or another
framework of React Server Components on Vite). List it before the framework's plugins. Options
(`ReactiveStateViteOptions`): `src`, `out`, `app` and `tsconfigPath`; see
[Configuration](configuration.md#the-plugins-of-a-build-without-an-authority).

## `/rspack`

`reactiveState(options?)`: what adds the package's rule to a configuration of Rspack's, as the
function rshono's `rspack` hook takes. Options (`ReactiveStateRspackOptions`): `projectDir`, `src`,
`out`, `app`, `tsconfigPath` and `skip`.

## `/no-authority`

`clientPart` and `renderPart`: what a root of a build without an authority renders its client part
with. The compile writes them into each `<id>.root.tsx`; you do not call them. `/no-authority/client`
(for the browser) holds `ClientPartProps` and `slotOf`, which generated clients and views import.

## `/cloudflare`

| Export                                   | Does                                                   |
| ---------------------------------------- | ------------------------------------------------------ |
| `authorityObject(application, options?)` | the Durable Object class of the authority              |
| `AUTHORITY_OBJECT_NAME`                  | the name of the one object every call reaches          |
| `pruneChanges(executor, before)`         | discards D1 change-log entries written before `before` |
| `d1Executor(database)`                   | a `D1Executor` of a D1 binding                         |

Options of `authorityObject` (`AuthorityObjectOptions`): `onError`, and `externalPollMs` (how often a
store's change log is read while a stream follows: a second unless given). Types: `AuthorityApplication`,
`AuthorityObject`, `AuthorityObjectClass`, `AuthorityObjectOptions`, `AuthorityStats`, `AuthorityEnv`,
`D1Executor`. See [Deployment](../guides/deployment.md#the-durable-object-authority) and
[On Cloudflare](../../packages/reactive-state/README.md#on-cloudflare).

## `/d1`

`pruneChanges`, `d1Executor` and `D1Executor`, without the Durable Object.

## `/own-changes`

`ownChanges(binding)`: for a Worker of your own that writes followed D1 tables, the changes its own
writes made, as the authority reads them.

## `/program`

Types and constants the protocol shares:

| Export           | Is                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `User`           | `{ id: string }`                                                                                           |
| `Value`          | `boolean \| number \| string`: what one column a state binds holds                                         |
| `Json`           | a JSON value                                                                                               |
| `FieldRef<T>`    | a reference to one column of one row, for `useReactiveState`                                               |
| `RowWrite`       | `'written' \| 'absent' \| 'taken' \| 'invalid' \| 'denied'`: what the database said of a bound row's write |
| `VIEW_LIMITS`    | the bounds of a dynamic view: see [Limits](limits.md)                                                      |
| `REQUEST_LIMITS` | `{ arguments: 262144, captures: 4096 }`                                                                    |
| `PREPARED_LIMIT` | `4096`: the bytes of a preparation's JSON                                                                  |
| `SESSION_COOKIE` | `'reactive_session'`: the demo sessions' cookie                                                            |

The module's other exports (`Frame`, `ViewRequest`, `RootRequest`, `ComponentProgram`, `ChangeEvent`,
`PROTOCOL_VERSION` and the rest) are the protocol between a page, your Next.js server and the
authority, which the compile's output and the runtime are written in. They change with the protocol
before `1.0`; an application does not need them.
