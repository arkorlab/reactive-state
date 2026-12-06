# How it works

reactive-state has three parts: a **compiler** that splits each reactive component, an **authority**
that owns the data and runs your server code, and a **runtime** in the page that shows what the
authority rendered and keeps it current. This page follows one page from its first byte to its last
update.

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
 │  *.client.tsx            │      │   your server parts, updates, operations,     │
 │  *.root.tsx, registry    │      │   the database, revisions, change log         │
 └──────────────────────────┘      └──────────────────────────────────────────────┘
```

- **Compiler.** Reads every `*.reactive.tsx` file under your source directory, with the custom
  hooks, `'use server'` modules and shared modules they reach, using TypeScript 7.1's syntax API. It
  either refuses (with `file:line:column` and the reason) or writes the whole build into `.reactive/`
  and one route into your app directory.
- **Authority.** One server that keeps the records, runs the server part of each component to render
  it, runs registered updates and server operations, and keeps a revision number that every commit
  advances. In development it is a Node process that `reactive dev` starts; deployed, it is a Durable
  Object on Cloudflare, or the same Node process on a single server.
- **Runtime.** `LiveRoot` and the store in `@arkorlab/reactive-state/react`, which the compiled Client
  Components read their states from.

## What the compiler makes of a component

Take the editor row from the [tutorial](../getting-started/tutorial.md):

```tsx
export default async function TodoEditorRow({ projectId, id }: { projectId: string; id: string }) {
  const user = await requireUser(); // server part
  await assertCanEditTodo(user, projectId, id); // server part

  const todo = db.todos.ref(id); // server part: which fields
  const [title, setTitle] = useReactiveState(todo.title); // states
  const [estimate, setEstimate] = useReactiveState(todo.estimate);

  return (
    // JSX: the Client Component
    <li>
      <input value={title} onChange={(event) => setTitle(event.currentTarget.value)} />
      <button onClick={() => setEstimate((current) => addEstimate(current, 1))}>+1</button>
    </li>
  );
}
```

The compiler writes:

- an **authority program** (`todo-editor-row.authority.mts`) with the server part as you wrote it,
  the fields each state binds, which fields are writable (those whose setter is used), and each
  **update** it found (`(current) => addEstimate(current, 1)`), registered by an id;
- a **Client Component** (`todo-editor-row.client.tsx`) with the JSX, the states read from the store,
  and the setters wired to the registered updates. It imports nothing of the server's: not `db`, not
  `requireUser`, not your permissions;
- a **root entry** (`todo-editor-row.root.tsx`), used where a page imports the component directly.

Anything it cannot split this way, it refuses rather than guesses. See
[Compiler rules](../reference/compiler-rules.md).

## The first render: one call

A page renders a root, `<ProjectBoard projectId="p1" />`, as it would any component. The root entry
asks the authority to render it, and the authority renders the **whole tree** of reactive components
below it in that one call:

1. It evaluates the root's server part for the request's session: `requireUser()`, your permission
   helpers, your `db` reads. A `forbidden()` stops there.
2. It renders the JSX the root returns, and every reactive child in it, each with its own server
   part, at one revision.
3. It notes every record and every query each component read. Those are what the render depends on.
4. It answers with a **frame**: the rendered tree, the value of every bound field, the revision, a
   digest, and a signed subscription for the event stream.

The Next.js server renders that tree inside a `LiveRoot`. However deep the tree, the first byte waits
for one authority call, never one per component. This is a hard rule of the design: nothing may add a
round trip before the first byte.

## A write

When someone types into the title:

1. **The page shows it at once.** The store applies the new value to `title` optimistically and marks
   one operation pending.
2. **The page sends it.** The setter calls the compiled `update` Server Function with the field
   binding, and for an update, the registered update's id and the values it captured
   (`1` in `addEstimate(current, 1)`).
3. **The authority replays the authorization.** It renders the page's root again for the writer,
   down to the component whose state it is, with the props it was rendered with. That runs
   `requireUser()` and `assertCanEditTodo(...)` again, as they are **now**. If the component refuses
   the session, the write is refused (403). If the component no longer renders there, renders with
   other props, or binds another field, the write has nothing to write to.
4. **The authority decides the value.** A `set` takes the value sent. An update runs the registered
   function on the field's **current** value and the captured values. Either way the result is
   checked against the field (`text({ maxLength })`, `integer({ min, max })`, `unique`).
5. **It commits** and the revision advances. The page's store receives the receipt. The write stays
   pending, shown over the frame, until a frame that reflects it arrives.

If the authority refuses, the page drops the optimistic value and renders again from what the
authority holds. If the outcome is unknown (the authority did not answer), the store sends the same
operation again under the same id, which the authority runs at most once.

## Everyone else's page

Each page follows each root it shows through the generated route's event stream
(`GET /api/reactive-state/events`). After a commit, the authority checks which open roots read a
record or a query the commit changed. For each, it renders again **for that viewer's session**, and if
the new frame shows something else, sends a `frame` event. The page then fetches the new frame and
shows it whole.

Because every frame is rendered for its viewer, live updates never carry more than that viewer may
see. If a viewer lost access, their next frame renders the root empty. The stream says `revoked` when
the session ends.

## Local state and dynamic sites

A state that is not a database field (`useReactiveState('all')`) belongs to the page. When such a
value is handed to a reactive child (`<TodoList filter={filter} />`), that child is a **dynamic
site**. When the value changes, the page asks the authority to render that site again with the new
inputs (`viewRoot`), and the authority answers with the site's new subtree in a new frame. Other
sites, and other pages, are untouched.

## Server operations

A `'use server'` function your component imports is compiled into a stub. Calling it sends the call
to the authority, which runs **your** function, in one transaction, as the session's user. The id of
the operation is made on your Next.js server, never by the browser. When it has run, the route is
rendered again in the same response, so the page shows what it changed. See
[Server operations](server-operations.md).

## What runs where

| Code                                         | Runs in                                                      | Sees                                                    |
| -------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------- |
| A component's server part                    | the authority                                                | the session's user, `db`, your server modules           |
| A component's JSX with states                | the browser (and the server for HTML)                        | props, states, setters, shared and client modules       |
| An update (`(current) => …`)                 | the browser (prediction) and the authority (decision)        | the current value, captured JSON values, shared modules |
| A `'use server'` operation                   | the authority                                                | the session's user, `db`, `prepared()`                  |
| A route middleware's guard (before `next()`) | the authority, at each render, write and stream of the route | the session's user, `db`, the route's params            |
| A route middleware's envelope                | your Next.js server, once per request                        | the request; after `next()`, the response's headers     |
| A `SessionSource`, `prepareOperation`        | your Next.js server                                          | the request's cookies and headers                       |

## Next

- [Reactive components](reactive-components.md) for the rules of each part.
- [Live updates](live-updates.md) for frames, revisions and the page's status.
