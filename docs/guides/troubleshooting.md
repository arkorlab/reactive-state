# Troubleshooting

Most problems show up as a **refusal** when the compiler runs: it prints each one as
`file:line:column: reason`, writes nothing, and exits with status 1. A refusal is the compiler
telling you that a form would not be safe or would not behave the same on both sides. Fix the code;
never work around it.

```prompt title="Fix the refusals in my reactive-state components"
You are working in my Next.js app that uses reactive-state. The compile refuses some of my
`.reactive.tsx` components. Fix them, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/troubleshooting.md
and https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/reference/compiler-rules.md

Steps:
1. Run `pnpm exec reactive dev` (or the compile alone) and collect every `file:line:column: reason`.
2. For each refusal, read the reason in full: it says what the compiler read and what it takes.
   Find the matching section of the troubleshooting page and apply that fix.
3. Never move an authorization check out of the server part, never cast or rename a value to hide
   it from the compiler, and never turn off a check. If a fix would change what a user may see or
   do, stop and ask me.
4. Run the compile again until it refuses nothing.

Report each refusal, the fix you made, and why it is safe.
```

## Refusals in a component

The examples below are the compiler's own messages, from small changes to the
[quickstart](../getting-started/quickstart.md)'s `BoardEditor`.

### "After the state come `const` declarations … and one `return`"

```text
components/board-editor.reactive.tsx:9:3: After the state come `const` declarations, which the
browser computes, and one `return` — nothing else: an authorization written there would run in the
browser alone, where it authorizes nothing, so it is refused rather than moved.
```

Something other than a `const` or the `return` stands after the first `useReactiveState`: an
`await requireUser()`, an `if`, a bare call. Everything after the states runs in the browser. Move
checks and awaits **above** the first state, into the server part:

```tsx
export default async function BoardEditor({ id }: { id: string }) {
  await requireUser(); // server part: before the states
  const board = db.boards.ref(id);
  const [likes, setLikes] = useReactiveState(board.likes);
  const label = `Like (${likes})`; // browser: const declarations…
  return <button onClick={() => setLikes((n) => n + 1)}>{label}</button>; // …and one return
}
```

### "`record` is computed in the server part … the browser never has it"

```text
components/board-editor.reactive.tsx:20:53: `record` is computed in the server part, on the
authority; the browser never has it. Give the browser what it needs as a state —
`useReactiveState(value)` — or render it in a slot.
```

The JSX or a handler of a component **with state** reads a value its server part computed. Bind the
value as a field state, pass it as a prop from a stateless parent, or render it in a stateless
reactive child.

### "`db` is `@/db`'s, a module only the authority runs"

```text
components/board-editor.reactive.tsx:20:39: `db` is `@/db`'s, a module only the authority runs —
it reads the server's modules — which the browser never imports.
```

The browser's part (JSX, a handler, an update) reads a server module: `db`, your permission helpers,
or a module that imports either. Read it in the server part, or move what the browser needs into a
shared module that imports no server module.

### "The setter is called from the handler of an event a person's action dispatches"

```text
components/board-editor.reactive.tsx:20:32: The setter is called from the handler of an event a
person's action dispatches — `onClick={() => …}`, `onChange`, `onSubmit` — or from a constant
function called from one, or given to one, alone: called as the JSX is built or committed, or from
an event that fires as it is — `onLoad`, `onError`, `onFocus`, `onScroll` — it would write again on
every render a write brings.
```

A setter is called while the JSX is built, or from an event that fires by itself. A write renders the
page again, so such a setter would write again on every render. Call setters only from what a person
does: a click, a change, a submit, a key press.

### "`setTitle` is … handed as it is to such an attribute"

```text
components/board-editor.reactive.tsx:17:19: `setTitle` is called from the handler of an event a
person's action dispatches, or handed as it is to such an attribute of a component's —
`onChange={setTitle}` — and read nowhere else: under another name, or as a value, it could be
called as the JSX is built.
```

A setter handed straight to an intrinsic element (`<input onChange={setTitle} />`) would write the
event object. Wrap it: `onChange={(event) => setTitle(event.currentTarget.value)}`. Handing it to a
prop of your own Client Component (`<TextInput onChange={setTitle} />`) is fine.

### "`../db` is a relative path"

```text
components/board-editor.reactive.tsx:3:20: `../db` is a relative path, which names another module
from where the outputs are written: import it by a path of the application's, as `@/…`.
```

Import your modules by your path alias (`@/db`), and add `"@/*": ["./src/*"]` to `tsconfig.json` if
it is missing.

### "The component imports nothing at run time"

```text
The component imports nothing at run time, nor reads its own URL: its outputs are written
elsewhere, where a relative path names another module. Import the module beside the component.
```

`import()` and `import.meta` are refused in a component: its outputs are written in another
directory, where the same path would name another module. `require`, `module`, `exports`,
`__dirname` and `__filename` are refused too, as CommonJS's: the outputs are ES modules. Import
statically, at the top of the file.

### "A component file holds one function"

```text
components/board-editor.reactive.tsx:1:1: A component file holds one function: the
default-exported component.
```

Move the helper to a module of its own: a shared module if an update or the browser's part calls it,
a server module if only the server part does.

### "`step` is a function, which an update does not capture"

