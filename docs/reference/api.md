# API reference

Every entry point of `@arkorlab/reactive-state`, what it is for, and what it exports. The package is
published as its TypeScript sources; your build compiles them.

| Entry                          | Import it in                                                              | For                                      |
| ------------------------------ | ------------------------------------------------------------------------- | ---------------------------------------- |
| `framework/react`              | reactive components, custom hooks                                         | `useReactiveState`                       |
| [`/server`](#server)           | `@/db`, `@/auth`, permission helpers, server operations, route middleware | the database, the user, refusals         |
| [`/react`](#react)             | Client Components, `error.tsx`                                            | status, operation outcomes               |
| [`/outcome`](#outcome)         | error tracking                                                            | operation outcomes, with no React        |
| [`/next`](#next)               | your server: session source, sign-out, logging                            | sessions, expiry of kept roots, refusals |
| [`/next/config`](#nextconfig)  | `next.config.ts`                                                          | `withReactiveState`                      |
| [`/db`](#db)                   | `@/db`                                                                    | `reactiveDb`, `migrate`                  |
| [`/drizzle`](#drizzle)         | `@/db`, by hand                                                           | `followDrizzle`, `followedDb`            |
| [`/cloudflare`](#cloudflare)   | your Durable Object module                                                | `authorityObject`                        |
| [`/d1`](#d1)                   | a Worker that prunes D1's change log                                      | `pruneChanges`, `d1Executor`             |
| [`/own-changes`](#own-changes) | a Worker of your own that writes followed tables                          | `ownChanges`                             |
| [`/program`](#program)         | your types                                                                | `User`, `Json`, `FieldRef`, limits       |

The entries `/client`, `/bridge`, `/store`, `/authority`, `/compiler`, `/routing`, `/next/route`,
`/next/adapter` and `/next/compile-on-build` are what the compile's output, the build adapter and a
host import. You do not import them in an application.

## `framework/react`

```ts
import { useReactiveState } from 'framework/react';
```

```ts
type StateSetter<T> = (next: T | ((value: T) => T)) => void;

function useReactiveState<T extends Value>(field: FieldRef<T>): [T, StateSetter<T>];
function useReactiveState<T>(initial: T | (() => T)): [T, StateSetter<T>];
```

A declaration the compiler reads: given a field reference (`db.todos.ref(id).title`), the state is the
field's; given anything else, it is a local state. Map `framework/*` to the package's
`src/framework/*.ts` in `tsconfig.json`. See [State and updates](../concepts/state.md).

## `/server`

What your own modules are written with. Call what reads the session or the database only while the
authority renders a component or runs a server operation; anywhere else it throws. Never import this
module in browser code.

### The user

| Export                                 | Does                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `requireUser(): Promise<User>`         | the session's user; the authority's 401 (`UNAUTHENTICATED`) when there is none  |
| `currentUser(): Promise<User \| null>` | the session's user, or `null`. Renders the component for the request either way |

### Refusals

| Export                          | Does                                                                                                                                                                                               |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forbidden(message?): never`    | refuses with 403 (`FORBIDDEN`). In a render, nothing renders in the component's place; in an operation, refuses it                                                                                 |
| `refuse(code, message?): never` | refuses an operation with 422 and a code of yours (`[A-Z][A-Z0-9_]*`, 64 characters at most, not reserved), if thrown before the operation writes; after, the operation fails (`OPERATION_FAILED`) |

### Server operations

| Export                          | Does                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `changeSession(change): void`   | asks your `sessionChange` to change the session after the operation succeeds. JSON, 4 KiB at most, once |
| `prepared(): Json \| undefined` | what your `prepareOperation` hook answered for this operation                                           |

See [Server operations](../concepts/server-operations.md) and
[Authentication](../guides/authentication.md).

### The database

| Export                       | Does                                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `database(tables, options?)` | declares the authority's tables; `options.seed` names the first records                                                                                                                                                         |
| `table(fields, options?)`    | a table; `options.unique` lists groups of fields no two records hold alike; `options.public` the fields `publicView` answers for anyone, and whose changes are delivered to your app (it does not limit what a component shows) |
| `text(options?)`             | well-formed text; `maxLength` (up to `MAX_TEXT_LENGTH`), `default`                                                                                                                                                              |
| `integer(options?)`          | a safe integer; `min`, `max`, `default`                                                                                                                                                                                         |
| `boolean(options?)`          | `true` or `false`; `default`                                                                                                                                                                                                    |
| `MAX_TEXT_LENGTH`            | `2000`, in UTF-16 units                                                                                                                                                                                                         |

A database answers a handle for each table:

| Handle method                                 | Answers                                                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `get(id)`                                     | the record, or `null`                                                                                                                |
| `findMany({ where, orderBy, limit, select })` | the records matching every field in `where`                                                                                          |
| `count({ where })`                            | how many records match                                                                                                               |
| `ref(id)`                                     | a reference to each field of the record, for `useReactiveState`                                                                      |
| `where(condition)`                            | of a Drizzle table only, in place of `ref`: a reference to each column of the one row an `eq` on a primary key or unique index names |
| `insert(fields)`                              | the new record, with the `id` the authority gave it                                                                                  |
| `update(id, patch)`                           | changes the fields given                                                                                                             |
| `delete(id)`                                  | deletes the record                                                                                                                   |

and `db.transaction(body)` runs `body` as the operation's one transaction. See
[Database](../guides/database.md).

Types: `AnyDatabase`, `Database<T>`, `Table<F>`, `TableHandle<F>`, `Field<T>`, `FieldType<F>`,
`RecordOf<F>`, `Where<F>`, `Order<F>`, `Select<F>`, `Selected<F, S>`, `Query<F>`, `Writable<F>`,
`Seed<T>`, and from `/program`: `FieldRef`, `Json`, `User`, `Value`.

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
Components import. Write `useReactiveState` from `framework/react` in your sources.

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

See [Sharing and caching](../concepts/sharing-and-caching.md#keeping-roots-in-the-deployments-cache).

### Refusals

| Export                    | Does                                                                        |
| ------------------------- | --------------------------------------------------------------------------- |
| `authorityRefusal(error)` | `{ status, code }` of a root's refused render, read from the error's digest |
| `type AuthorityRefusal`   | `{ status: number; code: string }`: what `authorityRefusal` answers         |
| `operationRefusal(error)` | as `/react`'s                                                               |
| `OperationError`          | the class of an operation's failure the stubs throw                         |

### What the compile's output calls

`renderRoot`, `viewRoot`, `updateField`, `publicView`, `operate`, `authority`, `requestSession`,
`routeSession`, `EVENTS_PATH` (`/api/reactive-state/events`), and the types `RenderRootOptions`,
`RootProps`, `ViewAnswer`, `Elements`.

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

## `/db`

| Export                         | Does                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `reactiveDb(schema, options?)` | opens the database for the schema's dialect; answers a promise of `{ orm, db }` |
| `migrate(db, folder)`          | runs Drizzle's migrations from `folder`, on Node                                |

Options (`ReactiveDbOptions`): `store` (`'sql'`), `namespace` (`'reactive_state'`, PostgreSQL alone)
and `binding` (the D1 binding's name, where a deployment has several). It answers a promise of a `ReactiveDb`:
`orm` reads and writes your tables with Drizzle, and `db` is what the authority is given. Under the
`workerd` export condition, `/db` opens the Worker's D1 binding. See
[Drizzle, PostgreSQL and D1](../guides/drizzle.md).

## `/drizzle`

| Export                            | Does                                                              |
| --------------------------------- | ----------------------------------------------------------------- |
| `followDrizzle(schema, options?)` | declares every table of a PostgreSQL or SQLite schema as followed |
| `followedDb(follow)`              | the database the authority is given                               |

Options (`FollowDrizzleOptions`): `store` and `namespace`, as `/db`'s. A PostgreSQL schema answers
a `DrizzleFollow`: `client(connection)` wraps a PGlite or a `pg.Pool` so that renders note what they
read, `captureSql()` lists the statements that make the change log and its triggers, `channel` is
the notification channel, and `prune(client, before)` discards old log entries. A SQLite schema (D1)
answers a `DrizzleD1Follow`, which has `client(binding)`, `captureSql()` (run its statements in one
D1 batch) and `prune(binding, before)`, and no channel. `OfSqlite<S>` is the type that tells the two
schemas apart.

## `/cloudflare`

| Export                                   | Does                                                   |
| ---------------------------------------- | ------------------------------------------------------ |
| `authorityObject(application, options?)` | the Durable Object class of the authority              |
| `AUTHORITY_OBJECT_NAME`                  | the name of the one object every call reaches          |
| `pruneChanges(executor, before)`         | discards D1 change-log entries written before `before` |
| `d1Executor(database)`                   | a `D1Executor` of a D1 binding                         |

Types: `AuthorityApplication`, `AuthorityObject`, `AuthorityObjectClass`, `AuthorityObjectOptions`,
`AuthorityStats`, `AuthorityEnv`, `PublicPage`, `D1Executor`. See
[Deployment](../guides/deployment.md#the-durable-object-authority).

## `/d1`

`pruneChanges`, `d1Executor` and `D1Executor`, without the Durable Object.

## `/own-changes`

`ownChanges(binding)`: for a Worker of your own that writes followed D1 tables, the changes its own
writes made, as the authority reads them.

## `/program`

Types and constants the protocol shares:

| Export           | Is                                                                               |
| ---------------- | -------------------------------------------------------------------------------- |
| `User`           | `{ id: string }`                                                                 |
| `Value`          | `boolean \| number \| string`: what one field holds                              |
| `Json`           | a JSON value                                                                     |
| `FieldRef<T>`    | a reference to one field, for `useReactiveState`                                 |
| `RowWrite`       | `'written' \| 'absent' \| 'taken' \| 'invalid' \| 'denied'`: a bound row's write |
| `VIEW_LIMITS`    | the bounds of a dynamic view: see [Limits](limits.md)                            |
| `REQUEST_LIMITS` | `{ arguments: 262144, captures: 4096 }`                                          |
| `PREPARED_LIMIT` | `4096`: the bytes of a preparation's JSON                                        |
| `SESSION_COOKIE` | `'reactive_session'`: the demo sessions' cookie                                  |

The module's other exports (`Frame`, `ViewRequest`, `RootRequest`, `ComponentProgram`, `ChangeEvent`,
`PROTOCOL_VERSION` and the rest) are the protocol between a page, your Next.js server and the
authority, which the compile's output and the runtime are written in. They change with the protocol
before `1.0`; an application does not need them.
