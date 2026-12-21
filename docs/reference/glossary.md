# Glossary

**Authority.** The server process, or Durable Object, that runs your components' server parts and
your server operations and follows your tables' change log. It renders roots, accepts or refuses
writes, and tells open pages what changed. Your Next.js server calls it; the browser never does directly. A
[build without an authority](../guides/no-authority.md) has none.

**Asserted session.** A session your own server vouches for, with a key, a user and an expiry
(`AssertedSession`). See [Authentication](../guides/authentication.md).

**Binding.** What a field state is bound to: one column of one row, named by a condition
(`db.tasks.where(eq(tasks.id, id)).title`).

**Build.** One compile's output, named by an id. A page and the authority must be of the same build;
otherwise writes are refused with `BUILD_MISMATCH`.

**Change log.** For your Drizzle tables, the log their triggers write each change to, which the
authority reads to know what to render again. The tables are _followed_.

**Client Component (compiled).** What the compiler writes from a reactive component with state: its
states, JSX and handlers, for the browser. It holds nothing of the server part.

**Closed rule.** A check of the compiler that reads the form of the code and follows no name and no
call, so that it refuses a form it can see is wrong and takes a doubt. What a state may start from and
what a `shared` module may do are closed rules; the package README lists each.

**Component id.** A reactive component's path under `src`, without `.reactive.tsx`:
`components/todo-editor`.

**Dynamic site.** A reactive child that reads a local state. The authority renders it again, with the
state's new value, when the page changes it. See
[Reactive components](../concepts/reactive-components.md).

**Envelope.** The part of a route middleware that runs on your Next.js server for each request:
constants of the request, and what it does to the response's headers.

**Field state.** A state bound to a column of a row: `useReactiveState(row.title)`. Its value is the
authority's, and its setter writes it.

**Frame.** One confirmed view of a root: the rendered tree, the value of every field it binds, the
revision they were read at, and the operations it reflects. A page adopts a frame whole.

**Gate.** What answers a request of a shared route first: the artifact of the route's current view,
a refusal, or a pass to the page. See [Sharing and caching](../concepts/sharing-and-caching.md).

**Generation.** One render of a shared view, for one state of the data it read.

**Guard.** The part of a route middleware the authority runs, before `next()`, wherever the route's
preconditions are checked.

**Local state.** A state with no field of its own: `useReactiveState(false)`. The page's own, as
`useState` is, but the authority knows its first value, so it can render the dynamic sites that read
it. One started of what the server part read follows that value until the page sets it.

**No-authority build.** A build where the framework renders each component, and the package only
compiles it: `authority: false`, `--no-authority`, or the `./vite` and `./rspack` plugins. See
[A build without an authority](../guides/no-authority.md).

**Operation.** A server operation: an async function of a `'use server'` module, run by the authority,
at most once per id.

**Outcome.** How an operation ended: succeeded, refused (it did not run), or unknown (it may have run).

**Reactive component.** A component in a `.reactive.tsx` file: server part, states, JSX.

**Refusal.** Two kinds: the compiler's, when it cannot show a form safe, printed as
`file:line:column: reason`; and the authority's, an HTTP status with a code, when it does not render
or does not accept a write.

**Replay.** What the authority does before accepting a write through a setter: it runs the component's
server part again, for the writer, as the data is now.

**Revision.** The authority's commit counter. Every frame says which revision it was read at.

**Root.** A reactive component a page renders directly. It renders in one call to the authority,
however deep its tree, and is followed live.

**Server part.** The statements of a reactive component before its first client hook, or the whole
body where it has none. It runs on the authority, for every render and every write.

**Session source.** Your function that reads your sign-in's session and answers an
`AssertedSession`, or `null`.

**Settled / unsettled.** A `shared` module is settled when the compiler finds nothing in its code that
makes the two sides, or two calls, answer otherwise. An unsettled one (it reads the clock, chance, the
locale, state it keeps…) may not be used where both sides must agree: what a dynamic site is computed
of.

**Shared module.** Your module that imports only other `shared` modules and types: code both the
browser and the authority run, each in its own copy.

**Shared view.** One render of a route whose roots read no session, answered to every visitor.

**Shell.** A route's document prerendered once for every visitor, with the parts of each visitor's own
left to come.

**Subscription.** A signed token that comes with a frame and names what a page follows: the root, its
props, the session, the build and the view.

**Update.** A function given to a field's setter. The page runs it as a prediction; the authority
runs it on the value it holds, and commits that.
