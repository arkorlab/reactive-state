# What is reactive-state?

reactive-state lets a Next.js page show and edit server data as if it were `useState`, while the
server stays in charge of who may see and change it, and every open page stays up to date on its
own.

## The problem

A page that shows shared data and lets people change it usually needs all of this:

- an API route or Server Action for each read and each write;
- the same permission checks written again in every one of them;
- a client cache, loading and error states, and optimistic updates that roll back on failure;
- a way to tell every other open page that something changed (polling, websockets, a realtime
  service), and to keep that channel from leaking data a viewer may not see.

Each of those is a place where the read check and the write check drift apart, or where a page
shows something stale.

## What reactive-state does instead

You write one component, in ordinary React and TypeScript, in a file named `*.reactive.tsx`. Your
data stays in your own [Drizzle](https://orm.drizzle.team/) schema:

```tsx title="src/components/task-title.reactive.tsx"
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

From that one file:

- **The read is checked.** The authority runs `requireRole` before it renders the component. A
  session that fails it sees nothing of it.
- **The write is checked by the same code.** When someone types, the authority runs `requireRole`
  again, as it is now, before it accepts the new title. There is no second permission check to
  forget.
- **The page feels local.** The input shows the new value at once; the authority confirms it a
  moment later.
- **Every page stays current.** Every other page showing that title, in any tab, for any user who
  may see it, shows the new value without a reload.
- **Nothing private reaches the browser.** The permission check and `db` run on the authority only.
  The compiler refuses a component whose browser code would read them.

A page renders the component like any other: `<TaskTitle projectId="p1" taskId="t1" />`.

## The model in one paragraph

A compiler splits each `.reactive.tsx` component into a **server part** (your checks and reads, run
by the authority), the **states** it binds, and a **Client Component** that holds nothing of the
server's. The **authority** is one server process (a Node process in development; in production a
Node process or a Cloudflare Durable Object) that runs the server parts, follows your tables'
change log, and renders a page's whole tree of reactive components in one call. It answers with a
**frame**: the rendered tree and the values at one revision. The page shows the frame, sends writes
back, and follows an event stream that tells it when a newer frame would show something else.

Read [How it works](../concepts/how-it-works.md) for the full picture.

## When to use it

reactive-state fits pages where several people see and change the same records, and where who may do
what matters:

- team dashboards, admin panels and back offices;
- settings and permission screens shared by a team;
- boards, lists and status pages that several people watch at once;
- forms over records that someone else may be editing too;
- public pages that show a live subset of private data.

## When not to use it

- **Rich collaborative text.** A column holds a whole value (text, a number or a boolean). Two
  people typing in the same field do not merge keystroke by keystroke; the authority applies each
  write in turn, and the last one wins.
- **High-frequency realtime** such as cursors, games or audio. Writes go through the authority and
  its checks; that is the point, and it is not a 60-per-second channel.
- **Offline-first apps.** The authority decides. A page that cannot reach it waits, and says so
  (see [Errors and status](../guides/errors-and-status.md)).
- **Live state outside the Next.js App Router.** A reactive root renders in an App Router page, and
  the authority that keeps it live runs with Next.js and Turbopack: a webpack build is not
  supported. vinext, Waku and rshono can compile components too, but without an authority and so
  without live updates: see [A build without an authority](../guides/no-authority.md).
- **State that is only the browser's.** A modal's open flag needs plain `useState`. A reactive
  component's browser part can hold such state too, with React's own `useState`.

## How it compares

|                             | Server Actions and revalidation | A client cache over API routes | A realtime database SDK | reactive-state                   |
| --------------------------- | ------------------------------- | ------------------------------ | ----------------------- | -------------------------------- |
| Where access rules live     | each action and each page       | each route                     | separate rules language | the component's own code         |
| Read rule = write rule      | by discipline                   | by discipline                  | by discipline           | by construction (replayed)       |
| Optimistic writes           | by hand                         | by hand or by library          | built in                | built in                         |
| Other open pages update     | on their next navigation        | by polling or a socket         | built in                | built in, per viewer's access    |
| What the browser may import | anything                        | anything                       | the database client     | only what the compiler can check |

## What you need

- Next.js 16 with the App Router, building with Turbopack (tested with Next.js 16.5.2). The build
  adapter turns Cache Components on where your config says nothing of them.
- React 19.3 (tested with 19.3.1).
- Node.js 24.15 or later (the repository itself develops on Node 26).
- Your tables as a Drizzle schema: PostgreSQL (PGlite in development, or a server), or SQLite on
  Cloudflare D1.
- Your code under `src/`, unless you [configure another folder](../reference/configuration.md).
- TypeScript. The compiler reads your sources with TypeScript 7.1's syntax API, which the package
  brings itself. Your project's own `tsc` reads the package's sources with
  `allowImportingTsExtensions` (see the [quickstart](quickstart.md#point-typescript-at-your-sources)).

## Next steps

<!-- cards -->

- [Quickstart](quickstart.md) — From a Next.js app to a value that updates live in two tabs.
- [Tutorial](tutorial.md) — A shared task list with members, permissions and server operations.
- [How it works](../concepts/how-it-works.md) — Compile, authority, frames and writes.

<!-- /cards -->
