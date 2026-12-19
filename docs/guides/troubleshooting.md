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

The examples below are the compiler's own messages, from small changes to the `TaskTitle` component of
[Database](drizzle.md#bind-a-row-to-a-state). The file and the position are those of your code.

### "After the state or another client hook, use only `const` declarations…"

```text
reactive/task-title.reactive.tsx:6:3: After the state or another client hook, use only `const`
declarations, React `useEffect` statements and value returns. After the last hook you can use `if`
and `else`. Keep authorization before the first client hook so it runs on the server.
```

Something other than a `const`, an effect or a return stands after the first `useReactiveState`: an
`await requireRole(…)`, a bare call. Everything after the first state runs in the browser. Move checks
and awaits **above** the first state, into the server part:

```tsx
export default async function TaskTitle({ projectId, taskId }: Props) {
  await requireRole(projectId, 'editor'); // server part: before the states
  const row = db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
  const [title, setTitle] = useReactiveState(row.title);
  const label = `Title (${title.length})`; // browser: const declarations…
  return (
    <input aria-label={label} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
  ); // …and the return
}
```

A client branch (`if` and `else`, after the last hook) holds blocks, `if`, `const` and value returns,
nothing that would authorize: see
[Branches after the last hook](../../packages/reactive-state/README.md#branches-after-the-last-hook).

### "`list` is computed in the server part … the browser never has it"

```text
reactive/task-filter.reactive.tsx:8:50: `list` is computed in the server part, on the authority; the
browser never has it. Give the browser what it needs as a state — `useReactiveState(value)` — or
render it in a slot.
```

The JSX or a handler of a component **with state** reads a value its server part computed. Start a
state from it (`const [all] = useReactiveState(list)`, which follows the list until the page sets it),
bind a field, pass it as a prop from a stateless parent, or render it in a stateless reactive child.

### "`orm` is `@/db`'s, a module only the authority runs"

```text
reactive/task-title.reactive.tsx:6:40: `orm` is `@/db`'s, a module only the authority runs — it reads
the server's modules — which the browser never imports.
```

The browser's part (JSX, a handler, an update) reads a server module: `orm`, your permission helpers,
or a module that imports either. Read it in the server part, or move what the browser needs into a
shared module that imports no server module.

### "The setter is called from the handler of an event a person's action dispatches"

```text
reactive/task-title.reactive.tsx:9:42: The setter is called from the handler of an event a person's
action dispatches — `onClick={() => …}`, `onChange`, `onSubmit` — or from a constant function called
from one, or given to one, alone: called as the JSX is built or committed, or from an event that
fires as it is — `onLoad`, `onError`, `onFocus`, `onScroll` — it would write again on every render a
write brings.
```

A field's setter is called while the JSX is built, or from an event that fires by itself. A write
renders the page again, so such a setter would write again on every render. Call setters only from
what a person does: a click, a change, a submit, a key press.

### "`setTitle` is … handed as it is to such an attribute"

```text
reactive/task-title.reactive.tsx:9:37: `setTitle` is called from the handler of an event a person's
action dispatches, or handed as it is to such an attribute of a component's — `onChange={setTitle}` —
and read nowhere else: under another name, or as a value, it could be called as the JSX is built.
```

A setter handed straight to an intrinsic element (`<input onChange={setTitle} />`) would write the
event object. Wrap it: `onChange={(event) => setTitle(event.currentTarget.value)}`. Handing it to a
handler prop of your own component (`<TextInput onChange={setTitle} />`) is fine.

### "`../db` is a relative path"

```text
reactive/task-title.reactive.tsx:2:21: `../db` is a relative path, which names another module from
where the outputs are written: import it by a path of the application's, as `@/…`.
```

Import your modules by your path alias (`@/db`), and add `"@/*": ["./src/*"]` to `tsconfig.json` if
it is missing.

### "The component imports nothing at run time"

```text
reactive/task-title.reactive.tsx:2:19: The component imports nothing at run time, nor reads its own
URL: its outputs are written elsewhere, where a relative path names another module. Import the module
beside the component.
```

`import()` and `import.meta` are refused in a component: its outputs are written in another
directory, where the same path would name another module. `require`, `module`, `exports`,
`__dirname` and `__filename` are refused too, as CommonJS's: the outputs are ES modules. Import
statically, at the top of the file.

### "A component file holds one function"

```text
reactive/task-title.reactive.tsx:1:1: A component file holds one function: the default-exported
component.
```

Move the helper to a module of its own: a shared module if an update or the browser's part calls it,
a server module if only the server part does. (A build that
[runs no authority](no-authority.md#private-declarations-in-a-component-file) may keep private declarations in the file.)

### "`step` is a function, which an update does not capture"

```text
reactive/task-title.reactive.tsx:9:49: `step` is a function, which an update does not capture: An
update reads the current value, the values it captures — props, states' values, constants that are no
function, a hook's parameters — the application's shared modules and globals, and nothing else: …
```

An update (a function given to a field's setter) may read the current value, props, states' values,
constants that are not functions, a hook's parameters, your shared modules and the language's
globals. It may not capture a function: move the function into a shared module and import it.

### "`requireRole` is `@/permissions`'s, a module only the authority runs"

An update calls a function from a module that reads server modules. The browser runs every update
too, as a prediction. Move the function into a shared module.

### "After the state, the component awaits nothing"

```text
reactive/task-title.reactive.tsx:4:38: After the state, the component awaits nothing outside its own
functions: the Client Component written from it is not async.
```

A state's initial value awaits (`useReactiveState(await …)`). Await in the server part and bind a
field, or pass the value as a prop.

### "`CACHE` is `@/domain/cache`'s, a shared module of the application's"

```text
reactive/task-title.reactive.tsx:4:3: `CACHE` is `@/domain/cache`'s, a shared module of the application's,
and the authority runs this code in its own copy of the module, which every session shares: a write
here stays for the next render of any. Copy it deeply — `const mine = structuredClone(CACHE)` — and
write the copy, or keep the value in a state.
```

The server part, a state's start or a slot writes into what a shared module exports. The authority
runs one copy of that module for every session, so one session's write would reach another's page.
Copy the value, or keep it in a state. See [Modules and sides](../../packages/reactive-state/README.md#modules-and-sides).

### "`useReactiveState` is called to declare a state, and for nothing else"

```text
reactive/task-title.reactive.tsx:5:23: `useReactiveState` is called to declare a state, and for nothing
else: `const [value, setValue] = useReactiveState(initial)`, each on its own, after the server part.
```

A state is a `const` declaration of its own: not inside an `if`, a loop or a callback, and not beside
another declarator. See [What it accepts, and what it refuses](../../packages/reactive-state/README.md#what-it-accepts-and-what-it-refuses).

## Refusals at a dynamic site

A [dynamic site](../concepts/reactive-components.md) is a reactive child that reads a local state.
Both the authority and the browser compute its props, so the rules are stricter.

### "a spread hides them"

```text
reactive/task-title.reactive.tsx:7:53: `Child` is rendered at a dynamic site, of the local states its props
read, which the compiler reads prop by prop: a spread hides them. Write each prop out.
```

Write `<LikesView label={label} count={count} />`, not `<LikesView {...props} />`.

### "`a` starts from what the server part computes"

```text
reactive/task-title.reactive.tsx:10:56: `a` starts from what the server part computes — `start` — which
could be a field of the database, which binds a state rather than starting it, and a dynamic site is
rendered of local states alone: … Start the state from a prop, or give the reactive component what it
reads the field by, and have it read the field itself.
```

A local state a site reads starts from a value the authority evaluates for the first render. Start it
from a prop, a literal, or a shared module's function of those. To show a database column, give the
child the row's key and let it bind the column itself.

### "`d` starts from `Date`, a global the authority has not, or answers otherwise"

The initial value reads the clock, chance or the platform, which differ between the browser and the
authority. Start from a prop or a literal, and set the state from an event. The compiler also refuses
values no JSON holds (`new Date(…)`, `new Map(…)`, `undefined`, `NaN`): see
[What a state may start from](../../packages/reactive-state/README.md#what-a-state-may-start-from-and-a-site-be-given).

### "a shared module that answers otherwise each time, or on each side"

```text
reactive/task-title.reactive.tsx:7:56: `stamp` is `@/domain/stamp`'s, a shared module that answers
otherwise each time, or on each side, it runs — its code calls `Date.now()`, of chance or of the
time — and the authority computes again, … Keep what it answers of chance, of the time or of where it
runs, and what it keeps between calls, out of that module, or out of what a site is computed of.
```

A site's props, the condition it stands under, or a list's keys call a shared module that reads the
clock, chance, the locale or the time zone, or keeps state between calls. Move that code out of the
module, or out of what the site is computed of. Updates and handlers may still read the clock: only
what both sides must agree on is checked. See
[What a `shared` module may do](../../packages/reactive-state/README.md#what-a-shared-module-may-do).

## Problems at run time

### Every call answers `AUTHORITY_NOT_CONFIGURED`

The Next.js server found no authority: no `REACTIVE_AUTHORITY` binding, and no
`REACTIVE_ENGINE_URL` and `REACTIVE_ENGINE_TOKEN`. Start the app with `pnpm exec reactive dev`, which
starts the authority and sets both, rather than with `next dev`. See [Deployment](deployment.md).

### The demo sign-in answers 404

Your app names its own `session` source, so `/api/reactive-state/session` is not served: it answers 404. Sign in through your own sign-in. See [Authentication](authentication.md).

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
access in the component's server part no longer holds, the value breaks a `CHECK` or a unique key of
the table, or the row was deleted. See [Database](drizzle.md#bind-a-row-to-a-state) for each code.

### Another tab does not update

- The other tab's page must render the component through a reactive root. A plain Server Component
  that reads the database is not followed.
- The component must read through the `orm` of `reactiveDb` (or a follow's `client`): a read through
  another connection is noted nowhere. Writes of any process are followed, as the table's triggers log
  them: check that the triggers exist and that the table is exported from `src/schema.ts`. See
  [Database](drizzle.md#the-change-log).
- Behind a proxy, check that `GET /api/reactive-state/events` is not buffered: it is an event stream.

### "The application was updated. Reload the page."

A new build was deployed, and the page's code no longer matches the authority's. Reloading loads the
new code. See [Deployment](deployment.md#a-new-version).

### Components are not compiled in a webpack build

Only Turbopack builds are supported: the `*.reactive.tsx` rule is a Turbopack rule, and a webpack
build does not apply it. Remove `--webpack` from `next dev` and `next build`. (Other bundlers have
their own plugins: see [A build without an authority](no-authority.md).)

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
