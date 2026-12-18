# reactive-state documentation

Server-owned React state for Next.js. You write an ordinary React component; its own code says who
may read each value and who may change it; a server authority enforces that on every render and
every write; and every open page that shows the value updates live.

> [!IMPORTANT]
> reactive-state is pre-release. Nothing is published to npm yet, and the compiled subset and the
> protocol may still change shape before `1.0`. These pages describe the API as it stands on `main`.

```prompt title="Set up reactive-state in this Next.js app"
You are working in my Next.js (App Router) application. Set up reactive-state
(@arkorlab/reactive-state) in it, following its documentation.

Read these pages first, in this order, and follow them rather than your memory:
- https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/what-is-reactive-state.md
- https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/quickstart.md
- https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/reference/compiler-rules.md

Then:
1. Check the requirements on the quickstart page (Next.js 16 with Turbopack, React 19.3, Node 24.15
   or later, the App Router, code under `src/`, default page extensions). If something does not
   match, stop and tell me what differs instead of changing it.
2. Check whether @arkorlab/reactive-state can be installed from the registry. It is pre-release; if
   it cannot, stop and tell me, and do not vendor or copy the package's sources.
3. Follow the quickstart: install it with `drizzle-orm`, `@electric-sql/pglite` and `drizzle-kit`,
   add the tsconfig `paths` for `@/*` and `allowImportingTsExtensions`, declare a Drizzle schema and
   `src/db.ts` (`reactiveDb`), write a seed and generate the migration, write one `.reactive.tsx`
   component that binds a column of a row, render it from a page beside the demo sign-in buttons,
   and start the app with `pnpm exec reactive dev`.
4. Run the compile and fix every refusal it reports by changing my component, as the compiler
   rules page explains. Never silence a refusal.
5. Report what you changed, file by file, and how I can see a value update live in two tabs.
```

## Start here

<!-- cards -->

- [What is reactive-state?](getting-started/what-is-reactive-state.md) — The problem it solves, the
  model in one page, and when not to use it.
- [Quickstart](getting-started/quickstart.md) — Install it, declare a table, write one component and
  watch it update live in two tabs.
- [Tutorial: a shared task list](getting-started/tutorial.md) — Build a small multi-user app with
  permissions, server operations and live lists.
- [How it works](concepts/how-it-works.md) — The compiler, the authority, frames and writes, from
  the first byte to the last update.

<!-- /cards -->

## Concepts

<!-- cards -->

- [Reactive components](concepts/reactive-components.md) — The server part, the state and the JSX
  of a `.reactive.tsx` file.
- [State and updates](concepts/state.md) — `useReactiveState` for a column of a row and for
  page-local values.
- [Authorization](concepts/authorization.md) — Access control written as ordinary code, and replayed
  for every write.
- [Server operations](concepts/server-operations.md) — `'use server'` functions that run in the
  authority, as the session's user, with your own Drizzle.
- [Live updates](concepts/live-updates.md) — Frames, revisions, the event stream and the page's
  status.
- [Modules](concepts/modules.md) — Which code runs where, and what each kind of module may import.
- [Sharing and caching](concepts/sharing-and-caching.md) — Per-request and shared renders, and
  prefetching roots.

<!-- /cards -->

## Guides

<!-- cards -->

- [Add to an existing app](guides/adopt-in-existing-app.md) — Convert one screen and leave the rest
  of your app as it is.
- [Database: Drizzle, PostgreSQL and D1](guides/drizzle.md) — Your own schema, followed by the
  authority: reads, bound rows, writes, migrations.
- [Authentication](guides/authentication.md) — Replace the demo sign-in with your own sessions.
- [Route middleware](guides/route-middleware.md) — Guard every route under a directory.
- [Errors and status](guides/errors-and-status.md) — Refused renders, operation outcomes and the
  page's status.
- [Deployment](guides/deployment.md) — The Node authority, the Durable Object authority and CI.
- [A build without an authority](guides/no-authority.md) — Let Next.js, vinext, Waku or rshono
  render the components themselves.
- [Troubleshooting](guides/troubleshooting.md) — The compiler's common refusals, and how to fix
  them.

<!-- /cards -->

## Reference

<!-- cards -->

- [API reference](reference/api.md) — Every entry point and export of the package.
- [Configuration](reference/configuration.md) — `withReactiveState`'s options, paths and files.
- [CLI](reference/cli.md) — `reactive dev`, the compiler and the authority process.
- [Compiler rules](reference/compiler-rules.md) — What a `.reactive.tsx` component may be, and what
  each refusal means.
- [Limits](reference/limits.md) — Every bound, and what happens past it.
- [Error codes](reference/error-codes.md) — Every refusal's status and code.
- [Glossary](reference/glossary.md) — The words these pages use.

<!-- /cards -->

## Working with an AI agent

Every page that asks you to do something has a **Copy prompt** button. Paste the prompt into Claude
Code, Cursor, Codex or any other coding agent: it names the pages to read, the steps, the checks to
run and what to report. Every page is also available as Markdown; [`llms.txt`](ai/agents.md#llmstxt)
indexes them, and `llms-full.txt` holds every page in one file. See [Build with an AI agent](ai/agents.md).