An update (a function given to a field's setter) may read the current value, props, states' values,
constants that are not functions, a hook's parameters, your shared modules and the language's
globals. It may not capture a function: move the function into a shared module and import it.

### "`bump` is `@/server-only`'s, a module only the authority runs"

An update calls a function from a module that reads server modules. The browser runs every update
too, as a prediction. Move the function into a shared module.

### "After the state, the component awaits nothing"

```text
components/board-editor.reactive.tsx:11:35: After the state, the component awaits nothing outside
its own functions: the Client Component written from it is not async.
```

A state's initial value awaits (`useReactiveState(await …)`). Await in the server part and bind a
field, or pass the value as a prop.

### "State is declared in one run"

```text
components/board-editor.reactive.tsx:12:3: State is declared in one run, after the code the
authority runs and before anything the browser computes from it.
```

States are separated by other statements. Declare every `useReactiveState` together, after the server
part and before any `const` the browser computes.

## Refusals at a dynamic site

A [dynamic site](../concepts/reactive-components.md#reactive-children) is a reactive child that reads
a local state. Both the authority and the browser compute its props, so the rules are stricter.

### "a spread hides them"

```text
components/board-editor.reactive.tsx:22:35: `LikesView` is rendered at a dynamic site, of the local
states its props read, which the compiler reads prop by prop: a spread hides them. Write each prop
out.
```

Write `<LikesView label={label} count={count} />`, not `<LikesView {...props} />`.

### "`count` starts from what the server part computes"

```text
components/board-editor.reactive.tsx:24:49: `count` starts from what the server part computes —
`start` — which could be a field of the database, which binds a state rather than starting it, and
a dynamic site is rendered of local states alone: … Start the state from a prop, or give the
reactive component what it reads the field by, and have it read the field itself.
```

A local state a site reads starts from a value the authority evaluates for the first render. Start it
from a prop, a literal, or a shared module's function of those. To show a database field, give the
child the record's id and let it bind the field itself.

### "`count` starts from `Date`, a global the authority has not, or answers otherwise"

The initial value reads the clock, chance or the platform, which differ between the browser and the
authority. Start from a prop or a literal, and set the state from an event.

### "a shared module that answers otherwise each time, or on each side"

```text
components/board-editor.reactive.tsx:23:42: `stamp` is `@/domain/stamp`'s, a shared module that
answers otherwise each time, or on each side, it runs — its code calls `Date.now()`, of chance or of
the time — and the authority computes again, of the local states it is made of, each value a dynamic
site is rendered of — … Keep what it answers of chance, of the time or of where it runs, and what it
keeps between calls, out of that module, or out of what a site is computed of.
```

A site's props, the condition it stands under, or a list's keys call a shared module that reads the
clock, chance, the locale or the time zone, or keeps state between calls. Move that code out of the
module, or out of what the site is computed of. Updates and handlers may still read the clock: only
what both sides must agree on is checked.

## Problems at run time

### Every call answers `AUTHORITY_NOT_CONFIGURED`

The Next.js server found no authority: no `REACTIVE_AUTHORITY` binding, and no
`REACTIVE_ENGINE_URL` and `REACTIVE_ENGINE_TOKEN`. Start the app with `pnpm exec reactive dev`, which
starts the authority and sets both, rather than with `next dev`. See [Deployment](deployment.md).

### The demo sign-in answers 404

Your app names its own `session` source, so `/api/reactive-state/session` is not served: it answers
404 (`NOT_FOUND`). Sign in through your own sign-in. See [Authentication](authentication.md).

### A page shows nothing for a root

The session may not see it: its server part called `forbidden()`, or `requireUser()` found no
session. Nothing is thrown; the root renders nothing in its place. See
[Errors and status](errors-and-status.md#a-render-the-session-may-not-see).

### The error boundary says the render was refused

The authority refused the call itself: it is unreachable, the page is of another build, or the
props are too long. Read the error's digest: see
[Errors and status](errors-and-status.md#a-render-the-authority-refused).

### An edit snaps back

The authority refused the write. `useReactiveStatus().error` says why. Common causes: the writer's
access in the component's server part no longer holds, the value breaks a field's limit (`maxLength`,
`min`, `max`) or a unique group, or the record was deleted.

### Another tab does not update

- The other tab's page must render the component through a reactive root. A plain Server Component
  that reads the database is not followed.
- The change must be committed by the authority: a write through a setter or a server operation. A
  change made directly in a database the authority does not follow is not seen. With Drizzle, check
  the table's triggers exist: see [Drizzle](drizzle.md#the-change-log).
- Behind a proxy, check that `GET /api/reactive-state/events` is not buffered: it is an event stream.

### "The application was updated. Reload the page."

A new build was deployed, and the page's code no longer matches the authority's. Reloading loads the
new code. See [Deployment](deployment.md#a-new-version).

### Components are not compiled in a webpack build

Only Turbopack builds are supported: the `*.reactive.tsx` rule is a Turbopack rule, and a webpack
build does not apply it. Remove `--webpack` from `next dev` and `next build`.

### The compile refuses the config

- **Page extensions.** A config that sets `pageExtensions` other than Next.js's own is refused.
- **Cache Components off.** `cacheComponents: false` is refused: roots that read the request render
  in the holes of a page's static shell.
- **A `prefetch` profile the config does not define.** Name a `cacheLife` profile of your config, or
  give `<stale>/<revalidate>/<expire>` in seconds.

## Still stuck

Search the [issues](https://github.com/arkorlab/reactive-state/issues), or open one with the
compiler's message, the component, and what you expected. For a security problem, follow
[`SECURITY.md`](../../SECURITY.md) instead.
