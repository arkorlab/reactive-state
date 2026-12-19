# How it works

reactive-state has three parts: a **compiler** that splits each reactive component, an **authority**
that runs your server code and follows your database, and a **runtime** in the page that shows what
the authority rendered and keeps it current. This page follows one page from its first byte to its
last update.

## The pieces

```text
            build time                                run time
 ┌──────────────────────────┐      ┌──────────────────────────────────────────────┐
 │  src/**/*.reactive.tsx   │      │  Browser                                      │
 │  hooks, 'use server',    │      │   LiveRoot ─ Client Components ─ store        │
 │  shared modules          │      │        ▲ frames       │ writes, view requests │
 └────────────┬─────────────┘      │        │ (event stream)▼                      │
              │ compile            │  Next.js server (your app)                    │
              ▼                    │   root entries, Server Functions, the route   │
 ┌──────────────────────────┐      │        ▲                │ one call per root   │
 │ .reactive/               │      │        │                ▼                     │
 │  *.authority.mts         │─────▶│  Authority (Node process or Durable Object)   │
 │  *.client.tsx, *.view.tsx│      │   your server parts, updates, operations,     │
 │  *.root.tsx, registry    │      │   revisions, sessions, the tables' change log │
 └──────────────────────────┘      └──────────────────┬───────────────────────────┘
                                                      │ your Drizzle reads and writes
                                                      ▼
                                      Your database (PostgreSQL, PGlite or D1)
```

