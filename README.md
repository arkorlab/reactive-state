# reactive-state

**Shared, permission-checked server data in Next.js, written like `useState`, live on every open
page.**

> [!NOTE]
> Pre-release: not on npm yet. See [Try it](#try-it) for how to follow along with the example app in
> this repository.

You write one React component. Its own code says who may see a value and who may change it. A server
process, the _authority_, runs that code on every render and on every write, and every page showing
the value updates on its own. You don't write an API route, a second permission check, a client cache, optimistic
rollback, or a websocket channel.

```tsx
// src/components/task-title.reactive.tsx
import { useReactiveState } from '@arkorlab/reactive-state';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export default async function TaskTitle({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}) {
  await requireRole(projectId, 'editor'); // who is asking, and what they may do: your own code

  const row = db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
  const [title, setTitle] = useReactiveState(row.title);

  return <input value={title} onChange={(event) => setTitle(event.currentTarget.value)} />;
}
```

That file is the whole feature:

- **Reads are checked.** `requireRole` runs on the server before the component renders. A session
  that fails it sees nothing.
- **Writes are checked by the same code.** When someone types, the server runs that line again, as
  it is now, before it accepts the new title. You can't forget the write's check, because it is
  the read's check.
- **The input feels local.** The new value shows at once, and the server confirms it a moment later.
- **Other pages stay current.** Every page showing that title, in any tab, for any user allowed to
  see it, shows the new value without a reload.
- **Nothing private reaches the browser.** The check and `db` stay on the server. The compiler
  refuses a component whose browser code would read them.

A page renders it like any other component, inside `<Suspense>` as it reads the session:
`<TaskTitle projectId="p1" taskId="t1" />`.

## What it is for

Use reactive-state for screens where several people see and change the same records, and where who
may do what matters:

- team dashboards, admin panels and back offices;
- boards, lists and status pages that several people watch at once;
- settings and permission screens shared by a team;
- forms over records that someone else may be editing too.

It is not for collaborative rich text, cursors or games (writes go through the server's checks,
one at a time), offline-first apps, state that is only the browser's (use `useState`), or live
state outside Next.js with the App Router and Turbopack (other frameworks can compile components
[without an authority](docs/guides/no-authority.md), and so without live updates).

## What it replaces

|                             | Server Actions and revalidation | A client cache over API routes | reactive-state                    |
| --------------------------- | ------------------------------- | ------------------------------ | --------------------------------- |
| Where access rules live     | each action and each page       | each route                     | the component's own code          |
| Read rule = write rule      | by discipline                   | by discipline                  | by construction: the same code    |
| Optimistic updates          | by hand                         | by hand or by a library        | built in                          |
| Other open pages update     | on their next navigation        | by polling or a socket         | built in, filtered by each viewer |
| What the browser may import | anything                        | anything                       | only what the compiler can check  |

## How it works

```text
                    compile
  *.reactive.tsx  ---------->  server part + states          Client Component
                                         |                           |
                                         v                           v
                                +-----------------+   frame    +----------+
                                |  the authority  |  ------->  |          |
                                |                 |   write    | the page |
                                | (owns the data, |  <-------  |          |
                                |  runs checks)   |  changed   |          |
                                |                 |  ------->  |          |
                                +-----------------+            +----------+
```

1. **A compiler** splits each `.reactive.tsx` file into a server part, the states it binds, and a
   Client Component. It refuses, with a message, any component whose browser code would reach
   server values.
2. **The authority** owns the data and runs your server parts. It renders a page's whole tree of
   reactive components in one call, so the first byte is never delayed by a chain of requests. In
   development it is a Node process. In production it is a Node process or a Durable Object.
3. **The page** shows the authority's frame, applies writes optimistically, sends them to the
   authority (which runs the same checks again), and follows an event stream that says when a newer
   frame would show it something else.

## Try it

> [!IMPORTANT]
> reactive-state is pre-release. The repository is being assembled in small, reviewed pull
> requests, nothing is published to npm yet, and the compiled subset and the protocol may change
> before `1.0`.

Requirements:

- Next.js 16 with the App Router, Turbopack and Cache Components (tested with 16.5.2);
- React 19.3 (tested with 19.3.1);
- Node.js 24.15 or later;
- your code under `src/`, unless you configure another folder.

- **[Quickstart](docs/getting-started/quickstart.md)**: from a Next.js app to a value that
  updates live in two tabs.
- **[Tutorial](docs/getting-started/tutorial.md)**: a shared to-do list with members,
  permissions and server operations.
- **[The fixture application](fixtures/next-project-todo/)**: every file of a working app.

To have a coding agent (Claude Code, Cursor, Codex…) set it up for you, paste this into it:

```text
You are working in my Next.js (App Router) application. Set up reactive-state
(@arkorlab/reactive-state) in it, following its documentation. Read these pages first and follow
them rather than your memory:
- https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/what-is-reactive-state.md
- https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/quickstart.md
- https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/reference/compiler-rules.md
Check the requirements on the quickstart page first; if something does not match, stop and tell me.
The package is pre-release: if it cannot be installed from the registry, stop and tell me rather
than copying its sources. Fix every refusal the compiler reports by changing my component, never by
working around it. Report what you changed, file by file.
```

## Documentation

The [documentation](docs/README.md) covers everything the package does, with a prompt for your
coding agent on every page you act on. `pnpm docs:build` builds it as a site into `dist/docs`.

- **Concepts:** [how it works](docs/concepts/how-it-works.md),
  [reactive components](docs/concepts/reactive-components.md),
  [state and updates](docs/concepts/state.md), [authorization](docs/concepts/authorization.md),
  [server operations](docs/concepts/server-operations.md),
  [live updates](docs/concepts/live-updates.md).
- **Guides:** [adding it to an existing app](docs/guides/adopt-in-existing-app.md),
  [database: Drizzle, PostgreSQL and D1](docs/guides/drizzle.md),
  [authentication](docs/guides/authentication.md), [deployment](docs/guides/deployment.md),
  [a build without an authority](docs/guides/no-authority.md),
  [troubleshooting](docs/guides/troubleshooting.md).
- **Reference:** [API](docs/reference/api.md), [CLI](docs/reference/cli.md),
  [compiler rules](docs/reference/compiler-rules.md), [limits](docs/reference/limits.md),
  [error codes](docs/reference/error-codes.md).

## Repository

| Path                                                        | What it holds                                                  |
| ----------------------------------------------------------- | -------------------------------------------------------------- |
| [`packages/reactive-state`](packages/reactive-state/)       | The package: compiler, authority, runtime and Next.js adapter  |
| [`fixtures/next-project-todo`](fixtures/next-project-todo/) | A complete application the package's tests compile             |
| [`docs`](docs/)                                             | The documentation, in Markdown                                 |
| [`tools`](tools/)                                           | The documentation site's generator and the repository's checks |

[CONTRIBUTING.md](CONTRIBUTING.md) is the guide to working on it, [AGENTS.md](AGENTS.md) the notes
for changing the compiler, and [SECURITY.md](SECURITY.md) how to report a vulnerability.

## License

Licensed under either of the [MIT license](LICENSE-MIT) or the
[Apache License, Version 2.0](LICENSE-APACHE), at your option.