- **Compiler.** Reads every `*.reactive.tsx` file under your source directory, with the custom
  hooks, `'use server'` modules and shared modules they reach, using TypeScript 7.1's syntax API. It
  either refuses (with `file:line:column` and the reason) or writes the whole build into `.reactive/`
  and one route into your app directory. See [What a compile
  writes](../../packages/reactive-state/README.md#what-a-compile-writes).
- **Authority.** One server that runs the server part of each component to render it, runs
  registered updates and server operations, keeps the sessions and a revision number that every
  commit advances, and follows the change log of your tables. It keeps no copy of your data. It is
  a Node process on loopback (what `reactive dev` starts), or a Durable Object on Cloudflare.
- **Runtime.** `LiveRoot` and the store in `@arkorlab/reactive-state/react`, which the compiled Client
  Components read their states from.

The authority is optional: with `authority: false`, Next.js (or another React Server Components
framework) renders each server part itself and nothing follows your data live. See [A build without
an authority](../guides/no-authority.md).

## What the compiler makes of a component

Take a row of the [tutorial](../getting-started/tutorial.md):

```tsx title="src/components/todo-estimate.reactive.tsx"
import { useReactiveState } from '@arkorlab/reactive-state';
import { and, eq } from 'drizzle-orm';

import { requireUser } from '@/auth';
import { db } from '@/db';
import { addEstimate } from '@/domain/estimate';
import { assertCanEditTodo } from '@/permissions';
import { todos } from '@/schema';

export default async function TodoEstimate({ projectId, id }: { projectId: string; id: string }) {
  const user = await requireUser(); // server part
  await assertCanEditTodo(user, projectId, id); // server part

  const todo = db.todos.where(and(eq(todos.id, id), eq(todos.projectId, projectId))); // which row
  const [title, setTitle] = useReactiveState(todo.title); // states
  const [estimate, setEstimate] = useReactiveState(todo.estimate);

  return (
    <li>
      <input value={title} onChange={(event) => setTitle(event.currentTarget.value)} />
      <button onClick={() => setEstimate((current) => addEstimate(current, 1))}>+1</button>
      <span>{estimate}</span>
    </li>
  );
}
```

The compiler writes:

- an **authority program** (`todo-estimate.authority.mts`): the server part as you wrote it, the
  columns each state binds, which are writable (those whose setter is used), and each **update** it
  found, registered by an id;
- a **Client Component** (`todo-estimate.client.tsx`) with the JSX, the states read from the store
  and the setters wired to the registered updates. It imports nothing of the server's: not `db`, not
  `requireUser`, not your permissions;
- a **root entry** (`todo-estimate.root.tsx`), used where a page imports the component, and a
  **view** (`.view.tsx`) that places Client Components in the markup around them.

Anything it cannot split this way, it refuses rather than guesses. See
[Compiler rules](../reference/compiler-rules.md).

## The first render: one call

A page renders a root, `<ProjectBoard projectId="p1" />`, as it would any component. The root entry
asks the authority to render it, and the authority renders the **whole tree** of reactive components
below it in that one call, at one revision:

1. It evaluates each server part for the request's session: `requireUser()`, your permission
   helpers, your Drizzle reads. A `forbidden()` stops that component there.
2. It notes what each component read: each statement's table and `where`.
3. It answers with a **frame**: the rendered tree, the value of every bound column, the revision, a
   digest, and a signed subscription for the event stream.

The Next.js server renders that tree inside a `LiveRoot`. However deep the tree, the first byte waits
for one authority call, never one per component: nothing may add a round trip before the first byte.

## A write

When someone types into the title:

1. **The page shows it at once.** The store applies the new value optimistically and marks the write
   pending.
2. **The page sends it** through the compiled `update` Server Function: the state's binding and the
   value, or for an update the registered update's id and the values it captured.
3. **The authority replays the authorization.** It renders the page's root again for the writer, down
   to the component whose state it is, and runs `requireUser()` and `assertCanEditTodo(...)` again,
   as they are **now**. A refusal on the path refuses the write (403); a component that no longer
   renders there, or binds another row, leaves it nothing to write to (409 `TARGET_CHANGED`).
4. **The authority decides the value.** A `set` takes the value sent; an update runs the registered
   function on the column's **current** value. Either way the result is checked against the column
   and written through your own connection, so your database's constraints refuse what they refuse.
5. **It commits** and the revision advances. The write stays pending, shown over the frame, until a
   frame that reflects it arrives.

If the authority refuses, the page drops the optimistic value and renders again. If the outcome is
unknown, the store sends the same write again under the same id, which the authority runs at most
once.

## Everyone else's page

Each page follows each root it shows through the generated route's event stream
(`GET /api/reactive-state/events`). Your tables carry triggers that log every statement that changed
them, whoever ran it: a write of the page, a server operation, a job, `psql`. After a change, the
authority checks which open roots read a row or a table it changed, renders each again **for that
viewer's session**, and sends a `frame` event if the new frame shows something else. The page then
fetches it and shows it whole. Because every frame is rendered for its viewer, live updates never
carry more than that viewer may see.

## Local state, sites and operations

A state that is not a database column belongs to the page. When one is handed to a reactive child,
that child is a **dynamic site**: when the value changes, the page asks the authority to render that
site again with the new inputs, and nothing else is touched. A `'use server'` function your component
imports is compiled into a stub: the authority runs **your** function, as the session's user, with
your own Drizzle, and the route renders again in the same response. See [State and
updates](state.md) and [Server operations](server-operations.md).

## What runs where

| Code                                         | Runs in                                                      | Sees                                                    |
| -------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------- |
| A component's server part                    | the authority                                                | the session's user, `orm`, your server modules          |
| A component's JSX with states                | the browser (and the server for HTML)                        | props, states, setters, shared and client modules       |
| An update (`(current) => …`)                 | the browser (prediction) and the authority (decision)        | the current value, captured JSON values, shared modules |
| A `'use server'` operation                   | the authority                                                | the session's user, `orm`, `prepared()`                 |
| A route middleware's guard (before `next()`) | the authority, at each render, write and stream of the route | the session's user, `orm`, the route's params           |
| A route middleware's envelope                | your Next.js server, once per request                        | the request; after `next()`, the response's headers     |
| A `SessionSource`, `prepareOperation`        | your Next.js server                                          | the request's cookies and headers                       |

## Next

- [Reactive components](reactive-components.md) for the rules of each part.
- [Live updates](live-updates.md) for frames, revisions and the page's status.
