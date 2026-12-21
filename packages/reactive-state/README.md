# @arkorlab/reactive-state

Server-owned React state, as an experiment. An application writes its components as `.reactive.tsx`
files in ordinary React and TypeScript, and each says in its own code who may see a value, who may
change it, and how: the code before the first client hook is the server part — the application's own
authorization and reads of its database — which a server authority runs as written, for every render
and every write. The authority renders a page's components in one call, at one revision; the browser
shows a write at once and the authority confirms it; and every page that shows a value follows it
live.

The repository's [README](../../README.md) introduces it. This file is the
reference for what the package does: the compiled subset, the protocol and the limits.

An application of many components runs on it: a component imports the application's own modules
and binds typed fields of a record. Components render components; they read records, lists and
counts as they render; they write through the application's `'use server'` operations as well as
through fields; and one field's pending value shows alike wherever a page shows the field. A
reactive component takes `children` and hands them on, and a component's browser part renders
reactive components with values of its own local states — dynamic sites, which the authority renders
for the inputs the page shows, at one revision with the rest of the page — and the sites may be
lists of them, as a workspace of panels has. An application writes no `next.config.ts`: the
platform's command builds it through this package's adapter, and a route whose page renders a root
of its params alone, of nothing of the request's, is one document for every visitor — rendered once,
made into an artifact, kept current by the writes it read, and answered by a gate that every request
of the route asks first ([Routes and shared views](#routes-and-shared-views)). Route middleware
(`src/app/**/middleware.ts`) moves a route's checks out of its components.

## What is in it

In a `.reactive.tsx` component or a custom hook it calls, import the hook by name.
TypeScript resolves the package through its `exports` field. No path alias is needed.

```ts
import { useReactiveState } from '@arkorlab/reactive-state';
```

| Subpath                   | Runs in                  | What                                                                                                    |
| ------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------- |
| `.`                       | types only               | The declaration of `useReactiveState`. The compiler replaces the import.                                |
| `./compiler`              | Node                     | The compiler, on TypeScript 7.1's API; `src/compiler/cli.ts` is its command.                            |
| `./next/adapter`          | Node                     | The Next.js adapter a platform's command builds through: compile, config, routes, gates.                |
| `./next/compile-on-build` | Node                     | `compileProject`: the compile a build runs, skipped where nothing it reads changed.                     |
| `./next/config`           | Node                     | `withReactiveState`: an import of a component is served what the compile wrote for it.                  |
| `./next`                  | the application's server | `renderRoot`, `viewRoot`, `updateField`, `operate`, `authority()`, `requestSession()`.                  |
| `./next/route`            | the application's server | The route a compile writes: event streams, the delivery of routes under middleware, the sign-in.        |
| `./no-authority`          | the application's server | `clientPart`, `renderPart`: what a root of a build that runs no authority renders its client part with. |
| `./no-authority/client`   | the browser              | `ClientPartProps` and `slotOf` for generated clients and views.                                         |
| `./next/no-authority`     | the application's server | `./no-authority` as the roots an earlier build of no authority wrote import it.                         |
| `./react`                 | the browser              | `LiveRoot`, `useReactiveState`, `useReactiveStatus`, `stateOf`, `localOf`, `slotOf`, `useSites`.        |
| `./store`                 | the browser              | `PageStore`: a page's writes to fields, pending until the frames reflect them.                          |
| `./program`               | anywhere                 | What programs, the authority and the host share: the program, the tree, the frame.                      |
| `./routing`               | anywhere                 | What routes, their middleware, shared views and the gate share: registrations, answers, headers.        |
| `./server`                | the authority            | What the application's modules are written with: `requireUser()`, `forbidden()`, `RouteMiddleware`.     |
| `./authority`             | Node                     | The authority over `node:sqlite`, HTTP and server-sent events on loopback.                              |
| `./cloudflare`            | workerd                  | The same engine as a Durable Object (`authorityObject`).                                                |
| `./client`                | the application's server | Either authority behind one contract: `httpClient`, `bindingClient`.                                    |
| `./own-changes`           | workerd, Node            | `ownChanges`: a D1 binding whose writes answer their own changes, not the log's rows beside them.       |

`fixtures/next-project-todo` is the application the generalization was made for. Its tables are a
Drizzle schema in D1 now ([Drizzle tables in D1](#drizzle-tables-in-d1)): it reads them with
Drizzle, binds a state to `db.<table>.where(…).<column>`, and writes by one statement whose
condition holds the permission. The examples below of `TodoEditor` are its own, as it is written
now.
`fixtures/next-reactive-state` is the one before it, moved onto the same runtime:
a counter, its owner's box for Bob's access, a `TodoEditor`, and two public pages, each a route
every visitor shares, one in each shape the compile reads such a page by. Its tables are a Drizzle
schema in D1 (`reactiveDb`), which the authority follows.

## An application's hook-up

None. The platform's command builds an application that depends on this package through its adapter
(`./next/adapter`), named in `NEXT_ADAPTER_PATH`, around the adapter the build would have gone
through otherwise, named in `REACTIVE_STATE_PLATFORM_ADAPTER` — the platform's builder of a
deployment does, of the application's own install of this package, and so does the build of a local
stack. As Next.js hands it the config it read, the adapter

1. compiles the components (`compileProject`, `./next/compile-on-build`): those under `src`, or
   under the `src` a `withReactiveState` already in the config names. A digest of what the compile
   reads — the application's sources and this package's, and the TypeScript API's version — kept
   beside the output (`.reactive/.input-digest`, never committed) skips a compile where nothing
   changed. The sources are those under the application's root, but the folders an install, a
   build, a deployment or a tool writes, left out by their names wherever they stand
   (`node_modules`, `.git`, `.next` and their like); and, where that walk does not read one, the
   components' directory, the app directory and the Pages Router's beside it, each walked by itself:
   one outside the root, as a monorepo's shared `components` is (`src: '../shared/components'`), or
   one under a folder left out by its name. Inside the app directory and the Pages Router's no
   folder is left out by its name, as Next.js serves a route under a folder of any name but a
   private one's (`app/node_modules/page.tsx`); and the digest holds, by its name, the proxy and the
   instrumentation beside the app directory. So a component, a page, a route middleware, a Pages
   Router route, a proxy or an instrumentation added where the compile reads one compiles the
   application again. The original local module choices are re-resolved before skipping too: a newly
   preferred
   external extension, alias fallback, directory entry or symlink target invalidates the old
   admission even when every previously read file is unchanged. Unrelated external file additions
   keep the compile cached. The existing read map and compiler API are unchanged; this is a build
   cache check, not additional request work. A check of what it wrote recompiles one whose output
   was changed or taken away; the
   processes a build reads its config in take `.reactive/.lock` in turn — a directory of its
   holder's file, renamed into place whole, the holder beating the file from a thread of its own
   while it compiles, and one a process left as it died taken away by that file's own name, never
   a lock taken since: of this host and gone, at once, or unbeaten for two minutes; the lock is let
   go however the compile ends, where the thread that beats it cannot be started or stopped too.
   What an earlier compile wrote into the output that this one does not is taken away first, with
   the directories that leaves empty — where the file system keeps no case, an output renamed in
   case alone would else be written and then taken away under its old spelling — then each file is
   written whole beside where it goes and renamed over it, the manifest last. Its route goes into
   the `app` directory Next.js reads — `app` in the root before `src/app` — of which one that holds
   nothing but the route an earlier compile wrote is none: the pages moved out of it, and the
   compile takes that route away, the directories it leaves empty, and, where no file is left
   under that `app` directory then, the folders the pages left empty in it, for Next.js to read the
   other. It takes them away once the compiler has accepted the application, so a build it refuses
   changes nothing; and it reads where the pages are again once it has the lock, as they may have
   moved while it waited for another build;
2. adds what the output needs: the Turbopack rule below (none where `withReactiveState` added it),
   this package among `transpilePackages`, and Cache Components with Partial Prefetching where the
   config says nothing of them — a config that says `false` to either is refused, with the line to
   take out. What the config says is read from its source, never run again, as Next.js has run it
   once already: one that computes it — a function, a call, a spread, a source with decorators, or a CommonJS export read
   elsewhere in its module, which may change it (`module.exports.cacheComponents = false`) — and
   leaves Cache Components off as Next.js read it is refused, for it to say
   `cacheComponents: true` itself. The read follows actual runtime references: property names,
   erased types and separate local bindings do not expose the exported object. A followed constant
   has one module-level value declaration; a CommonJS export has no application-declared top-level
   `module` binding;
3. lets each page the compile registered as blocking block, by a loader that appends
   `export const instant = false;` where the page exports no value named `instant` of its own — or,
   where the page names anything `instant` already, the same permission under a name it has nowhere
   (`const instant$1 = false; export { instant$1 as instant };`): Cache Components
   otherwise refuses a page that awaits its params outside any `<Suspense>` to render a root of them;
4. sends each route with route middleware around it to the compile's route, by a `beforeFiles`
   rewrite ahead of the application's own (see [Route middleware](#route-middleware));
5. declares this package's gate (`reactive`) for each shared route with no middleware around it, in
   `UPWIND_ROUTE_GATES`, for the platform's adapter to write into the deployment — only where the
   platform's command says its edge binds the gate (`REACTIVE_STATE_EDGE_GATE=1`, which the build of
   a local stack, whose edge asks the gate, sets, and a host whose edge binds none does not). An
   application with a proxy has none:
   the compile shares no route of it ([What a compile registers](#what-a-compile-registers));
6. says, of a production build, which of the registered routes the server renders for each request,
   and why ([What a build says of the routes it renders for each
   request](#what-a-build-says-of-the-routes-it-renders-for-each-request));

and then hands the config to the platform's adapter. Everything else of the config stays as the
application wrote it: `fixtures/next-project-todo/variants/probe-custom-config` keeps its own
`poweredByHeader: false`.

Blocking-page permission follows actual top-level value exports. JSX text and attributes, strings, comments, regular expressions and template text do not declare `instant`; erased type-only exports do not supply it either. Explicit variable declarations and named value aliases keep the application’s own setting. The synchronous CommonJS loader uses the parser already shipped with the installed Next peer for TypeScript and JSX syntax, and appends the existing permission only when the module exports no such value.

Next.js reads the setting off the page's module as it runs, whatever statement exports it, so an
export that leaves a value by the name is the page's own setting in any form a module has, and
nothing is added to it: a constant, a pattern that binds the name (`export const { instant } = …`,
read through objects, lists, rests and defaults, never a property's key), a function, a class, an
enum, a namespace that holds a value, an exported import alias (`export import instant = …`), a
list of exports, by the name as text too (`export { blocks as 'instant' }`), and a name another
module exports (`export { instant } from`, `export * as instant from`). An export TypeScript erases
is none, as nothing of it is there as the module runs, and the page gets the permission: a type
alias, an interface, anything under `declare`, a function's signature alone, a type's
`export import type instant = …`, a type's list (`export type { instant }`,
`export { type instant }`), a namespace that holds no value — an empty one, and one that holds
nothing but type aliases, interfaces and namespaces that hold only those — and a list that exports
the name of one of these (`type instant = boolean; export { instant };`, an interface, a type's
import, such a namespace). A list's name is a type's where the module's own statements declare it
as a type and nowhere as a value — a `var` in a block is none of them; a name that is also an
ambient value's (`declare const instant: boolean; export { instant };`), whose export the compiler
keeps, is taken for a value, which leaves the module as it was written, and so is an exported
import alias that is not written as a type's, whatever it names
(`export import instant = segment.T`).

The permission is `export const instant = false;` where no identifier of the module is named
`instant`. Where one is, anywhere — a constant, a function or a class the page does not export
under that name, an import, a `var` in a block, a local of a function, a type, a property's key — a
second declaration of the name could be no module, so the permission is a constant of another name
exported as `instant`: `const instant$1 = false; export { instant$1 as instant };`, under the first
of `instant$1`, `instant$2`, … that no identifier of the module has. The rule reads no scopes: a
module that only mentions the name gets the same permission, spelled the other way.

`withReactiveState` in `next.config.ts` still hooks an application up by hand, where nothing builds
it through the adapter. The compile then writes the rest — the route among it — into an output
directory of its own (`.reactive`) and the application's `app/`:

```ts
// next.config.ts
import { withReactiveState } from '@arkorlab/reactive-state/next/config';

export default withReactiveState({ cacheComponents: true });
```

```bash
# from the application's directory, as the fixture's `compile` script runs it
node ../../packages/reactive-state/src/compiler/cli.ts src --out .reactive --app src/app
```

A page imports a component's source and renders it as it renders any component:
`src/app/projects/[projectId]/page.tsx` renders
`<Project projectId={…} filter={…} selectedId={…} />` inside a `<Suspense>`, since a root reads the
session's cookie and so belongs to the request, never to the prerendered shell.

`withReactiveState(nextConfig, { out, src, root })` — `.reactive`, `src` and the directory `next`
runs in, unless given — adds one Turbopack rule, for the application's own `*.reactive.tsx`
(`condition: { not: 'foreign' }`), read `as: '*.tsx'`. Its loader answers an import of
`<src>/<id>.reactive.tsx` with `export { default } from '<out>/<id>.root.tsx'`, by its path from the
source, and never reads the source: what it compiles to is the compile's. The config keeps every
rule it had, gains this package among its `transpilePackages` (it is published as its TypeScript
sources), and is refused a rule of its own for the same files. Turbopack alone: a build with webpack
is not supported. Nothing watches the sources: through the adapter, a build compiles them; with
`withReactiveState` alone, the compile is run after a component changes. Either way what it writes
is committed with the sources, which CI's `--check` holds it to.

Eight more options say what the application's own modules are, and how its roots are rendered; the
adapter compiles by the first seven as the CLI does (`--database`, `--session`, `--session-change`,
`--prepare-operation`, `--prefetch`, `--prefetch-cache`, `--no-share`), and by the eighth as the
CLI does with `--no-authority`, building nothing of the authority's of it
([A build that runs no authority](#a-build-that-runs-no-authority)); `reactive dev`, which builds
and runs the authority beside Next.js, alone refuses it:

- **`database`**: the module and the export the application's database is, `@/db#db` unless given
  — for an application whose `@/db` is something else of its own.
- **`session`**: the module and the export the application reads its own signed-in session by
  (`SessionSource` of `./next`), where it signs its users in itself
  ([The application's own sessions](#the-applications-own-sessions)). Not given, sessions are the
  demo's.
- **`sessionChange`**: the module and the export that applies a change of the application's own
  session that a server operation asks for (`SessionChange` of `./next`), `<specifier>#<export>`
  (`--session-change`) ([Changing the session from an operation](#changing-the-session-from-an-operation)).
  Not given, a change an operation asks for is logged and not applied.
- **`prepareOperation`**: the module and the export that prepares an operation on the
  application's own server, before its Server Action calls the authority (`OperationPreparation`
  of `./next`), `<specifier>#<export>` (`--prepare-operation`) ([Preparing an operation on the
  application's server](#preparing-an-operation-on-the-applications-server)). Not given, nothing
  is prepared, and the stubs are as they were. Given without `session`, it is refused: the hook
  runs only for a request the application's own session source authenticates.
- **`prefetch`**: the private cache each root the request alone renders — of no route every
  visitor shares — is rendered inside, for a link's prefetch to carry it: a `cacheLife`
  profile, or `<stale>/<revalidate>/<expire>` in seconds, 30, more than none and 300 at least, the
  least a prefetch carries a render by, and a `revalidate` no later than its `expire`, which
  Next.js holds `cacheLife` to ([Prefetchable roots](#prefetchable-roots)). A profile is held to
  the same floors by what it keeps a render by, as Next.js 16.4 reads it: its own values, and
  `default`'s where it says none — `default`'s own filled in as Next.js fills them, its `stale` of
  `experimental.staleTimes.static` (five minutes unless set), its `expire` of `expireTime`.
  `withReactiveState` and the adapter read the config's profiles over Next.js's, and refuse a name
  neither declares; the CLI, which reads no config, holds Next.js's own (`seconds`, which expires
  within the minute, is refused) and leaves any other name to Next.js. A config's own profile of a
  name Next.js declares is held, in the compile, to Next.js's values: name it otherwise. Not given,
  no root is cached.
- **`prefetchCache`**: where those roots are kept — `'private'`, by the browser alone, unless given;
  or `'remote'` (`--prefetch-cache remote`), by the deployment's cache too, keyed by the reader's
  session, so that a reload, a new tab or a link's prefetch is answered without the authority
  ([Roots kept in the deployment's cache](#roots-kept-in-the-deployments-cache)). A remote cache is
  refused without `prefetch`, which names how long it keeps a render, and with the demo's sessions,
  whose id is the cookie: the application's own `session` keys it. A root of a persistent state, its
  own or a component's it renders, and a root its route registers, stay private.
- **`share: false`**: nothing is shared ([Sharing turned off](#sharing-turned-off)). Not given, the
  compile shares what it shows renders alike for every viewer.
- **`authority: false`**: no authority runs, and Next.js renders each component itself
  ([A build that runs no authority](#a-build-that-runs-no-authority)). None of the authority's
  options is given beside it: each is refused. Not given, the authority renders them.

## The compiled subset

### A component

A component is one file, `<name>.reactive.tsx`, under the compile's source directory. React never
imports it: a page's import of it gets the root entry the compile wrote. This is
`src/components/todo-editor.reactive.tsx`, abridged and formatted as the repository formats code:

```tsx
import { useReactiveState } from '@arkorlab/reactive-state';
import { and, eq } from 'drizzle-orm';

import { requireUser } from '@/auth';
import TodoCommands from '@/components/todo-commands.reactive';
import { db } from '@/db';
import { useEstimate } from '@/hooks/use-estimate';
import { assertCanEditTodo } from '@/permissions';
import { todos } from '@/schema';
import { TextInput, Checkbox } from '@/ui';

export default async function TodoEditor({ projectId, id }: { projectId: string; id: string }) {
  const user = await requireUser();
  await assertCanEditTodo(user, projectId, id);

  // The row is this project's alone: a to-do moved out of it is no row of the condition.
  const todo = db.todos.where(and(eq(todos.id, id), eq(todos.projectId, projectId)));
  const [title, setTitle] = useReactiveState(todo.title);
  const [completed, setCompleted] = useReactiveState(todo.completed);
  const [step, setStep] = useReactiveState(1);
  const [estimate, increase] = useEstimate(todo.estimate, step);

  const status = completed ? '完了' : '未完了';

  return (
    <section data-testid="editor">
      <TextInput aria-label="タイトル" value={title} onChange={setTitle} />
      <Checkbox aria-label="完了" checked={completed} onCheckedChange={setCompleted} />
      <p>{status}</p>
      <select value={step} onChange={(event) => setStep(Number(event.currentTarget.value))}>
        <option value={1}>1</option>
        <option value={5}>5</option>
      </select>
      <button type="button" onClick={increase}>
        見積もり {estimate} に {step} 加算
      </button>
      <TodoCommands projectId={projectId} id={id} />
    </section>
  );
}
```

And the custom hook it calls, `src/hooks/use-estimate.ts`:

```ts
import { useReactiveState } from '@arkorlab/reactive-state';
import type { FieldRef } from '@arkorlab/reactive-state/program';

import { addEstimate } from '@/domain/estimate';

export function useEstimate(ref: FieldRef<number>, step: number) {
  const [estimate, setEstimate] = useReactiveState(ref);
  const increase = () => {
    setEstimate((current) => addEstimate(current, step));
  };
  return [estimate, increase] as const;
}
```

The compiler first reads a component in three parts. For the constants described below it can also
choose a side from their dependencies and uses.

- **The server part** — the statements before the first client hook, or the whole body when there
  is no such hook — is the application's code, and the authority runs it as written: for every render of a page
  that shows the component, and again for every write through one of its states, so an access taken
  away stops the next write too. It may `await`, read the database, call the application's
  permissions, and `return` early: `TodoDetails` returns a `<p>` for a to-do that is gone.
- **The states** can have browser-side `const` declarations between them: `const [value, setValue] = useReactiveState(input)`,
  `const [value] = …` for a state read alone, a custom hook's call, or React's own `useState`.
  A state's or a hook's call written anywhere else in such a statement, or in a `const` after the
  first state, is refused, in a function too, called or not, as React calls a hook at a component's
  top level alone: `const run = () => useEstimate(0)` after a state is refused; call the hook in a
  statement of its own and hand `run` its value.
  For example, `const [open, setOpen] = useState(false)` may come before or after a field
  bound with `useReactiveState`. The first hook marks the initial split, including in a component
  that only uses React's state. Import `useState` from `react` by name, with an alias, or as
  `React.useState` through a default or namespace import. An application module can re-export
  the hook, for example `export { useState as useDraft } from 'react'`. Named and star re-exports
  preserve its identity. A barrel may export both React's own names and application aliases such
  as `useDraft`. When checking competing stars, the compiler can read the ES module
  entries of an installed package. Where a competing export provides the name or its package
  exposes it dynamically, explicitly re-export the intended binding.
  React keeps the state for the mounted component. Lazy initialization, function updates and
  values such as a `Set` work as they do in any Client Component. Native state is initialized
  during the Client Component's render, including HTML prerendering, and its setters update
  the component locally. Use `useReactiveState` for a value or condition that the authority
  needs to render a reactive child.
  A native hook's initial value can also be named immediately before its first call:
  `const initial = title.trim(); const [draft] = useState(initial)`. A zero-argument arrow works
  too: `const initial = () => title.trim(); const [draft] = useState(initial)`. The compiler
  keeps a consecutive run of such constants in the Client Component when their inputs are ordinary
  props or literals. Another native hook can reuse the initial value, as can a browser event
  handler that resets the draft or JSX that only displays the local UI.
  The same props reach the client as
  when the expression is written inline. Earlier authorization still runs on the authority.
  With `authority: false`, a native state can also start from a server constant or a static
  property of it, such as `useState(user.name)`. The root sends only the selected initial value.
  See the example below under [A build that runs no authority](#a-build-that-runs-no-authority).
- **The browser part** includes `const` declarations, standalone React `useEffect` calls and
  [the render statements](#branches-after-the-last-hook). An effect or a direct `const` declaration of a React `useRef` can start this part
  even without state. Import either hook directly from `react` by name (including an alias) or
  through its default or namespace import. Keep these calls unconditional at the top level.
  Once the browser part has started, an inline `useRef` can appear in a JSX attribute, an object
  literal's property value or the condition of a ternary. Every step out to a top-level `const`
  initializer or the sole unconditional `return` must be one of these positions. JSX elements and fragments
  can nest. Parentheses, type assertions, `satisfies` and non-null assertions are transparent.
  For any other position, including an array element, member access or a call argument, give
  the ref its own top-level declaration, such as `const field = useRef(null)`, and use `field`
  in the expression.
  The same rules apply with and without an authority.

```tsx
import { useEffect, useRef } from 'react';

export default function Search() {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  return <input ref={input} />;
}
```

Effects can appear before, between or after state declarations. React runs setup after commit,
compares dependencies and runs cleanup before the next setup and on unmount. Omitting the list
runs setup after every commit. The callback runs only on the client. The dependency expressions
run during render, including HTML prerendering, so the sharing check includes them. An effect can
update React state and browser-owned reactive literals. The [update rules](#updates) still apply
to setters of states the authority evaluates.

Follow React's [Rules of Hooks](https://react.dev/reference/rules/rules-of-hooks) in all
callbacks. The compiler checks direct hook placement, including hooks written inside an inline
effect setup or its directly returned cleanup. This check also covers `useLayoutEffect` and
`useInsertionEffect` in browser declarations. Only `useEffect` can stand alone as a statement.
Local component and custom hook declarations own their hooks. For a function written as a
return value, the compiler recognizes a separate owner only in a calculation passed directly
to React's `useMemo` or a lazy initializer passed directly to React's `useState`. Both keep their
identity through unambiguous re-exports. When extracting the factory, declare the child inside
it and return the name (`function Search() { … } return Search`).
Writing `return function Search() { … }` there leaves the child's hooks subject to the parent's
placement check. Ordinary callbacks that return functions without hooks still work.
The compiler does not trace callers or determine how a named callback or a memoized value will
be used. Calling a local custom hook from a named cleanup can compile and still fail in React.

For example, a button can choose its label before declaring state and name its database row after
a React hook. Here `compact` is a boolean prop and `id` is a string prop; `eq` is Drizzle's, and
`todos` the schema's table.

```tsx
const label = compact ? 'Edit' : 'Edit title';
const [open, setOpen] = useState(false);
const row = db.todos.where(eq(todos.id, id));
const [title] = useReactiveState(row.title);
return <button onClick={() => setOpen(!open)}>{open ? title : label}</button>;
```

The Client Component receives `compact` and computes `label`. The authority constructs `row` once
and binds `title` to its column. The row's condition and the database handle stay on the authority.
This produces the same binding and client props as writing `row` before the hooks and `label` after
them.

Each client scalar declaration binds one name. A client label can depend on literals, an unchanged
boolean prop and earlier constants in the same run. If a boolean prop is needed only for a new
truth test, the authority sends the boolean result of that test. A string or number prop used only
to choose a label stays private to the authority.

A local display value may also name a simple expression after a hook:

```tsx
const label = compact ? 'Edit' : 'Edit title';
const [open, setOpen] = useState(false);
const caption = open ? label : 'Closed';
return <button onClick={() => setOpen(!open)}>{caption}</button>;
```

The Client Component computes `caption` at its declaration on each render. As with writing
`open ? label : 'Closed'` directly in the JSX, only the truth value of `compact` crosses the
boundary. Local JSX, event handlers and native state initializers can use a chain of these
constants when each reads earlier declarations. If a value in the chain also feeds a reactive
state, the ordinary split applies.

These constants may have a `string`, `number` or `boolean` annotation, or an inline union of
string literals such as `'Save' | 'Save changes'` or numeric literals such as `1 | 2`. A signed
step can use `const step: -1 | 1 = forward ? 1 : -1`. The compiler accepts a minus sign directly
on a numeric literal whose value stays finite and nonzero, so a captured step keeps its value in
JSON. An updater that captures the constant keeps its declared type. A strict comparison
(`===` or `!==`) can use a string, number, boolean or
`null` literal on either side. A prop compared by its original value must already reach the
browser through another client use. For example, the button below already renders `mode` in its
markup. Its updater captures the numeric `step` when clicked.

```tsx
const step: 1 | 2 = mode === 'fast' ? 2 : 1;
const [open, setOpen] = useState(false);
const task = db.todos.where(eq(todos.id, taskId));
const project = db.projects.where(eq(projects.id, projectId));
const [estimate, setEstimate] = useReactiveState(task.estimate);
const [title] = useReactiveState(project.title);
return (
  <button
    data-mode={mode}
    aria-expanded={open}
    onClick={() => {
      setOpen(!open);
      setEstimate((current) => current + step);
    }}
  >
    {title} {estimate}
  </button>
);
```

The field reference can follow native hooks with an empty or literal initializer, or one that
directly reads an unchanged, required `string`, `number` or `boolean` prop. It uses a direct
import of the configured database, and `where`'s condition is made of literals (a bigint and a
negative number among them), unchanged props and imported values alone — the schema's tables and their columns, and Drizzle's operators called
of those, as `and(eq(todos.id, id), eq(todos.projectId, projectId))`. A condition that reads
anything else — a constant of the component's, a state, a call of a function of its own — keeps
the ordinary split. The reference may be named again before the reactive state reads it.
References that feed only state bindings may be interleaved with these native hooks and with scalar
display constants that depend on earlier client values and have only client uses. The hooks and
display expressions keep their render order. The authority constructs each reference once in
declaration order, after earlier authorization and early returns. Where a dependency or use is
ambiguous, the ordinary split applies, including its diagnostic for an unavailable value.

A title editor can start its draft from an `initialTitle: string` prop and use two fields of one
row. A flat object pattern can take fields by name or rename them, directly from the row
reference or from an earlier row in the same sequence. A fixed field name can also be quoted
in a pattern (`const { 'title': titleField } = row`) or selected as `row['title']`.
Every field binding must feed a reactive state.
The authority evaluates the pattern once, after the component's access checks.

```tsx
const label: 'Save' | 'Save changes' = compact ? 'Save' : 'Save changes';
const [draft, setDraft] = useState(initialTitle);
const edited = draft !== initialTitle;
const row = db.todos.where(eq(todos.id, id));
const { title: titleField } = row;
const [saved, setSaved] = useReactiveState(titleField);
const [done] = useReactiveState(row['completed']);
const previous = saved;
const caption = draft !== previous ? label : 'Saved';
return (
  <>
    <input
      data-edited={edited}
      value={draft}
      onChange={(event) => setDraft(event.currentTarget.value)}
    />
    <button disabled={done || draft === saved} onClick={() => setSaved(draft)}>
      {caption}
    </button>
  </>
);
```

Typing updates the local draft. The native hook already needs the original `initialTitle` prop,
so `edited` can compare it with the draft on each render. A strict comparison can also read an
earlier state through its `const` alias, as `caption` does with `previous`. A change to the saved
title leaves the draft in place while the editor stays mounted. Save writes the draft through the
field's setter. To start the draft from the saved title itself, declare the field state first and use
`const [draft, setDraft] = useState(saved)`.

Of a Client Component's code, the browser alone runs a function an event's attribute or a ref of an
element of the platform's is handed, the callback of an effect of React's, `useEffect(() => …)`, and
a function of the file's own that nothing but such code reaches by its name; the server does not
judge it as it renders the document, and the compile reads such a function past parentheses, casts
(angle brackets too) and a non-null assertion, `onClick={handler!}`. A name the file imports of
React is a hook of React's where no function, block, `catch` or namespace around it declares the
name again, and a function a namespace exports, `Helpers.read()`, which is called by no name of its
own, is no function of the browser's alone. A function expression named like the constant that holds
it, `const handler = function handler() {}`, is that constant's one name and one value, also past
parentheses, casts, `satisfies` and `!`, and where `useCallback(function handler() {}, [])` holds it
(`useMemo` and another function's call hold another value, so those names stay two), so such a
function is one the browser alone runs where every use of the name stands in the browser's code. The
default import of React is React read whole however it is written, `import { default as React } from
'react'` or `import { 'default' as React } from 'react'`, so `React.useEffect` is a hook of React's;
an import under the name `default`, `import { default as useEffect }`, is no hook.

The authority evaluates a state's input where it reads a value the server part has — a prop,
something the server part computed, a `server` module, a library — and none of the browser's. A
field's reference, which `db.<table>.where(…).<column>` makes, binds the state to that field: a
persistent state, which every page that shows the field follows. Any other value the authority
evaluates is the JSON a local state starts from — JSON shaped as a reference too (`{ kind: 'field',
… }`, from a prop or a row), since a reference `db` made carries a registered symbol
(`REFERENCE`), which no JSON does. Until the page sets it, such a local state follows the value the
authority renders of its input each time it renders the component again: one started of what the
server part read — `useReactiveState(tasks)` — shows the data as it changes. Once the page has set
it, it keeps what the page set. An input that reads no value of the server's —
`useReactiveState(1)` — is the page's own state, which the browser starts and keeps, as React
does.

The compile refuses what the form of the expression shows no JSON holds
([What a state may start from](#what-a-state-may-start-from-and-a-site-be-given)), and the authority
checks each such value as it starts the state, at the first render, and refuses one a page would be
sent otherwise than the code made it (`sentStart`, `src/authority/tree.ts`), in words that name the
state and the component, what was found,
and where it is or what to do:

- what no JSON holds: "The state `value` of components/lab starts from a value that is not JSON,
  which no page could be sent. Its value.rows[1].createdAt is an instance of Date, which JSON does
  not carry as it is." (`whatNoJson`, `src/authority/unsent-words.ts`);
- a `Proxy`, or a value that holds one anywhere in it, of which a page would get a plain copy of
  the entries its traps answer of the keys it owns, not what its traps answer of the others: "…
  starts from a `Proxy`, or a value that holds one, which a page would be sent a plain copy of, not
  what its traps answer: start it from the plain value." — the engine tells it, in Node and in a
  Durable Object alike, and runs none of its traps to;
- an array of another prototype than `Array.prototype`, or a value that holds one — of a class
  that extends `Array`, `class Rows extends Array`, or given another prototype,
  `Object.setPrototypeOf(list, …)`, or none — of which a page would get a plain array, without its
  getters and methods: "… start it from a plain array.";
- an element, a reactive component's among them, or a value that holds one — `[<li>…</li>]`,
  `{ icon: <Icon /> }` — which a page would get as the data it is shaped as: "… start it from the
  data the element shows, and render the element of the state."

So, with the authority, neither a Proxy nor a subclass of `Array` reaches a page in silence as a
state's start, nor in the JSON a reactive component is handed or its client part's props hold (below):
each was sent as a plain copy before, as a build of no authority sends it still ([the known
limits](#what-a-state-may-start-from-and-a-site-be-given)). An object of no prototype (`Object.create(null)`) and a frozen value are taken, and
sent as JSON, as before. The check rides the one walk the authority makes of the value to tell
JSON (`unsentIn`, `src/authority/canonical.ts`): of each object it meets, before it reads anything
of it, whether it is a Proxy, a node of the render's, or an array of another prototype. A promise is
no JSON, and is refused before anything awaits it, its `then` never called. A known limit: nothing
handles a promise that rejects as a start, and a Node
authority's process ends of its rejection — a missed `await` of an `async` function that throws,
which fails the first render anyway.

What a reactive component is handed, a dynamic site's element and a server part's alike, is checked
the same way, so a Proxy or an array of another prototype handed to a reactive child is a
`TypeError` where it was a plain copy: "The prop `rows` of components/leaf is a `Proxy`, or holds
one, which the component would be handed a plain copy of, not what its traps answer: hand it the
plain value.", and of an array of another prototype "… hand it a plain array." — an element there is
a node it is handed, as before. So are a client part's props, which the browser reads of the
component, where the server part leaves another value in a prop's place (`if (labels === null)
labels = DEFAULT_LABELS;`): "The prop `labels` of components/reassigned, as its server part leaves
it, is a `Proxy`, or holds one, …" (`sentProps`, `src/authority/tree.ts`). A site's code is held to
its steps by what it makes (`$.counted`), whose measure refuses a Proxy, but a constant read as it
is is nothing it makes: this check is what refuses such a Proxy handed to a site's element that is
a reactive component. A site's element that is a client component or a tag — a module's export,
`<p>` — is handed its props as JSON carries them, as before, as React's Flight carries a client
component's props: a Proxy there is sent as a plain copy of what its traps answer of the keys it
owns, an array of another prototype as a plain array. What crosses to the authority is no such
value either: a list a request carries is read by its own slots alone, whatever its prototype.

When a generated React component already subscribes to an authority state, the compiler can
emit React's `useState` for a subsequent browser-owned string, number or boolean literal.
In the Project Todo editor this applies to the estimate step, the detail toggle and the draft.
In the private note fields it applies to the draft after the saved memo subscribes. The earlier
subscription in the same component still triggers a render on a frame change, so a controlled
input can recover its current value after a native form reset. The compiler keeps the framework
hook if the project's configuration or browser package mapping could redirect the React import.

The Project Todo workspace can also use React's `useState` for its memo. Immediately after
the memo, the projected filter hook subscribes to its local input using the same framework
runtime. The same client calls `useSites(part)` before returning its JSX. A frame change still renders the workspace,
including its controlled textarea. If the filter uses the full hook, application code runs
between the declarations, or the compiler cannot establish which runtime they share, the memo
keeps its framework hook.

A component without client hooks is rendered by the authority alone, as a Server Component is — `Project`,
`TodoList`, `TodoDetails` — synchronous or async, and nothing of it reaches the browser but what it
renders. A component with client hooks uses what the authority made of its server part to render its
interactive JSX.

A component takes `children` as React gives them, and hands them on: `ProjectAccess` renders
`<>{children}</>` once its access check passes, `ProjectLayout` renders them inside its `main`, and
`ProjectWorkspace`, a component with state, shows them in a `Disclosure` of the browser's
([Slots](#slots)). What the element holds between its tags is rendered by the authority, as the
element's own JSX is, where the component puts it: a component that refuses the session renders
nothing in its place, and nothing it was handed is evaluated.

### Branches after the last hook

After the last unconditional hook, use `if`, `else`, blocks, `const` and early returns. Every
path must return a value. Return `null` to show nothing. This works with and without an
authority.

**Check access on the server before the first client hook.** By the time the browser
evaluates a branch it has already received the client props, evaluated states and any
authorized field bindings. Returning `null` cannot keep these private. In particular,
make any decision to grant write access before binding a writable field. Derive the
decision from trusted server data. The authority checks the server part again on writes.

As a safeguard, each client render decision can depend on at most one independent
scalar input delivered by the server. The browser needs even a value read only in the
condition. A delivered input can control its own display, but cannot guard another
input or registered update used on only some paths. The compiler distinguishes
inputs a path might use from explicit dependencies shared by all continuations.
For example, invoking a method can expose its receiver to the method, but that
alone does not show that all its properties are used on both paths.
TypeScript must establish that the delivered value itself is a scalar. Selecting a
boolean from an object still sends the object. For instance, check `data.allowed`
before the first hook if the component receives `data` with both `allowed` and
`secret`. Separate uses of a container in two branches might select different
members, so only a use in their common continuation counts as shared. This can
reject even identical projections. The proof uses the prop's declared type, so
it can also reject a branded string or a union with an object, even if a server
check narrows the union to a scalar. Pass authorized scalar props separately or
keep the shared work after the branches rejoin.

In a build without an authority, the root checks a server-supplied React
`useState` initializer before passing it to the client. Only a scalar or
`null` can pass. The state can still accept objects in later browser edits.

Split `if (!allowed || !title) return null;` when only the remaining
path shows `title`. Move `if (!allowed) return null;` before the first hook.
The check for an empty title can stay after the hook.
The compiler follows aliases and handlers and compares the field and updater together.
Two handlers using the same setter can grant different operations. Authorize each
operation on the server before exposing it to a client. Each declaration in a
`const` statement has its own dependencies. A custom hook can return a local toggle
alongside a field. A state value and its display label derived in the same hook
count as one input. Two calls of that hook have separate states, even if both
start with the same value. Reading a known member such as `labels.hasTitle` of a
hook result follows that member's inputs. This includes a named selection through
an alias or a binding pattern such as `const { hasTitle } = labels`. For example,
after `const [, ...tail] = pair`, reading `tail[0]` selects `pair[1]`. A pattern
with additional input reads retains those dependencies. Using the whole result, a dynamic key
or an invocation that passes the result as `this` keeps all its inputs. Calling
`title.trim()` after `const { title } = labels` passes only the title as `this`.
A local setter stays local even when the server supplies the initial value. This
conservative check may also reject a display choice between unrelated props.
The application remains responsible for authorizing
every client input, including members of a single object and values used in expressions.
A local toggle can still reveal already authorized data.

```tsx
import { useState } from 'react';

export default function Details({ title }: { title: string | null }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button onClick={() => setOpen(true)}>Open</button>;
  if (title === null) return null;
  const label = title.trim();
  if (label) {
    return <strong>{label}</strong>;
  } else {
    return <span>Untitled</span>;
  }
}
```

The checks cover tests, initializers, handlers and every return. The compiler rejects hooks
inside this flow, including calls inside nested functions, and unreachable statements. This
includes hooks identified by their declared name behind a default import, named React
re-exports and direct local aliases. A constant
preparing a native initializer can be reused on any branch under the same placement rules
as for one return. A guard before the first hook stays on the server. The compiler asks
TypeScript about the original uses of a binding when a generated prop or capture needs a
narrower type. This includes reads in event handlers and after a join. A type query contributes
to the type a binding must retain but does not by itself send the value to the browser. A persistent setter can
take a function declared in the same block, including one typed with `satisfies` or `as`.
The existing rules for what that function can capture still apply. A local setter can be passed
directly to an ordinary client child on any return path.
Call setters directly from event handlers. The compiler refuses to store a framework
writer in a block-local constant where it cannot track subsequent calls. Keep
reactive children and server-rendered slots in the existing single-return form. Ordinary JSX
and client components can appear on either path. Loops, `switch` and `try` are outside this
first set of render statements. The server part and nested functions keep their own syntax.

The compiler records the original statements and a graph of blocks with explicit successors
and return values (`render-flow.ts`). Each shared continuation has one block. The compiler
indexes value and type references by their declarations, so identical names in two branches
can refer to different values. It uses TypeScript 7's public AST and type checker APIs.

The same planner considers public and private components for one return and for many.
It aligns the returned trees by child position under matching hosts and fragments. The server
view can keep common markup, including siblings of an interactive region. One mounted client
owns the guards and returns the appropriate JSX at each exit. An independent counter can
keep its own private component when it stays mounted in the same place on every path. If
the compiler cannot establish that, the state stays with its original owner. In particular,
a cut must preserve React's treatment of a fragment among siblings and restore controlled
fields on every exit after a form reset. A guard that reads a live import may change
between renders, so a sibling update must still run it.

A display calculation such as `const label = compact ? 'A' : 'B'` after the last hook can
also move to the view. It must run on every path, depend only on available scalar inputs
or other such calculations, and have a bounded result used only as text in the view. The
planner charges the widest possible result to Flight. An alias keeps that bound.
An alias of a prop has no known byte limit. A state read, an unknown call, or a
value needed by a handler keeps the calculation in the client. In the example above,
`title.trim()` still runs only when the title exists and the panel is open.

All emitted alternatives count toward client size. For an update the planner counts the
largest amount of work on one path, including the mounted components that run for that
state. The usual checks on Flight and render extent apply. The server needs no branch
selector, extra request or runtime analysis.

### The boundary of a client

Which of a component's returned JSX the browser renders, and which the server does, is drawn by one
planner, of the component's code alone (`plan-boundary.ts`), and held to checks of what a render
observes (`boundary-legality.ts`). Where one of its plans is no worse than the one the planners of
each shape draw — the shapes the rest of this section describes — the compile writes it; everywhere
else it writes theirs. For a standalone effect the comparison and fallback use one client for the
whole return. Splitting off a state could otherwise skip an effect on that state's updates.
For other components the shape planners stay as the fallback wherever each generic plan is worse or
renders otherwise. Whichever drew it, a plan is one record
(`boundary-plan.ts`), and one printer writes the client and the view of it (`print-boundary.ts`).

- **What needs a client.** A node of the return the view may not hold: anything but a host element
  of literal attributes, text, an empty expression or a fragment (`viewLegal`) — a handler, a
  value in braces, a component, a site — but a slot's child, which the view renders as the
  authority rendered it, and a prop the view shows as text. The nodes whose browser code reaches one
  statement are one group, with those statements, and so are the sites and the controlled fields.
- **The cut.** Each group is rendered by the smallest run that holds it — one node, or a run of one
  parent's children, whose ancestors the view holds — a unit the view places by reference, its
  client. The planner draws the finest cut, the merges of the runs one parent holds, each lifted to
  the wrappers that hold its runs alone, and the whole return, one client the host renders; and the
  default plan, which hands the part and moves no state to a private unit. The view renders the
  rest: the static markup, the props it shows as text, and the fixed slots at their positions.
- **The inputs.** Each unit the view renders is handed the narrowest input it reads — nothing, its
  scalar props, the states map, the props and the states, or the part — as today's narrowing hands
  a client of the same run, with or without a private child.
- **The private units.** Inside a client, each state of the browser's, and each subscription, is
  owned by the smallest run that reads it: a private component of the same client module
  (`ClientRegion`, `ClientRegion$2`, …), handed what it reads, so that a change renders that run
  alone.
- **Element props.** Inert JSX inside a private unit's run — markup that reads no binding — is made
  by its parent and handed as an element prop (`children`, `element1`, …), at most 32 a unit; a
  field form's trailing forms and links are made lazily, after its fields are read.
- **The checks.** A plan is drawn only where: the view holds what a Server Component may; each
  statement has one owner, and the units are a tree; each name a unit reads is in its scope, types
  and what a site sends among them; each `useId` path, and the order of effects and subscriptions,
  are the component's; no two subscriptions that may read one column stand in sibling units; what a
  render that is skipped would have made is inert — a `ref` React calls again, JSX in an attribute's
  value, what a lazy prop's memo keeps; a private unit reads nothing untracked (the clock,
  randomness) and no such `ref` as it renders; code that may observe its scope whole, a direct
  `eval`, is one unit's; React's hooks are known by any alias, and beside a state the authority
  evaluates no state moves into a private unit but where the build proves that `react` is React's
  own package — no `next.config.*` in the project's directory or one above it, no Babel
  configuration in the project's, no platform's adapter around the build's (`browser-build.ts`);
  Flight's placement holds (a slot's fragment under a host of no attributes, a literal host around a
  site); and the printer can print it.
- **A `ref` React calls again.** React calls a `ref` at each commit that hands it another function,
  so one the component makes as it renders is work of the render: an arrow written in place, a
  constant that holds one, a member of an object it makes, what a call answers, a `useCallback` of
  no list. It is none where the value is told to be kept: `null`, an import, a prop, `useRef`, the
  value or the setter of `useState` or `useReducer`, a `useCallback` or `useMemo` given its list,
  and a choice among such (`boundary-legality-refs.ts`). What is not told is taken for work, and its
  unit renders as the component does.
- **No worse than today's, and rendering as it.** Of the plans that pass, the compile considers
  those that, beside today's plan of the same component, send no more in Flight, are worse in no
  measure of the yardstick — the props that cross and whether a whole map does, the states map, the
  elements the clients write and the static text they write, by its characters as React renders
  them, and of each state, the elements its change renders again — and render as today's does what
  the measures do not see: the same `useId` path of each node, and of each hook of the component's
  own that may ask React for an id (`useId` itself, or a hook that is not React's own); the same
  order of the subscriptions, and no authority state's descriptor read again, as another state
  changes, that today's reads not. Nor does it consider one that draws the JSX in more than the one
  place where a tool's directive stands in it (`eslint-disable`, `istanbul ignore`, `@preserve`,
  `#__PURE__`), which a cut may part from what it applies to (`gatesOf`).
- **Updates.** For each state source, count the generated component bodies that run on one
  update. These are the owner and its descendants, including private units. Sibling owners and
  ancestors that only resolve a descriptor stay out of this count. It estimates work for one
  update in isolation. React may batch updates, retry work or replay a render in development.
  For branches, count all the client JSX and text once for code size and use the largest path
  for render extent. Neither measurement adds runtime instrumentation.
- **The choice.** Keep the previous choice's Flight bound and render extent for each state.
  Compare the eligible plans, including a public cut before adding private children, on the
  measures above and the invocation count for each state. Eliminate a plan if another improves
  any measure and worsens none. Among the remaining plans prefer cheaper Flight
  (`plan-boundary-wire.ts`), then fewer calls summed over the states, fewer public units and
  finally fewer client nodes. Where none passes the checks, keep the shape-specific plan.
  The generic plan is written for 554 of the 622 inputs of the boundary corpus
  (`test/fixtures/boundary-corpus.json`).
- **The printer.** The client's module is a function component of each unit of the plan, and the
  view is the component's return with each unit it renders at its place (`printBoundary`). A private
  unit holds what its parent hands it by the same names in every shape, each a member of one object:
  a state's value, and a state's input, which the unit subscribes to, by their places
  (`inputs.value0`, `inputs.input0`), and an element by its prop (`inputs.children`). The object is
  `part` of a unit handed the states map, which reads its states off it as the root does. Two units
  take theirs destructured: one handed elements alone, and one handed an element as the function
  that makes it, beside its part (`{ part, renderSuffix }`).
- **The planner's work.** For one component the planner reads at most five million nodes of syntax,
  each plan drawn and each plan checked counted as the component's nodes; past them it stops, and
  the compile writes today's plan (`plan-boundary-budget.ts`). The bound is a count and never a
  time, so a component is drawn alike on every machine. It is far from what a person writes: 320
  buttons with a state each take a fifteenth of it, as does the largest of the corpus, a chain of a
  hundred states.
- **The application's own client.** A view of a component within the bound of nodes resolves a
  client the application registered under the component's id before its own, as the host would
  render that client were there no view.
- **A build whose JSX is not React's** draws no view, as before.

What an application may rely on stays: the HTML a view and its clients render is the component's,
the `useId` values and the order of effects and subscriptions are as before, and a client the
application registers under a component's id still renders in its place. What may change is the text
of a component's client module and view: which static markup the view keeps, how many clients it
places, the names of the private units and of what each is handed, and the narrower input the host
hands a client.

The planners of each shape, the fallback, draw as follows. The compiler can move the Client
Component boundary down the returned JSX when only part of it needs the browser. For example, in
the following component the heading and section belong to a generated Server Component. The button
and the state it reads belong to one Client Component.

```tsx
const [open, setOpen] = useState(false);
return (
  <section>
    <h2>Details</h2>
    <button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'}</button>
  </section>
);
```

The surrounding JSX may contain fragments, text and structural HTML such as `div`, `section`,
headings and `label`, with literal attributes such as `className`, `aria-*` or `data-*`.
When several children need the browser and a static sibling precedes or follows them, the client
returns one Fragment from the first such child through the last. For example, a heading can stay
on the server while a counter, its buttons and `{expanded && <p>Details</p>}` share one client.
Everything between the endpoints, including text and whitespace, stays in order. A direct
`&&` child can join this group when its left operand is an identifier, its right operand is a
JSX element and the group includes an unconditional JSX element. The client stays mounted when
the condition changes.

In the D1 and Drizzle `TaskFilter` examples, the server renders `<section className="filter">`
around one client. The client subscribes to the authorized rows and passes them to a private
component that owns the checkbox, filters the rows and renders the keyed list.
The list's `className` can choose between two string literals using the checkbox state,
as in `<ul className={hideDone ? "compact" : ""}>`. The expression can also be assigned
to a local constant with an inferred type or a `string` annotation and used by name.
The private component owns the constants the list reads and takes only the authorized rows.
When the only children are two or more unconditional JSX elements that need the browser,
the returned structural element can move to the server if it has a nonempty literal string
attribute. JSX comments and indentation may appear between the elements.

The same outer wrapper can move when the component renders [dynamic sites](#dynamic-sites).
In `ProjectWorkspace`, the server renders `<section data-testid="workspace">` around one client
and passes it the complete part. The client keeps its memo, renders the disclosure around its
fixed slot, and selects the filtered list and keyed panel contents from the part. Its `Suspense`
boundary stays around the list and panels.

A fixed heading or footer can also render on the server when all the slots, dynamic sites and
browser work are inside one unconditional structural element. For example, given a section with
a fixed heading followed by a div containing the controls and sites, the view renders
`<section><h2>Board</h2><Client part={part} /></section>`. The client returns the entire div,
including its slot lookups and any keyed site list. The view can emit the heading while the site
content is pending.

Independent buttons can leave the static content **between** them on the server.

```tsx
const [count, setCount] = useState(0);
const [open, setOpen] = useReactiveState(false);
const next = count + 1;
const increment = () => setCount(next);
return (
  <section>
    <button onClick={increment}>{count}</button>
    <p>Each click adds one to the counter.</p>
    <button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'}</button>
  </section>
);
```

The first button owns `count`, `next` and `increment`. The second owns `open`. The generated server
view renders the paragraph between two client references from the same module. Each takes zero
props. The compiler follows local bindings through event handlers to their state and setter.
Each button must render unconditionally and own one React `useState` or browser-initialized
`useReactiveState` call. Both hooks can start from a string, numeric (including negative) or
boolean literal. Literal structural elements and fragments can wrap any number of these buttons.
In this button extraction, the parent where successive branches meet has rendered
static content between the branches. A heading before all the buttons or a JSX comment between
two branches does not count. The view keeps the separators and wrappers at their original positions.
A prop used only by the authority can still guard the component.

The compiler also follows dependencies across a returned tree of unconditional hosts. For
example, two buttons that update the same counter can share one client, with a paragraph
between them. A static section around them can render in the view. If the section itself
displays the count in an attribute, its owner also renders the section on each update.

A counter display and its button can form one client while a separate disclosure forms another.
When a fixed slot lies between the two, the synchronous view can place the slot at its original
child position between two client references. Both clients receive only their own inputs. A
handler that also reads the other control's state can keep them together. Choosing a public
boundary trades the markup and references sent in Flight against the inputs that each client
can omit. The compiler bounds the search and the markup it moves into the response. Once it
selects separate clients, it can place a literal wrapper such as `<aside>` inside the client
that renders its only child. The same client references then produce the original HTML with
less markup in Flight. A rendered sibling, including a space, keeps the wrapper in the view.
For these cuts a string prop used by the controls stays in the original props map so React
can send one shared map for several keyed instances, even when the string is large.

A button using React `useState` can receive its own required `string`, `number` or `boolean`
props declared in the component's inline props type. Sibling buttons using a browser-initialized
`useReactiveState` can participate when they need no props. For example, in a group of
three buttons, a counter can use `useState(initial)` and `const next = count + step`, a toggle
can display its own `caption`, and a third button can use only its local state. The view passes
`initial` and `step` to the counter and `caption` to the toggle. The third button takes zero props.
A local `const` can name the initial value before the hook, as in
`const seed = initial; const [count, setCount] = useState(seed)`. A button can also read its
own prop directly in JSX or capture it in a click handler. When the only client work in an
extracted view is one button, the same dependency analysis can narrow its input. A button with
only literal-initialized browser state takes zero props, including when the view keeps fixed slots
around it. A button using React `useState` that needs one required scalar prop receives only that
prop, even when a local alias or event handler captures it. If the prop initializes the state
directly or through a preceding constant alias, fixed slots before or after the button can stay
in the server view. The button receives the initial value and retains its state across updates.

Shared dependencies, authority-backed states, and inputs such as an optional prop, an object prop
or a `null` initializer keep the controls together. Form fields such as `<input>` and `<textarea>`
also stay with their original owner so that a sibling update can restore a controlled field
after a form reset.

The compiler also builds a dependency graph for the component's browser code. A state, its
setter and a handler that captures it can move into a private component when every use belongs
to one unconditional JSX range. For example, two controls can share an `open` state while the
control between them owns a separate `pinned` state. The middle control can keep `pinned` at its
original position. Updating it skips the enclosing component. The compiler compares disjoint
ranges of ordinary structural markup and local state using the declarations and JSX an update
would reevaluate. It models one update for each setter reachable from the range, including
through a handler. When there are too many sibling ranges to compare, each reachable setter
supplies one candidate. The compiler follows dependencies between ranges to find the first and
last uses that must stay together. Interleaved controls can share a private component, and
independent controls can update separately across many static siblings. The compiler checks the whole
retained JSX for observable render or form behavior. After it chooses a range, it can leave
static siblings at either end in the parent. For example, if a fixed icon precedes `{count}`
and its update button, the child can start at `{count}`, so a click skips the icon. The narrower
range must own exactly the same declarations. If the compiler cannot check the whole tree within
its node budget, the existing owner renders it. Private components are emitted into the existing
client module under the same Flight reference. When the server view already places every fixed
slot, the compiler can also split independent local controls inside the remaining client JSX.

A counter using React's `useState` can also update independently beside several states initialized
by the authority. For example, a parent can keep two `useReactiveState` calls seeded by required
string, number or boolean props and their buttons. Each parent state follows its seed until its
setter is called. The counter's own button and hook can move together into a private
component. Several unconditional dynamic sites can read the same primitive state, different states,
or several states each. The parent registers all its sites together. Clicking the independent
counter skips that registration, and changing a site's input still updates its content. Every use
of the counter and its setter must belong to the extracted element or its declarations.
A browser-initialized `useReactiveState` alongside the authority state keeps the original
owner, where the compiler can emit React's `useState` for a subsequent literal initializer.
A custom hook can stay with its parent when it takes one simple seed parameter, calls
`useReactiveState(seed)` and returns that state's value and setter directly as a pair. Each
call keeps its own state, including when the parent calls the same hook twice. For these additional
parent states, hooks and sites, the compiler checks the runtime imports of the generated client and
each copied hook before splitting the counter. An unverified import or a hook that can observe the
parent's renders or commits keeps the controls together. With `authority: false`, a Next.js server
root can seed the retained states and hooks in the same way. Dynamic sites require an authority.

With a single direct `useReactiveState(seed)` initialized from a required string, number or
boolean prop, a sibling can display the native counter next to its button. The compiler moves
both elements into one private component without adding a DOM wrapper. The parent must have
no server slots or dynamic sites. Only ordinary JSX comments or formatting whitespace may
separate the two elements. Both build modes check the runtime imports of the generated client.
A standalone compile that finds a Next.js configuration file keeps the adjacent pair in its parent.

A fixed label inside an updating button can stay at its original position while the parent
creates its JSX. For example, the parent can pass `<span><strong>Text size</strong></span>` as
the private child's `children`. Clicking the button then reuses those elements. Each selected
region can receive one such subtree. The compiler chooses the largest unconditional group of at least two structural
HTML elements with only literal attributes and text, with ties settled in source order. The
dependency graph must prove that the subtree reads no bindings.
When a fixed child already qualifies, a larger group can contain ordinary JSX comments or
direct string literals such as `{' '}` and `{' — '}`. These children keep their source text
and add no elements to the size comparison. Ties keep the existing choice, and a relevant
tool directive keeps the original literal subtree.

The same graph determines whether the synchronous view can render a client with zero props.
When the view has placed all fixed slots and consumes every forwarded prop, a client whose
hooks and retained JSX need only local values receives `<Client />`. This can also move a
single fixed slot beside that client through unkeyed fragments. The fragments must hold the
slot alone under an attribute-free structural host. The client can own one unconditional
element beside the slot, or two to four adjacent, independent local controls entirely before
or after it. Two buttons can each own the local state, setter and declarations they use while
the view sends one client reference with no props for both. The view preserves the other child
positions so that components inside the slot keep their server-rendered `useId` values.
The four-control limit keeps these positions smaller on the wire than the original client input.
The host carries the original key directly in Flight. The view places the authorized slot at
its original position and can send the client reference while the slot is pending.

An extracted view sometimes removes its own text props by copying the remaining props into
a fresh object. If the dependency graph proves that the client uses a smaller set of required
scalar props, the compiler can pass those fields directly under their original names. A read
in an event handler counts even when the handler captures a local alias. A prop used for text
in the view and only in a supported `typeof` query in the client can stay in the view. The
generated client keeps the type without receiving the value. For example, a view may render
`heading` and `caption` while its button reads `step` and its hook uses `typeof caption`.
Text extraction already removed `heading` from the copied props. Projection removes
`caption` too, so the view passes only `step` to the client.

The generated view reads fixed keys, passes any required state descriptors to the client and
leaves fixed slots at their original positions. Views that forward the original props object
retain its identity, so Flight can share it across repeated instances. An observable `part`, an unknown
dependency or a key with special meaning to React keeps the existing input.

The compiler also follows nested reads of JSON props in a generated client or an application
component rendered by the authority. It follows local functions and statically resolved imports,
including reads in callbacks. For example, if a deployment list maps its rows to
`row.id` and `row.project.name`, each row can travel with just those fields. The list keeps its
length and order. A dynamic lookup, enumeration, spread or call into code the compiler cannot
read keeps the complete value at that point. When a wrapper can inspect a child element's props
before React renders it, the child receives the complete value as well. The authority can narrow
a module's own JSON props. It keeps the elements that module receives as children or props
complete, including descendants in slots, sites and deferred parts. Standalone elements and those
directly rendered under a fragment, a DOM element or React Suspense remain eligible. Supported array operations
assume their ordinary JavaScript implementations.

The production Next.js adapter checks the final module aliases and loader rules against the files
and imports used for this decision. A generated host with a matching build requests the selected
fields in its existing authority call. They then travel in Flight on both the first render and a
view refresh. Direct root renders with no session keep their original wire format. A route that
renders a live view for anonymous visitors can still select fields on render and refresh. An old
host, a custom element registry or a build whose imports cannot be verified
receives the complete props. The authority keeps complete cached trees and state, and applies
selection as each authorized part is ready. Deferred parts can still arrive after the first byte.

A [build that runs no authority](#a-build-that-runs-no-authority) selects the same fields with no
authority to ask (`root-property-consumers.ts`). Each root whose clients read less than whole props
names its build and the paths of each prop (`RootReads`): those its own client reads, which
`renderPart` keeps once it has copied the part's props as JSON carries them, and those each Client
Component its server part renders reads, which `renderPart` — or `renderTree`, of a root without client hooks
— keeps in the tree the server part answered, through lists, fragments, DOM elements and Suspense,
and no further than any other component. States, slots and any value that is no plain object or list
— or is one of its own `toJSON`, which Flight writes in its place, or a list of an accessor's item —
stay whole, and a selection that leaves nothing out is not written: a list's items are read by their
indices, once each, as Flight reads them, and none of its own iterator or methods, and a field or an
item of a proxy as its trap answers it. The build records what the
bundle must resolve as the compile did (`property-build.json`), which Next.js's adapter checks
against the final config, as of a build of the authority, before it defines the build in the
server's bundle; a bundler's plugin is given the same by `compileNoAuthorityProject`
(`properties`), which Vite's plugin checks by watching the build (below). Without either, in
development, or of a build whose imports cannot be verified, every root hands its props whole. So does every root of a React that can taint a reference
(`experimental_taintObjectReference`, of its experimental build, which Next.js takes of
`experimental.taint`): React refuses a tainted object by its identity, and a copy kept to the paths
read is another object, which it would hand. The props and the states of a component's client part
are copies whatever the paths say — as JSON carries them, which a tainted object has no identity
in — so a config that turns `experimental.taint` on of an application that runs no authority is
refused ([A build that runs no authority](#a-build-that-runs-no-authority)).

In the counter fixture, the server view passes `<Client states={part.states} />` once. The client
reads the authorized count descriptor and passes it to a private component that subscribes to the
count and renders its output and all three update buttons. The disclosure button and the following
`{expanded && <p>…</p>}` use a separate, literal-initialized boolean in `LocalDisclosure`.
An optimistic count update renders the counter controls independently of the disclosure. Closing the
paragraph keeps the disclosure mounted. If the disclosure falls between the counter's output and
buttons, the parent keeps the count subscription and only the disclosure moves. A disclosure that
reads the count, or whose state is used elsewhere, stays in the original component.

In `TodoReadOnly`, the title subscription and its `<h3>{title || '無題'}</h3>` move together
into a private component in the same client module. The completion and estimate paragraph has
its own private component too. The parent obtains the inputs from the authorized state map in
declaration order. An optimistic estimate update through a separate editor renders the paragraph
without rendering the title.
The server view passes `states={part.states}` once and renders the static caption. A separate
caption can also display a required string prop on the server while the heading keeps its own
subscription. Both components receive confirmed frames through the same live context.

The title can also be a `span`. When it is the sole display of that state and the compiler
can trace its subscription and the paragraphs' subscriptions to independent columns of
the same database row, the title subscription moves with the span. The span stays in its
original position. Updating the estimate then renders the paragraph on its own.

This split applies to a client range containing one unconditional title (`h1` through `h6` or `span`)
and one or more paragraphs in any order. They can carry literal attributes such as `className`,
`aria-label` or `data-testid`. The heading displays one read-only state, either directly or with
a string literal as its `||` fallback. The paragraphs can display other read-only states directly
or use one to choose between two string literals. When a section, div or shorthand Fragment
contains just this range, the original client can render its own root and private heading.
A state shared between the heading and a paragraph, an event handler, a form control, a custom
hook, a slot or a dynamic site keeps its existing owner.
When exactly two paragraphs display state, the compiler can separate their subscriptions if the
heading and each paragraph use distinct fields of the same database row. The final statement in
the component's server part must declare that row with `const row = db.table.where(…)`. Each state
selects its field directly from that binding. Each paragraph subscribes in declaration order, once
per state binding. For example, an estimate update can render its paragraph independently of the
completion paragraph. A later authority statement, a shared or uncertain field, or more than two
state-bearing paragraphs keeps their subscriptions in the parent. The independent heading can still
be extracted.

In the D1 and Drizzle task filters, toggling the local checkbox renders the private child
without reading the authorized list descriptor again. When the parent receives new rows, the
child applies the current filter and uses the original key and label of each item. The server
view passes the authorized state map once.
The task title and completion inputs share an owner so that a sibling field's optimistic update
restores the controlled checkbox after a form reset.

In the Project Todo publication settings, the server view passes the existing props and states
to one client. A private component keeps both controlled inputs, the publication status and
their three subscriptions together. It reads the field descriptors in declaration order.
Editing the title or internal note updates both inputs and reuses the publish and withdraw
forms and their navigation links. A new project ID rebinds both actions and updates both links.

The compiler selects this split when every field and setter is used in the leading controls
and status, and the trailing forms and links depend only on the forwarded project ID and
the imported server actions. The client first builds that trailing JSX after reading the
fields and evaluating the preceding markup. A link that also reads a field, or a trailing
component with its own render behavior, keeps the existing owner. A tool directive such
as `{/* c8 ignore next */}` before a form also keeps the existing owner so the directive
continues to apply to that form.

In `TodoRow`, the list item begins with a link and ends with the completion status and estimate.
The row owns all three subscriptions and renders the trailing text directly in a Fragment.
Keeping the Fragment in the same child position preserves text separators and the IDs of
components inside the link. The row still evaluates the link destination on an optimistic
update, and the list uses the same client reference for every row.

For a row that starts with a plain `<span>` or a link to a fixed destination, the private
summary can subscribe to its own fields. The retained markup must have only inert attributes
and text whose values the compiler can prove are scalar. Starting at the end of the state
declarations, the compiler can move subscriptions used only in the summary when their database
columns are independent of every subscription left in the parent. For example, if the declarations
are completion, title, and estimate in that order, the parent can keep completion and title, and
pass the completion value and the authorized estimate descriptor to the summary. The parent
obtains the descriptors in declaration order. An optimistic estimate update then renders the
summary alone.

When this read-only row also uses props, the host passes `{ props, states }` under the row's
original key. In `TodoRow`, the props identify the project, task and filter for the link. The
states supply the title, completion status and estimate. Both maps come directly from the
authorized row, so rendering it skips the full part and its empty slots object. A row that
uses another hook or inspects the full argument keeps the existing input. A replacement
client registered under the same ID also receives the full part.

In `OwnProjectNote`, the outer section subscribes to the state displayed in its `data-note-user`
attribute. The persistent text input and the local draft textarea move together into one private
component. Editing either field updates both controls while leaving the parent alone. The parent
passes the static heading to that component, which renders it and the fields at their original
sibling positions. The whole form still uses one client reference. This extraction requires a
static heading, two unconditional controlled text fields and exclusive uses of their values and setters.
The registered note receives `{ states }` with the authorized memo and owner descriptors. An
existing caller can still supply `{ part }`. A replacement client receives the full part.

In the small `next-reactive-state` fixture, `TodoEditor` keeps the row ID and local disclosure
state. A private child owns the title and completion subscriptions, their controlled inputs and
the status text. It also renders the button and optional panel supplied by the parent in their
original positions. Both inputs rerender on an edit to either field and when the disclosure
changes, so a render can restore a sibling after a native form reset. The host passes the
generated editor `{ props, states }` under its original key. The two maps supply the ID and
the writable field descriptors. Existing callers can still pass `{ part }`, and the host
passes the full part to a replacement client.

A required `string` prop displayed directly as JSX text can stay in a structural element on the
server. In `MemberEditor`, the view reads `id` from the authority's existing part and renders
`{id} の編集権限` inside the label. Its client contains the checkbox and its state binding. A prop
also used by the client, for example in an event handler, is still passed to it. Text stays in
the client when its prop binding is reassigned there or the component's prop types refer to it.

In `MemberEditor` and `CounterAccess`, the checkbox needs only the state the authority supplies.
The generated view passes `<Client states={part.states} />`. For a component without slots or
dynamic sites, this applies when the client needs one directly declared `useReactiveState`
evaluated by the authority and reads no props. The read-only heading, the keyed task filter
and the counter with a local disclosure described above also receive the state map when it
supplies every authority input they use. Other hook combinations, opaque render expressions
and handlers that read the full part keep the existing client argument.
The state carries the same field binding for writes or the same initial value for a local state.

A directly registered client can also receive the state map alone. In the D1 and Drizzle
fixtures, each editable task row renders one `TaskTitle` with `{ states }`. Its checkbox and
text input share one owner. Each reads a directly declared state and calls its own setter with
the checked flag or text from the change event. The host passes the authorized map under the
row's original key and skips building the full part and its empty slots object.
A retained prop, another hook, a slot, a dynamic site or a handler with other dependencies keeps
the full part. Existing registries and callers that pass `{ part }` continue to work.

Fixed [slots](#slots) can stay in the Server Component when each occupies a whole child of the
returned structural element or fragment, or a whole child of a static structural element directly
inside that root. All slots must be outside the retained client range. For example, a
`<footer><TodoCommands /></footer>` after the controls stays in the view, which places the
rendered slot inside that footer. If it renders every slot and the client needs one or more
authority states and no other part fields, the view passes `<Client states={part.states} />`.
In `TodoEditor`, the client receives the title, completion and estimate bindings. It keeps its local
draft and the hook that updates the estimate, while the view renders the command forms after the inputs.
A client that still reads a prop or can inspect the full argument receives the remaining part
with empty slots.

These planners check the work the client runs during render, including its state initializers
and custom hooks. An unknown call, a global that may have a getter, or a local read before
its declaration keeps the slots under the original client. The one planner keeps a slot there for
a hook that may run an effect, wherever it is called, the JSX included, and for none of those
three: React runs an effect of a hook alone.
For example, an editor's layout effect can focus its input after a command in a child slot
mounts. Keeping the slot under the editor preserves that focus order.

Other direct expressions keep their enclosing element on the client, as do spreads and handlers
on the element itself. A deeper slot or a slot between controls stays with its owner unless
the compiler proves it can place the slot in the view and preserve its React child position.
The outer wrapper and static siblings described above can surround a dynamic site owner.
A `<style jsx>` block keeps the JSX together.
Next.js renders the wrapper synchronously from
the authority response used for the first render and for subsequent views. Hooks, closures and
setters stay together in the client module.

A TypeScript suppression directive on the return or in its JSX keeps the return together.
Extraction uses React's JSX runtime. The Next.js adapter and `reactive dev` read the project's
selected TypeScript or JavaScript configuration, including its extended configurations. The
standalone compiler uses the conventional `tsconfig.json` or `jsconfig.json` for the app directory.
A custom `jsxImportSource`, or an existing application module taking the generated view's name,
keeps the original client boundary.

### What a compile writes

```text
node src/compiler/cli.ts <srcDir> --out <dir> --app <appDir> [--database <specifier>#<export>] [--no-authority] [--check]
```

compiles every `*.reactive.tsx` under `<srcDir>` — none under `node_modules`, a test runner's
`__mocks__`, a hidden directory or `<dir>`, none that is itself hidden (the `._Board.reactive.tsx`
that a volume with no extended attributes writes beside a copied file is no component), nor through
a link — with the custom hooks, the
`'use server'` modules and the shared modules they reach, and each `'use server'` module there
named `*.operations.ts`, which nothing need import
([Server operations in a component](#server-operations-in-a-component)), in memory, and
reports every refusal as `file:line:column: reason`. It writes only once it refuses nothing;
`compileApp` and `writeOutputs` of `./compiler` do the same. `--database` names the
application's database, `@/db#db` unless given. Its configured export may also be named `routes` or
`middleware`; those names do not conflict with generated routing declarations. `--no-authority`
writes the build of an application that runs none
([A build that runs no authority](#a-build-that-runs-no-authority)). With `--check` it
writes nothing, and exits 1 where
a file is not what it would write, or is a leftover: a file under `<dir>` that opens as the
compile's files do and that it no longer writes, which a write removes — before it writes
anything, with the directories that leaves empty, so that a file renamed in case alone, or a
directory a file now takes the name of, is written afresh under its own name. A directory under
`<dir>` that cannot be read (one made by another user, or by an earlier build run as root) is
reported, by a check and by a write alike, as the error names it — `EACCES: permission denied,
scandir '…/blocked'` — and a write stops before it writes anything: it may hold a stale file the
scan has not seen, so make it readable, or remove it. A directory that is not there holds none.

| File                                             | Written for                                                     | What                                                                        |
| ------------------------------------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `<id>.authority.mts`                             | each component                                                  | The authority's program: `evaluate(props, $)`, `writable`, `updaters`.      |
| `<id>.client.tsx`                                | each component with state                                       | The Client Component or components with their hooks and interactive JSX.    |
| `<id>.view.tsx`                                  | extracted client JSX in builds with an authority                | The Server Component that places the clients in the surrounding markup.     |
| `<id>.root.tsx`                                  | each component                                                  | What a page renders in its place, with no node prop: `renderRoot({ … })`.   |
| `<module id>.ts` or `.tsx`                       | each module of custom hooks                                     | A copy the browser runs, each update its setters are given registered.      |
| `<module id>.ts`                                 | each `'use server'` module, imported or named `*.operations.ts` | A stub whose every export asks the authority to run the original.           |
| `elements.ts`                                    | the application                                                 | The import map the host renders the authority's tree with.                  |
| `server-functions.ts`                            | the application                                                 | `update`, which every setter writes through; `view`, a root rendered again. |
| `kept-fence.ts`                                  | a build that keeps a root in the deployment's cache             | `keptFence(user)`, the user's fence, which every kept root's entry imports. |
| `shared-child.tsx`                               | a build with a shared child                                     | The cached component (`'use cache'`) a shared child is rendered through.    |
| `shell-outer.tsx`                                | a build with a shell route                                      | The cached component (`'use cache'`) a shell route's root renders through.  |
| `authority.mts`                                  | the application                                                 | The authority's registry: `buildId`, `programs`, `operations`, `database`.  |
| `durable-object.mjs`                             | the application                                                 | The authority's Durable Object, `ReactiveAuthority`, a host registers.      |
| `routes.ts`                                      | the application                                                 | The host's registry: `routes`, and each route middleware's `envelopes`.     |
| `manifest.json`                                  | the application                                                 | Keys, updaters, slots, sites, node props and each module's class.           |
| `<appDir>/api/reactive-state/[...path]/route.ts` | the application                                                 | `routeHandlers(…)` of `./next/route`: a handler for every HTTP method.      |

A component's id is its path under the source directory without `.reactive.tsx`
(`components/todo-editor`), and a module's id its path without its extension (`hooks/use-estimate`,
`actions/todos`). A component's or a module's outputs are written under `<dir>` at its id, two
outputs of one path are refused — as are two that differ in case alone, which a file system that
keeps no case (macOS, Windows) writes as one, whichever system the compile runs on: a `'use server'`
module or a module of hooks `Elements.ts` beside the compile's `elements.ts`, two components whose
ids differ in case alone — the refusal names both: rename the module of the application's that
takes the name; the guard and the envelope of a route middleware, written at the path of their
route (`middleware/app/Admin/[id].guard.mts`, `middleware/app/Admin/[id].envelope.ts`), are held
against every output written before them and not against each other: two routes that differ in
case alone, each with a route middleware, are two directories of the application's own — one
directory where no case is kept — so both guards are written, and both envelopes, and which of
such routes are one to a request is the adapter's to refuse; a `'use server'` module named as a
route's envelope, in its case or but for case (`src/Middleware/app/boards.envelope.ts` beside the
envelope of `app/boards/middleware.ts`), is refused as any two outputs are — and
each opens `// Generated by @arkorlab/reactive-state from …`.
No file of the application's is written over: one where the route goes that does not open so, and
a route of the App Router or the Pages Router served under `/api/reactive-state/`, are refused,
each by its file — and so is one that may be served there through a dynamic segment or a catch-all
of its own where it writes a segment of that path at its place (`api/[namespace]/custom`, which
serves `/api/reactive-state/custom`): Next.js matches the compile's route first there, and the
application's would never answer. A route that writes none of those segments (`/[section]/[id]`)
is let be: Next.js serves it at no path a route of more written segments has.
Case variants of a written static prefix are checked too, because the default delivery rewrite
matches them without case. Native page matching keeps its own case-sensitive behavior.

What a compile writes of the application's code it splices from the source text — comments, quotes,
numerals and lines as written — and rewrites only what it must: JSX the authority renders, a state
the authority evaluates, a slot, a registered update. TypeScript's printer would write the same code
again without its comments, and every number in its own form. A program holds no JSX, so Node runs
it with its types stripped, and a Durable Object's bundle of it holds no React.

`TodoEditor`'s program, formatted as the repository formats code:

```ts
export async function evaluate(
  { projectId, id }: { projectId: string; id: string },
  $: RenderScope,
) {
  const user = await requireUser();
  await assertCanEditTodo(user, projectId, id);

  // The row is this project's alone: a to-do moved out of it is no row of the condition.
  const todo = db.todos.where(and(eq(todos.id, id), eq(todos.projectId, projectId)));
  return $.client({
    props: {},
    states: {
      title: todo.title,
      completed: todo.completed,
      'useEstimate#0.estimate': todo.estimate,
    },
    slots: { s0: $.h(TodoCommands, { projectId: projectId, id: id }) },
  });
}

export type States = StatesOf<typeof evaluate>;
export const writable = Object.freeze(['title', 'completed', 'useEstimate#0.estimate']);
export const updaters = Object.freeze({
  u_b3066f29c422bd9567c5: { keys: ['title'], kind: 'set' },
  u_1d832454dedbf6f79a34: { keys: ['completed'], kind: 'set' },
  u_c2cd30b4ef63a36fdead: {
    keys: ['useEstimate#0.estimate'],
    kind: 'apply',
    apply: (current: number, { step }: { step: number }): number => addEstimate(current, step),
  },
} satisfies Readonly<Record<string, ProgramUpdater>>);
```

`evaluate` is the server part as written, then the client part: the props the Client Component reads
— `TodoEditor`'s none, `TodoRow`'s `{ projectId, id, filter }` — each state the authority evaluates,
by its key, and each slot, rendered. `States` is inferred from what `evaluate` answers — each field
reference's value type — and types each `apply`, and `satisfies` holds the updaters to what the
authority takes, each `kind` a literal: the application's type check — `next build`'s — refuses an
update of one field's type written for another's. A component without client hooks answers what it renders,
its JSX rewritten as `$.h(…)`, and its `writable` and `updaters` are empty.
A prop named `__proto__`, received under another local name, remains an own JSON key when
the authority hands the prop to its Client Component.

The generated view displays the authority's `s0` after the editing controls. The Client Component
keeps the editor's hooks and reads their inputs from the part.

```tsx
const [title, setTitle] = useReactiveState(stateOf<States['title']>(part, 'title'));
const [step, setStep] = useReactiveState(1);
const [estimate, increase] = useEstimate(
  stateOf<States['useEstimate#0.estimate']>(part, 'useEstimate#0.estimate'),
  step,
);
```

The copy of `use-estimate.ts` takes `ref: StateInput<number>` where the source says
`FieldRef<number>`, and writes its update with the id it registered, the values it captures, and the
expression the browser predicts with — the one the authority runs:

```ts
setEstimate.compiled('u_c2cd30b4ef63a36fdead', { step }, (current) => addEstimate(current, step));
```

### Modules and sides

What each module a component or a custom hook imports is, the compile reads off the module's own
file where it is the application's — found through the aliases of the `tsconfig.json` nearest the
importer, as TypeScript resolves them — and the manifest records it by specifier (`modules`). An
alias to a declaration, `"untyped-clock": ["./src/types/untyped-clock.d.ts"]`, gives a package that
has none its types: what loads the module passes over such a target, as Next.js's bundlers do, to the
next, or else to the package, in the manifest, in what a route's judgement reads and in the
authority:

| Class        | What it is                                                    | Read by                                              |
| ------------ | ------------------------------------------------------------- | ---------------------------------------------------- |
| `component`  | a `.reactive.tsx` component                                   | the authority, as an element's type                  |
| `operations` | a `'use server'` module, imported or named `*.operations.ts`  | the authority, given or bound; the browser, its stub |
| `client`     | a `'use client'` module                                       | the authority, as an element's type; the browser     |
| `element`    | `react`, `react-dom`, `next`, and their subpaths              | the authority, as an element's type; the browser     |
| `hooks`      | a module that imports `@arkorlab/reactive-state`              | the browser, as the compile's copy                   |
| `shared`     | the application's, importing `shared` modules and types alone | both sides alike, and updates                        |
| `server`     | the application's, reaching what runs on a server alone       | the authority alone                                  |
| `package`    | a library, or a module of the application's that reaches one  | one side alone                                       |

A module of the application's of no directive is `server` where it imports a Node built-in,
`cloudflare:*`, `server-only` (an empty module in the authority, below), a module of this package's
but `./program`, `./react` and `./store`, or a `server` or `operations` module; else `package` where
it imports a library, React or a `'use client'` module, or holds JSX, `import()` or `require`, or
reads `eval` or `Function`, which make code of text — but to test what a value is, `typeof eval`,
`value instanceof Function` — or
reaches them otherwise: holds or hands on the global object or `process` (`const globals =
globalThis`, `globalThis[key]`), but to read a member of it by a name, test or compare it; reads
what made a value, `fn.constructor`, but to compare it or read its name; or a member of `process`
that loads a module, `process.getBuiltinModule`; and `shared` otherwise. `@/db`, `@/auth` and `@/permissions` are `server` (each reads
`@arkorlab/reactive-state/server`); `@/domain/estimate` and `@/navigation` are `shared`; `@/ui` is
`client`.

A module imports another by each `import` and each `export … from` but `import type` and
`export type`, which are erased. One whose specifiers are all inline types,
`import { type T } from './server.ts'` or `export { type T } from './server.ts'`, is a declaration
`verbatimModuleSyntax` keeps, without its names, as `import {} from './server.ts'` is written, and
that runs the module: of a `server` module it makes the importer `server`, as
`import { type T, value } from './server.ts'` does, and of a `shared` one, what that module reads of
chance, of the time or of where it runs is the importer's too ([What a `shared` module may
do](#what-a-shared-module-may-do)).
`import type { T } from './server.ts'` and `export type { T } from './server.ts'` leave the importer
`shared`.

A key of an ordinary object, `const { self, process } = options`, is read as the object's own.
A key that reaches code through the global object or `process` follows the rules above.

So:

- **The server part**, and a state's input the authority evaluates, read the props, the server
  part's own declarations, and `shared`, `server` and `package` modules; a component, a `client` or
  an `element` export as an element's type alone, and an `operations` export given or bound alone.
  Never a module of custom hooks, nor a state, a setter or a constant of the browser part.
- **JSX the authority renders** — JSX in the server part, all JSX of a component without client hooks, and a
  slot's — reads, in its expressions, the props, what the server part computed, `shared` modules and
  globals. A `server` module or a library is read in the server part, and its value rendered.
- **The browser part** reads the props, the states, their setters and its own constants, and
  `shared`, `client`, `element`, `hooks` and `operations` modules (an operation through its stub),
  and libraries the server part does not read. Never what the server part computed, nor a `server`
  module.
- **An update** reads its parameter, what it captures, `shared` modules and globals.

What the authority runs — the server part, what a state starts from, a slot — reads an export of a
`shared` module and writes none: the authority runs that code in its own copy of the module, one
for every session, so what a render wrote there would stay for the next render of any, and one
session's value could reach another's page. The compile refuses the import where it, or a member of
it, is written: assigned, by `=`, an operator's `=`, `??=`, `||=` or `&&=`, counted by `++` or
`--`, deleted, the target of a `for … of` of no declaration, or a target of a pattern any of these
writes (`[defaults.value] = rows`, `({ value: defaults.value } = row)`); what a method that changes
what it is called on is called on — an array's `push` and `sort`, a `Map`'s and a `Set`'s `set`,
`add`, `delete` and `clear`, a date's setters, `append` — by its name as text too,
`defaults.items['push'](first)`, and borrowed by `call`; what a global's function that changes what
it is given is given first, `Object.assign(defaults, row)`, `Object.defineProperty`,
`Object.freeze`, `Reflect.set`, in a list written in the call and spread there too,
`Object.assign(...[defaults, row])`; a buffer that `crypto.getRandomValues` or `encodeInto` fills;
the event a dispatch is given, and a buffer that the transfer
list of a structured clone or of a `postMessage` detaches, `structuredClone(first, { transfer:
[defaults.buffer] })`; and an element that a method answers of a list or a map it holds, or of a
copy of one, `defaults.items.find(…)!.done = true`, `defaults.by.get(first)!.done = true`,
`[...defaults.items][0]!.done = true` — each through parentheses, a cast, `satisfies` and `!`, and
through a value that picks it, `(defaults.items ?? []).push(first)`, either answer of a condition,
the right of `&&` or of a comma. The refusal says what to write: copy it deeply, `const mine =
structuredClone(defaults)`, and write the copy, or keep the value in a state. A read is taken, and
a copy that is then written — `defaults.items.map(…)`, `defaults.items.slice().sort()`,
`Object.assign({}, defaults)`, `new Map(defaults)`, the import tested in a condition or on the left
of `&&` — and so is a call of a function of the module's, `helper(first)`, and of an export of a
module imported whole, `math.add(1, 2)`, `cookies.set(…)` of `import * as cookies from …`, as a
namespace is no collection whatever its export is named; a member of it keeps the rule,
`math.items.push(first)`. The same write in the browser's code changes the page's own copy, and is
taken.

The closed rule (`closedIsWrittenAt`, `closed-settled.ts`) reads a write where the import's own
reference stands — in the expression that writes it, through the lists, the objects and the spreads
written there — and follows no name that holds it. So it reads no write through another name,
`const d = defaults` then `d.value = first`; none into what a shallow copy still shares, `const
mine = { ...defaults }`, which is taken, then `mine.items.push(first)`; none into what a loop or a
function written there is handed, `defaults.items.forEach((item) => { item.done = true; })`; and
none of a list of arguments or a transfer list that a name holds and a later call is given, `const
given = [defaults, row]` then `Object.assign(...given)`. Nor does it read what a function of the
application's does with what it is handed, `loadInto(defaults)`, which is taken; a method named by
a key the compile cannot read, `defaults.items[method](first)`, taken as the call of a function of
an exported table is, `formatters[kind](value)`; a method called as a template's tag, or bound; a
function of the language's by another name, `const { assign } = Object` then `assign(defaults, row)`; or
`test` and `exec` of an imported pattern, whose flags it does not read, though one of a `g` or `y`
flag moves its `lastIndex`. And it refuses one form that may write nothing shared: a method of a
collection's name called on a named or a default import, `cart.add(first)` of `import { cart } from
…`, as the compile cannot tell a `Set` the module holds from an object with an `add` of its own.

A library (`package`) is imported on one side of a component alone: one the server part reads is
refused in the browser part. Two specifiers are one module where they name one file on a side —
through `tsconfig` aliases, a package's `exports` or `imports` under the conditions of what loads
that side (the Node authority, a Durable Object's bundle, Next.js's bundle for the browser, each in
each mode), a package's `main`, `module` or `browser` entry, and the `browser` field's map of its
files — so that two aliases of one file are not two modules. The check is each component's own: a
hook's copy and a component's server part may each import one library, and what a module imports in
turn is the application's to keep apart, as in any Next.js application. A name used as a type alone
decides no side: each output imports the types it names as types, which `verbatimModuleSyntax`
erases. An output's imports stand a module at a time, each module where the first import of it
that the output runs stands, an erased one not counted: of
`import type { T } from 'a'; import { y } from 'b'; import { x } from 'a';` it imports `b`, then
`a`, as the source evaluates them, so a module that registers something as it loads is loaded
before the one that reads it; a module read as types alone stays where its first line stands.

### What it accepts, and what it refuses

The compiler refuses whatever it cannot carry over whole — an authorization it would have to leave
out, an update it cannot register, a server value that would reach the browser — where it stands,
rather than compile around it.

- **The file.** Imports and one named default function, optionally async, with a name of up to
  128 characters. The component accepts no type parameters and cannot be a generator. A build
  with an authority refuses other declarations. With `authority: false` the file may also have
  [private declarations](#private-declarations-in-a-component-file).
- **The React Compiler's directives.** `'use memo'` and
  `'use no memo'`, in the directive prologue of the file — before its imports — or of the
  component's body, of a build of the authority and of one of none alike: neither side runs them,
  and the compile carries them to the Client Components it writes of the component, which the
  application's bundler runs the React Compiler on (Next.js's `reactCompiler`, vinext's
  `react.compiler`). `'use no memo'` opens each client's module, after its `'use client'`, of which
  the React Compiler compiles nothing. `'use memo'` opens each component function a client's module
  declares — its own, its controls', its regions', its private children's — as the React Compiler
  reads an opt-in of a function's body alone: one at the top of a module of its own is read of no
  function, in annotation mode or any, and one on a function compiles it, whatever it is, so no other
  function is given one. Of both, at either place, `'use no memo'` applies, as it takes precedence
  over any opt-in. A view, a root and the authority's program, which the React Compiler compiles
  none of, carry neither; a copy of a module of custom hooks keeps its own `'use client'`,
  `'use memo'` and `'use no memo'` at its top, in their order. Any other string at the top of the
  file is refused as code beside the component — `'use client'`, and an escaped `'use memo'`,
  which the React Compiler reads as no directive of its own — as is a directive past the imports,
  and one after the first state as any statement there.
- **Imports.** The application's modules and libraries, by name, as a default or as a namespace;
  `useReactiveState` by name from `@arkorlab/reactive-state`. Refused: a relative path (the
  outputs are written elsewhere; import by `@/…`); an import for its effect alone, or
  `import {} from …`; attributes; `import defer` and `import source`; `framework/auth`,
  `framework/db` and any other `framework/…`; a name an output declares itself (`evaluate`,
  `States`, `props`, `update`, `elements` and the rest); and an import the authority's program
  writes under the name the component gave it — one the server part, a state's initializer or a
  slot reads, or a component, a module or an action the program renders or binds by reference —
  where an update reads a global of that name (`parseInt`, `Date`), where the program's own text
  reads it (`Object`, `undefined`), or where `evaluate` takes it as a parameter (`_props`, `_$`):
  the import would be read in place of the global or the parameter, so import it under another
  name. A type, and an import the browser alone reads, are none of these.
- **Props.** One destructured parameter, each prop by its name or renamed, its annotation copied
  into each output that types it — optional props, arrays, imported types — or no parameter at all.
  A node prop — `children`, or one the annotation, a type literal, types as React's `ReactNode`,
  `ReactElement` or `ReactPortal`, or as `JSX.Element`, alone, with `null` or `undefined`, or a list
  of them — holds what the authority renders, and a page renders the root without it. The compile
  also reads [plain local props](#private-declarations-in-a-component-file) in a build without
  an authority. For other named annotations (`CardProps` imported from a module, `Readonly<…>`), every prop but
  `children` is JSON to it there: a reactive component that hands one nodes — an element, a node
  prop of its own, or what of its server part holds either, by name or in a spread — is refused where
  it does, what the compile cannot see hold nodes (an imported function's result) refused by the
  authority as it renders; and the root, typed `RootProps<CardProps>`, takes none of the props
  TypeScript types as nodes from a page. Refused: a default, a rest element, a second parameter.
- **The server part.** Any statements, run as written. Refused: an `enum`, a parameter property and
  a decorator, which Node cannot run with the types stripped; an `accessor` field,
  `class C { accessor x = 1 }`, which Node keeps as written and no engine parses yet; a `namespace` or a `module` that holds
  anything but interfaces, type aliases and namespaces of those, an `import … =` and an `export =`,
  which Node refuses too; `import()`, `import.meta`, and CommonJS's `require`, `module`, `exports`,
  `__dirname` and `__filename`. What a `declare` marks — an enum, a namespace and what it holds,
  a decorator within a declared class — is erased whole by Node, and taken. A declaration of
  `_props`, where the component takes no parameter, or of `_$`, where it has no state and renders no
  JSX, is refused: `evaluate` takes the name as a parameter, and the server part, copied into it,
  would redeclare it — declare it under another name. A type alias or an interface of the name is
  erased, and taken. An import of the name `Readonly` or `Record`, which the program writes as
  global types (`Readonly<Record<string, ProgramUpdater>>`), is refused at the import: it would
  read the import for the global — import it under another name.
- **The states.** Each state has its own `const` declarator. A component may interleave state
  declarations with the constants described in [A component](#a-component). A `let`, a `var` and
  two states of one key are refused. A state the authority evaluates starts from a value, never a
  function. The call, `useReactiveState`'s or
  a custom hook's, is the declarator's whole initializer, and a declaration at the top of the body,
  or of a custom hook's, that runs one otherwise is refused where it stands, as state is declared
  on its own and a hook called so: beside another declarator,
  `const regular = 0, [value, setValue] = useReactiveState(initial)`; in parentheses,
  `const [estimate, increase] = (useEstimate(initial))`; called by `?.`, `useEstimate?.(initial)`;
  read of, `const estimate = useEstimate(initial)[0]`; an argument of another,
  `useEstimate(useFilter(initial))`; or in code the declaration runs as it is evaluated (below).
- **The browser part.** `const` declarations, top-level React `useEffect` calls and
  [render statements after the last hook](#branches-after-the-last-hook). The compiler refuses
  conditional, nested and optional effect calls in the component's own render. Keep authorization
  on the server. The browser part also excludes decorators, `import()` and
  `await` outside nested functions, since the generated Client Component is synchronous.
- **Names.** The component's top-level names — its imports, its own name, its props, what its server
  part declares, its states and its browser constants — are each declared once, and no declaration
  nested in any part may take one: the compiler tells a server value, a setter or a module by its
  name. Names are resolved lexically, each in the scope that declares it, so that a handler's
  `(user) => …` does not make `user` readable in another; a name nothing in the file declares is a
  global. `$` is what the program renders with, which the component neither declares nor reads;
  `part`, `stateOf`, `localOf`, `slotOf` and `__proto__` are no top-level name of a component's; and a
  component does not read its own name.

A declaration runs a call of `useReactiveState` or of a custom hook where evaluating it does: in a
pattern's default, `const [estimate = useEstimate(initial)[0]] = list`; in a computed key; in a
function called where it is written, `(() => useEstimate(initial))()`, through `call` and as a
template's tag too, or handed to a call or a `new`, `items.map(() => useEstimate(initial))`,
`new Promise((resolve) => resolve(useEstimate(initial)))`, its parameters' defaults with its body;
in a getter that is read, `({ get item() { return useEstimate(initial); } }).item`; in a class's
`extends`, its static fields and its static blocks, and, of a class constructed there, in its
constructor and its fields, `new (class { item = useEstimate(initial); })()`. The rule reads the one
statement and no other. Within it, it follows a name to what the statement declares or writes under
it, in the scope that declares it, so a helper called beside its declarator,
`const run = (() => useEstimate(initial)), regular = run()`; a member read or called by a key the
code shows, of an object, an array, a class or an instance — its own, one a spread copies, or one
inherited of a class's base or an object's `__proto__` — through `this` and `super` too; what a
pattern binds; and what a function, a getter, a template's tag, or a call through `call`, `apply`,
`bind` or `Reflect.apply` answers. So `({ run() { return useEstimate(0); }, count: 1 }).count` runs
none, and `.run()` of that object is refused. What it cannot place it reads as run, whole, with what
its functions return: what a call or a `new` is handed, a function, an object, an instance or a
class, so that `consume(new class { run = () => useEstimate(0); }())` is refused though nothing
shows `run` called; what is stored into a member, `box.run = () => useEstimate(0)`; what a
constructor returns in place of its instance; an array a method is called on by name,
`[() => useEstimate(0)].forEach((run) => run())`, where `length` and an element by its index,
`[() => useEstimate(0), () => 0][1]()`, read no other; every member, by a key the code does not
show; and, of a `this` whose call it is not following, the class it is written in with each that
extends it, an object with each that spreads it or names it as its `__proto__`, or, in a function no
object or class declares, any object or class of the statement. A statement whose values take more
than 100,000 steps to resolve is read more coarsely still: every call written in it is one that may
run. What a declaration only makes runs nothing — `next = () => useEstimate(0)`, an object's
methods, the fields of a class nothing constructs — nor does a type,
`ReturnType<typeof useEstimate>`.

### Updates

Choosing a local setter or writer through `?:`, `&&`, `||` or `??` does not defer a
call: calling the selected writer during rendering remains refused. A call inside an
event handler keeps the handler's deferred execution.
A writer function used only as the left condition of `&&` is truthy, so the call selects
the right operand; that condition read does not call the writer. A writer selected on the
right of `&&`, or on the left of `||` or `??`, still receives the render-time call check.

A setter of a persistent state writes through an update the compile registered: the authority never
runs code the browser sends.

- **An `apply`** is the setter called with a function — written where it is called, or a constant
  function of the browser part given by its name — as `useEstimate` calls `setEstimate`, read past
  the parentheses, `as`, `satisfies` and `!` it is given within:
  `setCount(((current: number) => current + 1) as (current: number) => number)` is the update
  written bare, of the same id. Both `setCount(increase as Update)` and a cast on the declaration,
  `const increase = ((current) => current + 1) as Update`, register the function. This also
  holds for a declaration inside a render block. The authority runs its own copy of the function
  on the field's current value and the values the call
  captured; the browser runs the same expression to predict the result. It is synchronous, of one
  parameter at most, and reads that parameter, what it captures, `shared` modules and globals — not
  `this`, `await` or `yield`, not JSX (an element is rendered, not held), and not a handler's own
  local, such as `event`; nor does it hold what Node cannot run with the types stripped, as the server
  part does not, nor, in a hook's `.ts` module, an assertion in angle brackets, `<number>next`, which
  Node does not strip. What it captures is
  the top-level names it reads — props, states' values, constants that are no function, a hook's
  parameters — each typed in the program by what the source says of it (the props' annotation, a
  state's literal or type argument, a constant's annotation or literal) and refused, with a request
  to annotate it, where it says nothing — a member of the props' type literal written with no type
  (`{ label }`) among them. The compiler also checks the type at the original reads.
  A client value such as an optional string can become safe to capture after a guard
  excludes `undefined`. Put the guard before calling the setter. The generated
  client checks that the captured values are JSON at the call. For types inferred
  from reads in the updater, it also uses TypeScript's `satisfies` at each call to
  verify the values before they cross the boundary. A guard inside the updater
  runs too late. A server constant moved for display keeps its original
  restrictions. The values cross as JSON, 4 KiB at most, and are the
  browser's to say, as a `set`'s value is — a prop's among them, as the arguments a Server Action is
  bound to are: the authority checks what the update makes against the field, and a bound the server
  keeps is the field's (its type, length, range) or a server operation's. No function crosses, as
  JSON cannot carry one to the authority: a name the update calls — `onSave()`, `onSave?.()`,
  `new onSave()`, a template it tags, `onSave.call(…)`, `apply` or `bind`, within parentheses, `!`,
  `satisfies` and casts — is refused where the update captures it, whatever type its owner writes it
  as (a type or an interface it imports, a union with `undefined`, `Function`), and so is a prop the
  props' type literal names by a string (`"onSave": () => void`), as one it names bare is: call the
  function from the browser part, or from a `shared` module's.
  A zero-parameter updater's generated current-value parameter uses a fresh name, preserving
  its captured values, shared imports and local bindings.
- **A `set`** is the setter called with any other value (`setTitle(event.target.value)`), or handed
  on as it is to a component's handler (`onChange={setTitle}`). The browser sends the value, and the
  authority checks it against the field.

A setter of a local state — one the browser starts, or one the authority starts from a value of
the page's for a dynamic site (below) — is React's own: it takes a value, or a function of the
current value (`setPanels((current) => appendPanels(current, [candidate]))`), which React applies in
the page; one the authority starts holds what it is set to as the page sends it — `-0` as `0`, an
entry of `undefined` left out, each object's keys in order of their names, as the authority holds
what it is sent and what it starts a state of — so that what the browser computes of it is what
the authority computes of what it is sent; written what it holds, or the object it holds a copy of,
it keeps what it holds, and React renders nothing anew, as of its own states — written another
object, though the page sends it alike, it holds a new value, as React does. The compile registers
nothing of it, and no request carries what it holds; one the
authority starts is called from a handler alone, as a persistent state's setter is — called as the
JSX is built, it would write again on every render — and is handed on as React's own is, wherever a
value goes, and so is a function that writes local states alone, a constant's or a hook's, but to
what React calls itself as the element commits, with nobody doing anything: `ref`, which it calls
again on each commit it is given a new function on, as a constant function's is on every render,
and an event of an element of the browser's that fires by itself (`onLoad`, `onFocus`), and to a
call as the JSX is built — an argument of it, `items.map(setShown)`, a tag's substitution — which
may call it then, but within a handler; a constant
that holds it as it is — `const again = setDraft`, either answer of a
condition, or a nested object/array binding (`const [, write] = [0, setDraft]`), including rest
bindings of the remaining members and defaults selected only for missing or undefined values — is called from a handler alone as it is, and so is a call of either through `.call`,
`.apply` or a tag. A bound setter carries the rule too, whether the bound function is named or
called immediately; constant computed names of `call` and `apply` are followed as their literal
names are, including text formed by constant text or number operands (`'c' + 'all'`,
`'bi' + 'nd'`). Own members computed from those keys still shadow inherited writers.
Calls are not folded to choose a writer member, including calls whose answer can depend on the
compiler runtime's time zone. An unknown computed member can still select `call` or `apply`,
so calling it on a writer or its callable alias remains restricted to a handler. Selecting a
member from a container continues to follow that member, retaining pure siblings and stored
writers named `call` or `apply` alike.
An object or an array that holds one carries the same rule to its members:
`actions.reset()`, `actions['reset']()` and `items.map(actions.reset)` run in a handler alone.
A custom object-literal prototype carries inherited writer members, including nested members and
destructured aliases. Own properties shadow them; object rest copies own properties alone.
Functions and aliases that refer back to one another carry every local write they may reach.
A literal noncallback replacer or a plain literal string/number property list passed to
`JSON.stringify` does not hand its first argument to an unknown callback. Actual or unproven
callbacks, property-list getters and key-coercion hooks retain conservative write tracking.
A state is local where it starts from the props, literals, globals, `shared` modules
and what the server part declares with `const` of these alone — or destructures of them, its
defaults and computed keys of these too — awaiting nothing, and written to nowhere in the server
part (`options.initial = …`, `[options.initial] = …`, `for (options.initial of …)`,
`items.push(…)`, `items['push'](…)`), where it could be given a field: no field reaches it — a
write that starts at what the code computes, `(ready ? options : other).initial = …`, writes to
each name that reads. What the server part hands to a call the compile cannot tell — a function of
the application's, `fill(options)`, `new Form(options)`, a method of its own, one named by what the
compile cannot read or called through `.call` — is taken for written, each name what it is handed
reads too, which it may reach — `fill({ target: options })`, `fill(() => options)` — for the call
may change it; but the props, which the authority freezes, and constants of primitives or of parts of
the props, which nothing changes, what the language's functions — the globals' own, not a binding
of their name, and called by a name the compile reads — a value imported under such a name is its
module's — are given (`JSON.stringify(options)`), and what a method that reads alone is called on
where that is the language's own array or text — a literal, a template, a constant of one, the
props, or what such a method answers of one (`[...items].map(…)`); what such a method is given but
a function or a literal, and what it is called on otherwise, is taken for written, as one of the
application's of that name may change it (`helper.map(options)`, `options.map(value)`); a tagged
template is a call of its tag, given what it substitutes (``fill`${options}` ``). A write through a name that holds what another holds — `const alias
= options`, `[options]`, declared anywhere in the server part, a block's or a function's too, or
assigned it, `alias = options`, `alias ??= options`, a default of it, `const { alias = options } = given`, or put into it, `list.push(options)`, `Object.assign(holder, { options })`,
`cache.set(key, options)` — writes that one too; and so does a write through a parameter of a
function a call is given, written there or named, which the call may hand what it is called on and
given besides: `[options].forEach((item) => Object.assign(item, …))` writes `options`, as does a
write through what a `for … of` loop binds of what it iterates, `for (const item of [options])`; and one a
call calls that the compile does not see — under another name, `[options].forEach(alias)`, a
member of a value, `handlers.fill`, `Array.from([options], alias)`, a name declared more than
once — is taken to write what the call hands it. `Array.from` and `Array.fromAsync` hand it, with
what they are given first, their third argument, the receiver they call it with as its `this`, as
an array's method hands its second: `Array.from([1], fill, options)` and
`await Array.fromAsync([1], fill, options)` of an imported `fill` write `options`, as
`[1].map(fill, options)` does. Where the compile sees the mapping — written there,
`Array.from([1], (element) => element, options)`, or a function the server part declares — the
receiver is not taken for written of being handed to it, what the mapping writes through its
parameters being read as above; and the third argument of `JSON.stringify` is its spacing, which
no function is handed.
What a function changes of a value it reaches otherwise — one it reads of another — is not
followed. An export of a `shared` module is written as a constant is: what the server part writes
of one itself is refused ([Modules and sides](#modules-and-sides)), and one it hands to a function
of the application's, `await loadInto(defaults, id)`, or a member of it, `fill(defaults.items)`, is
taken for written, so a state that starts of `defaults.value ?? first`, of a prop `first`, is not
local; a call of a function of the module's, `helper(first)`, and `JSON.stringify(defaults)` write
nothing of it.

A setter is called from the handler of an event a person's action dispatches — `onClick`,
`onChange`, `onSubmit`, `onKeyDown` and their kind, or a handler of a component's of a name of its
own, `onCheckedChange` — or from a constant function, or a hook's function, called from one or given
to one. A handler a condition selects is one, read through parentheses, casts, either answer of a
condition and `&&`, `||` and `??`: `onClick={ready ? () => setCount(1) : undefined}`,
`onClick={ready && (() => setCount(1))}` and `onClick={ready ? increase : undefined}` are taken, and
a call written where the handler goes, `onClick={ready ? setCount(1) : undefined}`, is one made as
the JSX is built. Called as the JSX is built, from an effect, from a ref callback, or from an event that fires by
itself —
`onLoad`, `onError`, `onFocus`, `onScroll` — it would write again on every render a write brings,
and is refused. Handed on as it is, it goes to a component's handler alone: an element of the
browser's own would call it with an event, which no field holds.
JSX component identifiers beginning with `_`, `$` or non-ASCII letters follow the same
handler rules as other imported components; lowercase and dashed tags keep DOM event rules.
Known event names are matched before removing a capture-phase suffix: `onGotPointerCapture`
and `onLostPointerCapture`, including their `Capture` phase variants, keep the same
non-user-event restrictions when passed to a component.

### Keys and ids

A state's key is its value's name in the component (`title`). A state a custom hook declares is
keyed by the hook's name, the call's place among the component's calls of a hook of that name, and
its name in the hook: `useEstimate#0.estimate`. Two hooks of one name, of two modules, are two calls
of it: `useChoice#0.choice`, `useChoice#1.choice`.

An updater's id is `u_` and the first 20 hex digits of a SHA-256 of its owner, the state's key in
that owner, and the update in a form of the compiler's own — each node by its kind, the current
value as `$`, a capture by its name, an import by its module and export, a literal by its value, a
list of declarations by the word it declares with, `let`, `const`, `var` or `using` — so
that neither a formatter nor writing the update inline or as a named constant moves it, and two
updates that differ by that word alone, which may answer otherwise —
`(n) => { let result = n; { let result = 0; } return result; }` and the same of `var` — are two
updaters. A `set`'s id
is the same hash, of `set`. The owner is the component's id, or, for a hook's update, the hook's
module id and name (`hooks/use-estimate#useEstimate`): one id serves every component and every call
of the hook, and each caller's program lists it with the keys it serves. `writable` lists the keys
whose setter the component, or a hook it calls, uses: a binding is issued for those alone — none for
`[value]`, none for a setter never read.

The build's id is `b_` and the first 20 hex digits of a SHA-256 of the protocol's version, every
file of the application the compile read — what a server operation and a Client Component import,
what a module loads as it runs with a literal specifier, bare or within parentheses and assertions
(`import('./x')`), and the
database's declaration, wherever any of them is imported, among them — and every file it writes
(written once with an empty id), each by its path relative to the source or output directory, its
parts joined by `/` on every system: the same application compiled on another machine is the same
build, and a compiler that writes something else from it makes another. It names the code the browser and the authority run, so an open page of
another build is asked to reload. The packages an application imports are not in it: what they hold
is the deployment's.

### JSX the authority renders

JSX the authority renders — in a server part, and in a slot — is written as
`$.h(type, props, ...children)`, React's classic transform, and builds data rather than React's
elements. `key` is among the props; a string attribute is decoded as JSX decodes one (character
references, line breaks folded); a boolean attribute is `true`; a spread attribute is spread. JSX
text becomes a child as Babel and SWC make it one: character references decoded first, then each
line's white space trimmed where it meets another line, the lines of white space alone dropped, and
the rest joined by a space. A fragment is `$.fragment`. A lowercase or dashed tag is a string, and a
namespaced one (`svg:rect`) its string; any other is the reference its import made —
`componentRef('components/todo-row')`, `moduleRef('next/link', 'default')` — and a `'use server'`
export given to a form is `actionRef('actions/todos', 'deleteTodo')`.

Refused: spread children (`{...items}`), a `children` attribute, a property-access tag (`<ui.Link>`:
the authority renders a component by its export's name), an empty attribute expression, and a
function wherever the compiler sees one — a handler, a render prop — since what the authority
renders is data.
An attribute `__proto__` given a value, in braces or as an element
(`<Child __proto__={{ shown: true }} />`), is refused, as a `children` attribute is: React's
transforms write the attribute into an object literal, where it sets what the props inherit, and
what the authority renders reads the props' own fields alone; `__proto__="value"` and a bare
`__proto__` set none, and are written as before. So is a spread of an object literal written with a
`__proto__:` key, bare or quoted (`<div {...{ __proto__: base }} />`): Next.js's SWC writes the
object's fields into the props, where the key sets their prototype, and the authority's spread
copies none. A computed `['__proto__']` or a shorthand `__proto__` is an own field, which both copy,
and a spread in parentheses is written as a spread.
As it renders, the authority holds the tree to the same rules: a reactive component
is rendered with JSON props and the nodes it was given — its children, as React's `props.children`
holds them, one node or a frozen list, and what any other prop hands it of an element
(`<Card header={<Heading />} />`) — a key is text or a number, a prop that is a function is a fault, and
JSON shaped as something rendered (`{ kind: 'element' }`, `{ kind: 'action' }`) is refused: a
reference a compile made carries a registered symbol (`REFERENCE`), which no JSON does. It is
refused of a prop of an element and of a module's export, as the prop, in a list or within an
object of it, by its `kind` alone — `action`, `client`, `client-part`, `deferred`, `element`,
`fragment`, `instance`, `module` or `shared` — as the host tells a prop's rendered node, and an
action, from its JSON by `kind` alone: an `action`, and the nodes it renders, `client`, `deferred`,
`element`, `fragment`, `module` and `shared`. JSON of any other `kind`, and of a `kind` that is no
text, reaches the element as it is. A
component's children are evaluated where it renders them, never before: a component that refuses
the session evaluates none of what it was handed.
A reactive component's props hold no reference either — not a field's, which it takes from `db`
itself, by a condition: its props are keyed as JSON, which would key a reference and JSON shaped
as one alike. The JSON an element's prop holds, and the arguments an action is bound to, reach the
host as JSON carries them — an `undefined` property left out, a hole `null`, `-0` `0` — from either
authority. Validated request JSON is copied through its own data keys, without dispatching inherited
`toJSON` hooks or array iterators. Holes and undefined array values become null, undefined
object entries are omitted, negative zero becomes zero and `__proto__` remains an own key.
The checked shape, byte limits and normal object/array prototypes are preserved.

A root's accepted props are copied into this JSON form before the authority retains
them, so later changes to the caller's object do not change the root. Evaluated component props
remain frozen.
Children come as React's `createElement` takes them: those written in the element, or else what its
props hold — as a spread of an object gives them, an `undefined` too. A reactive component's, and
the nodes its other props hand it, are part of what the memo keeps its rendering under, beside its
props: children not given are none, and a child given as `undefined` is `undefined`, as React hands
them — neither is a `null` child, which a component may tell apart.

### Slots

A reactive component the browser part's JSX renders — `<TodoCommands … />` in `TodoEditor` — is
rendered by the authority, into a slot of the client part, where nothing around it reads the
browser's values: the program renders the largest expression around it that reads none of them
(`s0: $.h(TodoCommands, …)`). In `TodoEditor` the generated Server Component places that slot
after the client. An empty slot renders nothing. A missing slot key reports a build mismatch.
In `ProjectWorkspace`, the slot belongs inside the interactive `Disclosure`. Its `{children}`
becomes `s0: children` in the program and `{slotOf(part, 's0')}` in the Client Component.
A node prop is read in the browser's JSX, where it stands, alone — under no condition,
in no function and no other expression — since the browser holds nothing of it but what a slot
shows. The authority renders a slot whatever the browser holds.

A reactive component whose props or conditions read the browser part's local states is a dynamic
site (below): once where it stands, or for each item of a keyed `.map()` — a list site. One in any
other function of the browser's — a handler, a list within a list — is refused.

### Dynamic sites

A reactive component the browser part renders with values of its local states is a dynamic site,
which the authority renders for the values the page holds, at one revision with the rest of the
page. `ProjectWorkspace`'s browser part renders two — the list of what a custom hook computes of the
filter it holds, and a detail for each panel the page holds open:

```tsx
export default async function ProjectWorkspace(/* … */) {
  // …
  const { filter, setFilter, effectiveFilter } = useTodoFilter(initialFilter);
  const { panels, openPanel, openMany, closePanel, closeAll, movePanel, replaceTodo } =
    useTodoPanels(initialPanels);
  const renderedFilter = effectiveFilter;
  return (
    <>
      {/* … */}
      <TodoResults projectId={projectId} filter={renderedFilter} />
      {panels.map((panel) => (
        <PanelCard key={panel.panelId} panelId={panel.panelId} todoId={panel.todoId}>
          <TodoDetails
            key={`${projectId}:${panel.todoId}`}
            projectId={projectId}
            id={panel.todoId}
          />
        </PanelCard>
      ))}
    </>
  );
}
```

The program names each site's inputs — the local states its element is rendered of, and those its
guard reads — the guard of the conditions it stands under, each as it holds where the element shows
(the test of a `?:` true or false by the branch, the left of `&&` truthy, of `||` falsy, of `??`
nullish), and its render, of the inputs alone; for a list site, its items (`each`), each its key,
the item, and its element:

```ts
sites: {
  d0: {
    inputs: ['useTodoFilter#0.filter'],
    render: ({ 'useTodoFilter#0.filter': filter }) =>
      $.h(TodoResults, { projectId: projectId, filter: normalizeFilter(filter) }),
  },
  d1: {
    inputs: ['useTodoPanels#0.panels'],
    each: ({ 'useTodoPanels#0.panels': panels }) =>
      panels.map((panel) => ({
        item: panel,
        key: panel.panelId,
        render: () =>
          $.h(TodoDetails, { key: `${projectId}:${panel.todoId}`, projectId: projectId, id: panel.todoId }),
      })),
  },
},
```

and the Client Component renders `sites.of('d0', { 'useTodoFilter#0.filter': filter })` in the
element's place (`const sites = useSites(part)`), and keeps its `.map()`, each detail
`sites.item('d1', { 'useTodoPanels#0.panels': panels }, { item: panel, key: panel.panelId })`. A
site under a condition the browser decides — `{showDetails && selectedId !== '' ? <TodoDetails … />
: …}` — is `sites.of('d1', { selectedId }, { showDetails })`: the states the site is rendered of,
and those its conditions alone read, which the page sends with them, though the site shows the same
for any of them.

A constant after the states that only sites read, the authority computes again, and the Client
Component leaves it out where its initialization runs nothing: a literal, a function, a name the
code shows initialised where the statement runs, an array or an object of them. A name is shown so
where it is a prop — a parameter of the function, or a name its pattern binds — where a statement
of the body before it declares it — a state, an item a hook returns, a constant — and where the
module imports it as a value, which is initialised once the modules are evaluated, as they are
before a component renders: `ProjectWorkspace`'s leaves out
`const renderedFilter = effectiveFilter;`, and holds neither name. So are `undefined`, `NaN` and
`Infinity` where the file declares no name of theirs: non-writable, non-configurable properties of
the global object, which reading runs nothing of and cannot find absent
(`{ credential: label, optional: undefined }` is left out, as is its prop), and so are the operators
that run nothing of their operand's: `-` or `+` of a numeric literal or of `Infinity` or `NaN`
(`-1`), and `!` or `typeof` of such a value or of a name shown so (`!label`, `typeof label`).
Left out, a constant brings nothing into the browser part: a prop only the site reads is not sent
(`props: {}` of `const shown = label`), and a `shared` module only the site reads is not imported.
A name the code
does not show initialised is kept, since reading it may run or throw — any other global, whose
getter may run or which may be absent (`Math`, `JSON`, `globalThis`), a name nothing declares, and
a `let`, a `const` or a class read before its declaration:
`const shown = later; const later = selected;` stays in the Client Component, which throws as the
source does. Kept too are a name the body declares after the statement, a member, a shorthand
property (`{ label }`), a spread and a call, `-label` and `+label`, which convert the prop and so
may call its `valueOf`, and a `using` and an `await using` declaration.

What a site reads of the browser's values is followed back to the local states it is computed of,
and those alone are its inputs: a state of the component's, by its name; a state a custom hook
declares, by its key (`useTodoFilter#0.filter`); through a constant computed after the state
(`const renderedFilter = effectiveFilter`, `const query = { filter }`), or an item a hook returns,
computed in the hook of its states, its constants and what its caller gives its parameters. The
authority computes each value again in place, of the states the page sends — handed to it as it
holds a state it starts, each object's keys in order of their names, frozen — a constant as its
initializer, a hook's item as the hook computes it, each `shared` module's function imported into
the program, and a value read more than once computed once, by a name of its own, so it is one value
as the browser's constant is — so the effective filter is the application's own `normalizeFilter`'s on either side,
and the page sends the filter it holds, never what it computed of it — a hook's state the component
binds no name of, the Client Component binds by a name of its own, `item` of an item's key no
binding is named by (`{ 'my-filter': item }`, `{ default: item }`). What a site's value is
computed by is held to a grammar of values: names, literals, templates, objects and arrays, property
reads, calls of `shared` modules and of a value's methods — given functions of an expression, none
async, `panels.map((item) => item.todoId)` — and the operators; nothing awaited, assigned or constructed,
nothing called optionally (`item.at?.(0)`: what a site's code calls is a function as it is — a
value's method, a global's or a `shared` module's — so read what it is called on optionally,
`item?.at(0)`), no function a hook's module declares for itself (move it into a `shared` module), no state a hook
starts itself rather than of its parameter, and no state that binds a field. Both sides compute it
alike: no method that changes its array — `sort`, `reverse`, `push`, `splice`… of a state, which the
authority holds as the page sent it; call them on a copy, `[...panels].sort()`, or call `toSorted`,
`toReversed` — no sort by a comparator, `toSorted((a, b) => …)`, as the language leaves the order
to each engine's sort where a comparator answers inconsistently (`() => 1`, or `-1` of two equal
items), which the compile cannot tell: sort in the order the language defines, `toSorted()`, or in
a `shared` module's function, which answers alike as the application keeps it — the compile
refuses one whose module, or a shared module it imports, answers otherwise each time, or on each
side, it runs ([What a `shared` module may do](#what-a-shared-module-may-do)) — and none that
answers of the locale or of chance (`toLocaleString`, `localeCompare`,
`Math.random()`), of the Unicode data its engine ships (`normalize`, `toUpperCase`, `toLowerCase`,
whose case mappings and normalizations each version of the standard extends to the characters it
adds, and `trim`, `trimStart`, `trimEnd`, of the spaces it names, which a version has changed —
U+180E, of 6.3), or as each engine approximates it, its last digits the browser's own
(`Math.sin`, `Math.exp`, `Math.log`, `Math.pow` and their kin, and `**`; `Math.sqrt`, `Math.round`
and the operators answer exactly) or in a radix the language leaves the engine to read or write a
number in (`parseInt` of a radix but 2, 4, 8, 10, 16 or 32 written as a number — and never handed
on, as `items.map(parseInt)` gives it each index — and `.toString(radix)` of any radix but 10; decimal
text past its 20th significant digit, which the language lets an engine round there — of
`parseInt(text, 10)` as of `Number(text)`, `+text`, `parseFloat` — the engines a page runs in read
correctly rounded alike: V8, SpiderMonkey and JavaScriptCore), whether the method is named as `.sort` or in brackets, `['sort']` — one called by a
name the compile cannot read, `items[name]()`, is refused — but a function of a module's
namespace, `helpers.search(text)`, which no value's method is, whatever its name — and so is one
handed on to be called where the compile does not see it: `Math.random` or `Object.assign` as a value, `Math.max`, `Math.min`, `String.fromCharCode` and `String.fromCodePoint`, which read as many values as they are given — an array's method gives each one the whole array, made a number of its text each time (`items.map(Math.max)`): call it of the element, `(n) => Math.max(n, 0)` — `items.sort.call(…)`, or a method of an array's
that calls the function it is given on what it is given next — `items.map(fn, target)` — but of an
arrow function, which has no `this` of its own, as a method handed on, `[].push`, would change
`target`; the globals it reads are those of what they are given alone — `Math`, `JSON`,
`Number`, `String`, `Object`, `Array` and the like — never `Date`, `window`, `crypto` or `navigator` —
`Math`, `Object` and `Array` read as what a member is read of alone (`Math.max(…)`), never as a value
of their own, under another name or handed on, where the rules their members are held to would not
see them — a prop or a constant of such a name is that binding, read as any — `String` as a value of
its own only where a call is given it, `items.map(String)`, never in an object or an array, or of an
operator, `(flag ? String : x).raw(…)`, where its `.raw` would escape the rule it is held to — and a
member of
`Math`, `Object`, `Array`, `Number` or `String` handed on is named as it is written
(`Object['is' + 'Frozen']` is refused); it reads nothing of what made a value (`.constructor`, `__proto__`), which reaches
`Function`, nor by a key it computes, `item[key]`, which the program writes `item[$.member(key)]`, so
that a key a view sends, `constructor`, is refused where it is read rather than reach `Array` of
`[]`; and it reads or changes nothing of what an object holds beyond its value (`Object.isFrozen`,
`isSealed`, `isExtensible`, `getOwnPropertyDescriptor`; `Object.freeze`, `seal`, `preventExtensions`
but of a new object), which the authority's copy of a state, frozen, and the browser's differ in;
nor does it hold anything out of its objects' own enumerated entries, which no step would count —
`Object.defineProperty`, `defineProperties`, `create`, `setPrototypeOf`, a `__proto__:` key —
nor does it copy by `Object.assign`, which sets each entry on what it is given first, an own
`__proto__` of an input's among them, a key JSON holds, making that object one of another prototype
(a spread writes each as its own: `{ ...a, ...b }`) — nor an object of a `length`, which stands for an array as long to the language's methods that read
one (`[].concat(…)`, `[...…]`), nor what reads the symbols an object holds, by which one would
(`Object.getOwnPropertySymbols`). It makes nothing larger than the inputs a page's view sends, which the authority
computes it of whatever they hold: no array as long as a number says — `Array(count)`, `Array.from(…)`
— no integer of `BigInt`, which `BigInt(count)` makes as large as a number says, and which no JSON holds, `1n` neither — no text as long as one says unless the code writes the number, of text no longer than the steps a
call of a site's function may spend, which one call makes whole before it is counted —
`.padStart(2, '0')`, `.repeat` of text the code writes alone, `'★'.repeat(5)`, never
`String.raw(…)` of segments a value counts —
`.repeat(count)`, nor `text.repeat(2)` of what a view sends; slice text as long as it may be,
`'★★★★★'.slice(0, rating)`, or join it, `text + text` — no regular expression
(`.match`, `.matchAll`, `.search`; a regular expression's own `.test`, `.exec`, of one the server
part or a module made; `.replace`, `.replaceAll`, `.split` given but text the code writes), whose
pattern, the code's own too, may take without end to try on text a view sends — test for text with
`.includes(…)`, `.startsWith(…)`, `.endsWith(…)` — nothing
repeated for each entry of an array or of text unless the code
writes it — `.join(', ')`, never `.join(separator)`; `.fill(0)`, `.fill(-1)`; `.replaceAll('-', ' ')`, never `` $` `` or `$'` in what it puts in each match's place, which inserts what stands before or after it; a separator or a replacement of 16 characters at most, which one call writes again for each entry or match — and no
function called through `.call`, `.apply` or `.bind`, which calls an array's method on whatever it is
given, as long as it says it is. Each value the code makes there counts as it is made, with its
size — each element and entry, however deep, by any key of its own, a symbol's too, each character
of its text and of its entries' keys — what it holds twice, each time it is reached, but what holds
itself, a cycle, once on the way, read on a stack of its own however deep it nests — and the
elements an object the language reads as an array says it holds, one made spreadable to `concat` or that iterates as an array does, which they would
read whole (`{ ...shape, [spread]: true }` of a `length` a view sends) — as the program writes it
through `$.counted(…)`: what each call answers, the language's (`text.split('').join('--')`) as a
`shared` module's; what each `+` makes — the last of a run, `a + b + c` — and each template, array
and object (`const b = a + a` of `const a = text + text`); what each function a method is given
answers (`panels.map((item) => $.counted(item.todoId))`); what each `*` and `<<` is computed of,
before it computes (`$.counted(count) * 2`); and each item a list maps to, its key's text and the
item with it — against the 262,144 steps a call of a site's function may spend
(`VIEW_LIMITS.steps`). None of it holds a method of the language's, or what made a value
(`String`), apart from what it is of — an array's, text's, a number's, an object's:
`{ ...shape, join: [].join }`, whose `.join()` would join
it as an array as long as the `length` a view sends says, beyond the rules `.join` is held to by
its name — which is refused as it is made. Arrays are measured by their indexed positions and every other
own entry, including symbols and non-enumerable data, without trusting a custom iterator to
report their contents. Measurement reads stored data descriptors without invoking indexed or
other own accessors; array positions still count, and indexed getters run only when the expression reads them.
The spread and iterator markers, including inherited markers, are inspected as data descriptors too. Measuring an unrelated member neither reads marker or length getters nor converts an object-valued length through application code. Known stored primitive lengths retain their budget, including data inherited through function prototypes; the first descriptor still shadows later prototype members.
Native Map and Set contents spend the same budget before later site work can expand them. Their
cardinality is charged before queueing Map keys and values or Set values for recursive measurement.
Captured native operations bypass custom size, forEach and iterator overrides; ordinary own data,
repeated references, path-local cycles and existing value restrictions retain their checks.
A site's `concat` is checked before the native call runs, as ECMA-262 has `concat` read what it
is given (§23.1.3.2): the receiver's kind — a `constructor` that is an accessor, a class's, or
`Array` with a replaced species is refused, as the result would be made by the application's code
— and, of the receiver and each argument, the spread marker, the `length` and each position below
it, own and, at a hole, inherited. An accessor or a Proxy anywhere `concat` would read is refused,
and so is a `length` that is an object or a function, which `ToNumber` would run code for — a
spread typed array among them, as its `length` is an accessor. Each `length` it would spread is
charged to the steps before any position is read, so an array `concat` spreads counts once more
than it did. The check reads through intrinsics captured as the module loads, never a function the
application replaces. A spread value of a stored `length` and stored positions within the budget,
and a value `concat` does not spread, are taken as before.
A Proxy intermediate, nested Proxy data value or Proxy reached while inspecting inherited data is
refused before measurement invokes its traps. The boundary checks Proxy identity directly in Node
and Workers; it never skips size accounting to accept an opaque value. Values outside a running
dynamic site are unchanged. A `shared` module that makes a Proxy at all is refused before that,
whatever it answers of it ([What a `shared` module may do](#what-a-shared-module-may-do)).
The compile looks for no Proxy in what a site reads of its component: one a site hands a reactive
component is refused as it renders, and a member a site reads of one is what its trap answers.
Each emitted method call also captures its actual function once before
evaluating arguments and checks a known native function against its canonical name and receiver
before calling it (`$.method(receiver, key)(...)`). A getter, inherited member or Proxy cannot
hide a native function under another name or on an incompatible receiver; ordinary application
functions retain their receiver and argument order. A computed object key is converted once;
the checked property key is also the one used to read the member, so another conversion cannot
switch it to `constructor`. Primitive keys retain their values. None holds an integer of `bigint`, which a `shared` module's
function may answer though the grammar refuses the site's own (`1n`, `BigInt(…)`), and which an
operator makes as large as another says at once, `one << count`: no JSON holds one, and it is
refused where the code holds it, before `*` or `<<` grows it. An optional chain a call is made within after its `?.` — `a?.b().c` — is
written to stop where the language stops it, what it reads before the `?.` computed once:
`((value) => value == null ? undefined : $.counted($.method(value, "b")()).c)(a)`. A call of a site's function
that spends more — `items.flatMap(() => items).flatMap(() => items)` of a view's 400 ids — is
refused where the site stands, before what it would make next is made. While a call of a site's function runs, it makes no code
of text, as Workers refuse making code of text anyway: reading what made a function — `Function`,
which a name the code computes could reach, `fn['con' + 'structor']` — throws, and so does calling
the globals `eval` and `Function`, however the code reaches them, `globalThis['ev' + 'al']`, and a
direct `eval(text)` of a `shared` module's function too. Each is sealed once, for good, by an
accessor that answers it as it was outside a call, so that nothing a call does — a prototype it
freezes — keeps it sealed past the call; where the application froze what holds one before, so
that it cannot be sealed, no site's function runs. A module that reads `eval` or `Function`, or
reaches them otherwise, is no `shared` one, which a site's code could call; what a module took of them as it loaded, it holds as
it took it, as the application's code. A name is a global where no declaration in scope gives it:
none around the read, and none of the module's own — what its top level declares or imports, and the
`var`s of its blocks. A declaration elsewhere in the module that gives a global's name — a parameter
`Function` of another function, a type's `(Function: unknown) => void` — hides nothing of the global
from a read beside it, so `Function(source)()` of a `shared` module, or its `Math.random()`, stays
refused. A namespace's code is read in the namespace's scope: what it declares, what the bodies it
merges with export, and, of a dotted name, what the outer namespace's bodies export; a namespace of
types alone — interfaces, aliases, an alias it does not export, an empty body — declares no value, so
the name it shares with a value around it is that value's. The path of a
global is read past parentheses, casts, `as`, `satisfies` and angle brackets, and past the first
operands of a comma, `(0, Reflect.get)`, `(<any>globalThis).eval`. A function of the language that
reads a member by the key it is given — `Reflect.get`, `Object.getOwnPropertyDescriptor`,
`Reflect.getOwnPropertyDescriptor` — is read by its name: a call that writes the text
`'constructor'` among its arguments, and holds one of the three in its callee or in an argument,
reaches `Function` as `Reflect.get(fn, 'constructor')` does, wherever in the arguments the text
stands. The reader may be called, borrowed through `call`, `apply` or `bind`, bound, handed to
`Reflect.apply`, put in a list, past commas and casts, and it need not read the text itself:
`Reflect.get.call(fn, 'constructor')`, `Reflect.get.bind(fn, 'constructor')`, a key given after
another, and `[Reflect.get].map((read) => read(fn, 'constructor'))` are refused. A key the code does
not write, another text, a text that is only a type (`Reflect.get(fn, 'name' as 'name' |
'constructor')`) and a reader the call does not hold are no read, and a reader kept under a name of
the code's own is not followed; `call`, `apply` and `bind` are read by their names, of whatever
they are read of. A decorator is read where the class is defined, outside the parameters of the method it decorates
(and outside a parameter's own): in `class C { @(Function('return 1')()) method(Function: unknown)
{} }` the decorator's `Function` is the global's, so that the call is refused as it is outside a
class. A generator the code writes answers an iterator when it is called, whatever it is named:
`source.map()` of `const source = { *map() { yield 1; } }` calls a generator and is not the helper
`map` of an iterator, which `values().map(…)` is.

A method extracted into a constant keeps its unbound function value when called, even if the
site reads it only once or through another constant. The authority retains a temporary rather
than rewriting that call as a member access and supplying a receiver the source did not supply.

A hook's parameter it is computed of takes no default, which the browser's call would apply where it
gives `undefined`, a call gives each state's parameter a value, and a constant computed of itself is
refused. A list's array and its key, and the conditions a site stands under, which the browser
computes too, are held to the same. A constant's annotation types its value where it is written in place — `([] as string[])` of `const none: string[] = []` — and a hook's parameter's annotation what a call gives it, as the hook's code reads it — `('all' as 'all' | 'done')` of `mode: 'all' | 'done'` given `'all'` — where the program can name the type. A hook's types are imported as its module imports them; one its
module declares itself, a generic hook's type parameter and `typeof` of a value of the browser's,
which the program has no name for, are refused, and a generic hook's local state is typed as its
caller gives it. Code written in place reads what it read where it stood: a
parameter of a function in it takes no name of the component's, nor that of a global the code reads,
and the names the program chooses — an input's, an import's — take none the code declares or reads. Initial component imports keep their original bindings, while derived code reuses an import only under a name available in that code. A callback parameter cannot capture an identically exported helper imported by the component under the same name.

Unknown casts keep their existing runtime key check, including through a nullish fallback; generic declaration context is preserved at the hook boundary.

List-key member reads preserve an intermediate non-null assertion without removing the final member's own optionality or non-key kind. A union-typed item's key checks every matching member alternative, preserving each declaration's type and optionality through chained reads. A possible nullish or non-key branch is refused unless a valid fallback covers it; required string/number branches retain their imported declaration contexts. Arrays and element types returned by a generic hook retain the hook's declaration context, including through element-preserving local constants.

Calls of shared list-key helpers use return annotations at the helper's definition, including
imported aliases. A declared result that cannot be a text or number key is refused; null or
undefined results may be covered by a fallback, and unknown or generic results retain runtime checking.
Logical keys follow the values each operand can actually contribute: && contributes falsy left values
or its right operand, and || discards falsy results. Nullish fallback still preserves false; reachable
non-key values remain refused.

Constants after state declarations keep their eager initialization before a site's guard.
A call, property read or coercion that throws there still throws before a closed site is skipped.
Only simple aliases, literals and data constructions proven to run no application code may be
omitted when sites alone consume their values. Their dependencies stay available in the browser;
retaining the declaration does not add its computed value to the inputs a page sends.

The grammar's Unicode and numeric approximation checks apply to expressions written in place.
Inside a `shared` function, the application keeps the Unicode data and numeric approximations
alike for the inputs it accepts, as it keeps a comparator's ordering alike. Those helpers may
use `toUpperCase`, `normalize` or `Math.sin`; the compile reads what they answer. Chance, local
time, the locale and what the module keeps between calls still refuse it ([What a `shared` module may
do](#what-a-shared-module-may-do)).

A list site is a reactive component in the callback of a keyed `.map()` of an array the browser
computes of its local states, the `.map()` standing as it is in the JSX — no `.slice(…)` or
`.filter(…)` after it, which the authority, rendering an item for each of the array, would not
follow: choose the items before the `.map()`. The callback, no async one, takes the item alone, by
name, and returns as its expression the element it keys — the site's element, or one the site stands in, under no condition
of the callback's own. The authority maps the array again, of the states it is computed of, and
renders each item's element; the page holds each item's rendering by its key and the item, so items
moved show what they showed while the root is rendered again for the order, an item of another value
or a new one waits for the root rendered again, and items opened at once are asked for in one
request. The element is rendered of the item, the props, what the server part computed, `shared`
modules and the globals of what they are given alone — nothing else of the browser's, which would
change what an item shows without changing the item — and the key, which the browser computes too,
of the item, the props, `shared` modules and the same globals; both are held to the grammar above. Keys are text or finite numbers, kept as text, none twice — a key the code shows is
neither (`Infinity`, `1 / 0`, `null`, `true`, an object), in either answer of a condition, is refused as it
compiles, as the list would never show, and so is one the types of what it reads say may be left
out, `null`, or neither — `panel.panelId` of `{ panelId?: string }`, `panel` of an object — as the
callback types its item, or the array it maps is typed: a state's, a hook's, a prop's, a constant's,
as it is or through what keeps its elements (`filter`, `slice`, `toSorted`, `[...panels]`); a
fallback answers in its place, `panel.panelId ?? panel.todoId`. A property of an intersection is
required when any matching constituent requires it, regardless of constituent order; members that
are optional in every matching constituent retain their optionality. This preserves the first
written member type and its declaration context; explicit nullish unions retain their checks.
A list result is checked by its original bounded length and indexed entries; validation never
calls application-owned array filter/map methods or creates their species. Checked items form
an ordinary array, and holes or undefined entries remain empty. Returned list indices are inspected through own data descriptors only: missing indices remain holes, inherited indexed properties are not read, and own accessors refuse the list without executing application code after the step scope ends. A generated list entry must have own data fields for key, item and render. Accessor-backed or missing fields and nonfunction render values refuse the list without invoking an entry getter after the step scope; an invalid authority-initial list remains absent while unrelated content renders.

Client list item validation includes reading its key and requiring text or a finite number. A runtime-invalid key or a throwing key getter fails within that item's error path, preserving the containing component and valid sibling items.

An item is JSON — one a page computes that is not
(`ids.map(Number)`, of an id of letters), which the compile cannot always tell, fails where it
stands in the browser; a list
renders 16 items at most (`VIEW_LIMITS.items`), its array as long as that at most, holes counted, and an empty one shows nothing — a hole of a sparse array is none of its items, as React renders one; one the authority
starts beyond these — more items, a key twice — shows nothing at first, and the page's view of it is
refused where the list stands, rather than the page's render failing whole. A new child part
rendered beneath a requested site belongs to that request. Its explicit child view selects
and validates its own inputs first; without one, an invalid initial list refuses the requested
parent site. An invalid explicit child view refuses that child, and an empty child view hides
its lists. Renderings that silently omitted an invalid list at genuine first
render, and their containing components, stay out of the memo so a later requested parent
rechecks those rules; valid and empty list renderings retain their usual memo behavior. The authority runs a
list's function once a render, as it tells whether the list shows, and renders the items it made
then; those of a part's first values are kept with the part's rendering, which a render the memo
answers runs it no more for. A part inside an item
is named by the item's key, so it keeps its instance as the item moves; a binding issued inside an
item names the list's inputs and the item's key — by a digest of it, as each component's key on
the way, so that a key as long as the inputs leaves the binding within a token — and writes to what the item showed when it was
issued, whatever the page shows since — or, where the list holds the item no more, or breaks its
rules since, is refused as changed (409).

A local setter's compiled entry belongs to generated handlers. Application code cannot select that entry as an updater or handler, including known aliases and container selections; generated localOf and compiled calls retain their existing behavior.

A state a site or a guard reads that the browser would start is evaluated by the authority instead,
as its first value — the filter from the prop `initialFilter` — typed by its type argument where it
has one; one that starts from anything but a value of the page's is refused — so is one the
authority evaluates already of what is no value of the page's alone: what the server part computes,
a prop it writes into (`id = String(id)`), what it awaits, any of which could be a field of the
database — and so is one of what
no JSON holds by the form of its expression
([What a state may start from](#what-a-state-may-start-from-and-a-site-be-given)) — and one the
browser would start that reads a global but those of what they are given alone — `window`,
`Date`, `navigator` — which the authority has not, or answers otherwise than the browser would.
A local state's initializer already evaluated by the authority, such as `first + Date.now()`
where `first` is a prop, sends its first JSON value through `localOf`. The browser reads that
value without evaluating the initializer, and a site's later views use the value the page sends.
Authority-available clocks and random values may supply that initial JSON value; browser-started
state promotion, shared computations and custom-hook argument rules keep their existing checks.
Any state a site reads is typed of
values of one kind of JSON, `null` aside, and never of `undefined` — by its type argument, the type
it starts of a cast to (`initial as Selection`), the prop it starts from, or a member of one —
`options.initial`, `options['initial']` — or the literal it starts of: text, a number, a boolean,
`null`, or an array or an object of these alone, all through, each object of a member of a name of
its own; one that starts of anything else, which the compile cannot type — `initial ?? 'all'`,
`options[key]`, a constant, a call, `[first]`, `{ name: 'x' }`, typed of what a function satisfies
too — takes a type argument; the
hook's parameter it is declared of, and its own type argument there, a type parameter's
constraint — as a view is checked as the kind of the state's first value, which the authority
evaluates anew as the page renders, while React keeps the value the state holds:
`string | { id: string }`, a prop that may be left out (`initial?: string`) and `string | undefined`
are refused. The
compile reads a type of its text, following the aliases, interfaces and enums it names — its file's,
and those of the application's files it imports them of, re-exported too, a module's own export
before what an `export *` gives, whatever it exports the name as: a class of the name, or a
package's type exported under it, hides the star's interface as TypeScript has it, and is what the
compile cannot tell — and a member's,
`Todo['status']`, an intersection's — of the kinds what it intersects holds, but of an object's type
alone, which a brand is: `string & { readonly brand: 'Id' }` is text — past what keeps the type of
what it is of, `'all' as const`, `options satisfies Options`; and refuses one whose kind it cannot
tell: a package's type, a class, a name its file declares more than once at its top as an alias, an
interface, an enum or a class — `interface State { id: string }` beside
`interface State { callback: () => void }`, which TypeScript merges, an interface beside a class of
its name, two enums — as the compile chooses among no bodies, whatever they hold (a namespace, a
constant or a function of the name declares the type no second time, nor does a block of
`declare global` or `declare module`), an alias of
parameters or an interface of them (`Box<string>`), which the compile gives no arguments, a mapped
or a conditional type, and an object's type — a literal, an interface — but
one that has, or extends what has, a member of a name of its own, which none of the language's
other values holds — text, numbers, booleans, symbols, integers of `bigint`, arrays, functions —
that may not be left out, or an index of text, or whose members each may be left out, none of a name those hold, as
TypeScript holds a value to have one of them: `{}`, `interface Selection {}`, `{ length: number }`
and `{ id?: string; length?: number }`, which text satisfies too, `{ name: string }`, which a
function does, and what is called, `{ (): string }`, are refused; give the state a type argument it
reads. The language's own types of objects are read by the members they make, as TypeScript maps
them — `Partial<T>`, each left out, `Required<T>`, none, `Pick<T, K>` and `Omit<T, K>` of the names
a union of text `K` holds, an alias of one too, without what calls `T` — a `Pick` of a name no
member of `T` has, which an index of `T` supplies and the compile does not read
(`Pick<{ id: string; [key: string]: string | (() => void) }, 'id' | 'run'>`), is a type it cannot
tell, where `Omit` keeps the index — `Record<K, V>`, an index
of `string` or one member of each such name — so `Record<number, string>`, which text satisfies, and
`Pick<{ id: string; name: string }, 'name'>`, which a function does, are refused; and `String`,
`Number` and `Boolean`, which an object of their class (`new Number(1)`) satisfies as well as
their values do, are refused: type it `string`, `number` or `boolean`. Its values are held to JSON
all through, as the page sends them: each member, element and index's value of them is typed so as
well — no function, method, symbol, `bigint` (`-1n`), object of a class (`Date`, `Map`, `Number`),
`unknown`, `any` or `object`, no object's type a function satisfies, no entry a symbol may name
(`[KEY]: string`, `[key: string | symbol]: string`) — an index's key may be a symbol's unless it
is `string`, `number`, a template literal or a union of those, read through parentheses and the
aliases of no type parameters the module reads, its file's or an import's: `type Key = symbol` and
`{ id: string; [key: Key]: string }` is refused, as is a key the compile cannot read to one of
those (a type parameter, a package's type, an interface, an indexed access, a conditional type),
and `type UserId = string` and `{ id: string; [key: UserId]: User }` is taken, its index beside a
member of a name of its own — no enum's member of a number that
is not
finite (`Huge = 1e400`), and no `undefined` among an array's elements (`(string | undefined)[]`, a
tuple's element that may be left out) — so `{ run?: () => void }`, of which a handler TypeScript
lets write would write a function the page could not send, is refused; a member that may be left
out is no entry the page sends, as JSON leaves it out. A type that several members name is read
once for each way it is held — as an object's entry, whose `undefined` JSON leaves out, and as an
array's element, where none may stand — however many name it, and a type that names itself is cut
where it meets itself held the same way:
`type Maybe = string | undefined | { next: Next }` beside `type Next = { items: Maybe[] }` is
refused of a state of `{ head: Maybe }`, as `Maybe[]` holds `undefined` among its elements, though
the read met `Maybe` first as an entry. A member's type that names that member again is read once
alike: `type State = { node: { value: string; next: State['node'] | null } }` is JSON all through.
A site's
props and key
read its inputs, as they are or through what the browser computes of them, the props, what the
server part computed, `shared` modules and the globals of what they are given alone, held to the
same grammar: the authority renders the element again of the inputs a view sends, and of those a
binding issued inside it names; what it is given is JSON where the code shows it, a reactive
component's props being so — no `NaN`, no function
([What a state may start from](#what-a-state-may-start-from-and-a-site-be-given)) — and the page
refuses to send what no JSON holds, as the authority does, but the debug information React's
development build defines on an array it deserializes, `_debugInfo`, as it defines it — not enumerated
nor configured, of a list — which no application reads. What crosses to the authority, which a Durable
Object's RPC carries with its holes and HTTP as `null`, and what an element's prop holds, it carries as
JSON does, but an array of holes longer than 524,288, which no request's body could write, refused
unwalked. Its guard the same, but what the server part computed. Refused: a site in any function of the browser's but a keyed `.map()`'s callback, a
`.map()` in an optional chain — `a?.items.map(…)`, which maps nothing where the chain stops: map
`(a?.items ?? [])` — and an item named by a name the outputs read (`sites`, `part`), one given
children, between its tags or as an attribute, one given a spread of props, an element used
as a condition — the test of a `?:`, the left of `&&` — and a condition that holds JSX; and a setter
or a node prop read by a site or its guard. A local state no site and no guard reads — the
workspace's memo — is the page's alone, and no request carries it.

What the authority renders of a part's sites is the page's view: by the part's instance — a short
digest of where it stands in the root — the inputs of each site it shows. A part the view names
shows those sites alone; one it does not name shows the sites its states' first values show, its
guards evaluated with them, as a page's first render does, so the page's HTML holds the list and
the detail. A page asks for the parts it shows otherwise than the frame it holds, each with every
site it shows, and the authority renders them over the view that frame's subscription names — the
parts that show otherwise than at first — so a page of many parts, most showing what they showed
at first, sends and follows a short view. A site the view names shows where its guard holds,
evaluated again in each render with the inputs the view sends and the rest it reads as the part is
rendered now: a condition the authority decides — `canEdit && open`, `canEdit` a prop of the
database's — closes the site, however long the page shows it open. A site's content is rendered as
any tree is, in the same render, and is no part of what the memo keeps of its part — a part's
rendering keeps what each site reads, not what it rendered — so a part kept for one view is filled
for another, and neither the view nor anything the page counts keys the memo. What a page sends is
checked as the authority reads it: a site the part has, the inputs its site takes and no more, each
of the JSON kind its state started as, or `null` where either is — a state that starts as `null` is
set to a value, and one set to `null` where its type allows (400 `INVALID_VIEW`, the whole view, which
no page sends). What a site's own functions make of the inputs a view sends — a list beyond its
rules (keys and items as above), a guard, a render or a list's items that faults, and the same of a
site of a part its element renders, of the part's first values those inputs made, which no view
could name before, the refusal following what the part read — is that site's
refusal (`INVALID_VIEW`), which the answer holds in its place (`{ inputs, refused }`): the page
shows it where the site stands, for the error boundary around it, and asks no more for it, while
the rest of the root is rendered as ever — never the authority's fault, which a page would ask for
again, nor the whole view's, which would fail every site the page waits on with it. What the page
cannot send of a site at all — inputs or an item no JSON holds, `NaN` its code computed — fails
where the site stands as well, the rest of the part rendered, and the view the page asks for holds
none of it; the authority shows no list of such an item at first, and refuses its view. The fault is
the refusal's cause, which the authority's log keeps; a refusal the site's code throws — of
whichever copy of the package — keeps its own status. An instance the root does not render is left
alone. The application's types are not checked: a filter of text the application does not know is
rendered as the component renders it — the third version's as `normalizeFilter` makes it — for what
the session may see (`site-inputs-checked-by-json-kind`).

#### What a state may start from, and a site be given

What the authority starts a state from, and what a dynamic site's element is given, reach the page as
JSON. The compile refuses what the form of the expression itself shows no JSON holds, by a closed rule
(`closed-json.ts`). The rule
follows no name and no call, and computes nothing: what a constant holds, what a helper answers and
what throws, the run time checks as it renders, and refuses there.

The compile refuses a state that starts from:

- `undefined`, or `void` of anything;
- `NaN` or `Infinity`, with a sign too;
- a function, an arrow function or a class, and an object's method, getter or setter;
- `new` of any class: `new Date(at)`, `new Map(rows)`, `new Money(text)`;
- a pattern, `/a/`;
- an integer of `bigint`, `1n`, `-1n`, `BigInt(count)`, or a symbol, `Symbol('x')`, `Symbol.for('x')`,
  `Symbol.iterator`;
- a list's hole, `[1, , 2]`.

It reads each where it stands as the value, past parentheses, casts, `satisfies` and `!`; as an
element or an entry of a list or an object written there, at any depth, one spread into another among
them; and as what `?:` answers on either side, `&&` and `??` on either, and `||` on its right. What a
site's element is given is read alike, but `undefined`, which leaves the prop out, as an object's entry
of `undefined` is left out of either. Two forms it takes, as it cannot tell that the value is sent:

- an entry that a later one may take the place of: of its key, of a key the code computes, or of a
  spread of anything but an object written there, `{ at: NaN, ...row }`;
- what stands under a condition that is a name, a call or a literal, which a constant may decide,
  `DEBUG ? undefined : text`; what stands under a comparison, a member, or `&&`, `||` or `??` of any is
  read, `text.length > 0 ? text : undefined`.

Everything else compiles, and is checked each time it is rendered, before anything of it is sent:

- **The authority** refuses, anywhere in the value, `undefined` but as an object's entry; a number that
  is not finite; a function, a symbol, an integer of `bigint`; an object of a class — a date, a `Map`, a
  typed array, an error, an instance of the application's own — and with it a promise and an iterator;
  an object of an entry that a symbol keys, that is not enumerable or that an accessor computes, rather
  than drop it; raw JSON text (`JSON.rawJSON`); an array of a hole, or of an entry of a name of its own
  beside its elements, as a pattern's match is; a value nested more than 64 deep, or that holds itself;
  a `Proxy`; an array of another prototype; and, of a state, an element. Its words are those of
  [A component](#a-component): "The state `value` of components/lab starts from a value that is not
  JSON, which no page could be sent. Its value.since is an instance of Date, which JSON does not carry
  as it is.", and "The prop `row` of components/card is not JSON: a reactive component is rendered with
  JSON props, and with nodes, alone. Its value.since is …"
- **The root of a build of no authority** refuses the same of a state, but the two of the known
  limits below: "The state `value` of components/lab.since is an instance of Date, which JSON does
  not carry as it is." Of React's `useState`, which starts of text, a finite number, a boolean or
  `null` alone there ([A build that runs no authority](#a-build-that-runs-no-authority)), it says:
  "The initial value of useState for value must be a string, finite number, boolean or null."
- **What throws** throws its own error as the component renders: `SyntaxError` of `JSON.parse(text)`, a
  helper's `throw`.

So a developer meets it at the first render that takes the value, and not at the build: an arm that only
some rows take fails for those rows alone. The render fails (500) and nothing of the root is shown; the
authority tells `onError`, `{ kind: 'render', component }`, or else its log
([Running the application's code](#running-the-applications-code)). A value that only a later view of
the page makes, of what the page set a state to, is the site's refusal where it stands, for the error
boundary around it (above). A page open when the value comes to be so, `rows.find(…)` of a row since
deleted, keeps what it shows: each render of its root after that is refused, `onError` told of it, and
the page asks again after a wait ([In the browser](#in-the-browser)). A constant of a module that throws as the module loads,
`export const START = read('')`, stops the authority from starting, as the build's registry imports every
program; in a build of no authority, the pages that import it fail.

| What a state starts from                                                               | At the build | As it renders                            | Write instead                                               |
| -------------------------------------------------------------------------------------- | ------------ | ---------------------------------------- | ----------------------------------------------------------- |
| `new Date(row.createdAt)`                                                              | refused      |                                          | `row.createdAt`, made a date where it is shown              |
| `new Map(rows.map((row) => [row.id, row]))`                                            | refused      |                                          | `rows`, or, where no order matters, `Object.fromEntries(…)` |
| `text.length > 0 ? text : undefined`                                                   | refused      |                                          | `null`                                                      |
| `dateOf(row)`, `byId(rows)`, `moneyOf(text)`: a helper of a date, a `Map`, an instance | taken        | refused                                  | a helper of text, a number or a plain object                |
| `DEFAULTS` of `const DEFAULTS = { since: new Date(0) }`                                | taken        | refused                                  | `{ since: 0 }`                                              |
| `COLUMNS` of `const COLUMNS = [{ key: 'title', render: (value) => value }]`            | taken        | refused                                  | the key, and the column found by it where it is shown       |
| `formatterOf(locale)`, a helper of a function                                          | taken        | refused                                  | `locale`, and the function made where it is called          |
| `rows.find((row) => row.id === id)`                                                    | taken        | refused, where none is found             | `rows.find(…) ?? null`                                      |
| `rows.map((row) => row.note)` of a row that may lack one                               | taken        | refused, where one lacks it              | `row.note ?? null`                                          |
| `total / count`, `Number(text)`                                                        | taken        | refused, where it is not finite          | `count === 0 ? 0 : total / count`                           |
| `text.match(/#(\d+)/)`                                                                 | taken        | refused, where it matches                | `text.match(/#(\d+)/)?.[1] ?? null`                         |
| `loadDraft(id)` of an `async` function                                                 | taken        | refused                                  | `await loadDraft(id)`                                       |
| `JSON.parse(text)`                                                                     | taken        | its `SyntaxError`, where the text is bad | a helper that catches it and answers `null`                 |
| `Tags.from(list)` of `class Tags extends Array`                                        | taken        | refused                                  | `[...list]`                                                 |
| `<Card row={findRow(id)} />` of a site, where none is found                            | taken        | taken: the prop is left out              |                                                             |
| `<Card row={dateOf(row)} />` of a site                                                 | taken        | refused                                  | as of a state                                               |

What is taken reaches the page as JSON carries it, in both builds: each object's keys in order of their
names, so a list of pairs is what keeps an order; an entry of `undefined` left out; `-0` as `0`; and an
object of no prototype as a plain one.

Known limits:

- **A build of no authority has no taint**: the props and the states of a client part are copies, and
  React refuses a tainted object (`experimental_taintObjectReference`) by its identity. Next.js's own
  config is refused where it turns taint on ([A build that runs no authority](#a-build-that-runs-no-authority));
  the plugins of Vite and of Rspack read no such setting, so where the React a build of theirs
  renders with taints a reference, an object tainted and handed as a prop or as a state reaches the
  browser as a copy, which React does not refuse.
- **A build of no authority sends a plain copy of a `Proxy`, and of an array of a class that extends
  `Array`**, as a state's start and in a prop the server part leaves, where a build with the authority
  refuses either as it renders. The page gets the entries the `Proxy` owns, not what its traps answer of
  other names, and the list without its class's getters and methods, as React sends both to a Client
  Component; nothing is reported.
- **A wait that never ends**: `Atomics.wait` of no time-out, called as a state's start, holds the thread,
  and the authority answers nothing more.
- **A promise that rejects as a state's start** is refused, and its rejection, which nothing handles,
  ends a Node authority's process ([A component](#a-component)).

#### What a `shared` module may do

Both sides run a `shared` module's code, each in its own copy of it. So what a dynamic site is
computed of, a condition it stands under, a list's array and key, and a state the page starts that a
site reads may be computed by such a module only where it answers alike on both sides and at each
call. The compile reads that of the module's own syntax, whole, whichever of its functions is called,
and of each `shared` module it imports, by a closed rule (`closed-settled.ts`): a list of what it
refuses, by name and by form. The rule
follows no call, and a name no further than the function it stands in. It refuses what the code
plainly does and takes a doubt, as refusing one would stop an application that worked. A name that a
declaration around the read gives, a parameter named `Date`, is no global. Elsewhere — in the server
part, an update, the browser's own code — a module that answers otherwise is taken.

The refusal names the first of these in the order of the module's code. A module is refused that:

- **reads the clock or chance**: `Date.now()`, `new Date()`, `Date()`, `Math.random()`,
  `Temporal.Now`, `URL.createObjectURL(…)`, `crypto`, `performance`, the `timeStamp` of an event where
  it is made, `new Event('x').timeStamp`, and a `File` made of no `lastModified`, which takes the time;
- **reads what one side alone holds, or tests whether it is there**: a global that is neither the
  language's nor one the platform gives both sides alike — `window`, `document`, `localStorage`,
  `navigator`, `fetch`, a timer, `process` and its `env`, `Buffer`, `screen.width` — and of the
  language's those that answer of the engine, `WeakRef`, `FinalizationRegistry`, `SharedArrayBuffer`,
  `Atomics`, `WebAssembly`, and `RegExp.$1`, what a pattern matched last; `globalThis.document`, as
  `document` is; `import.meta`; and a test of a host's, `typeof window`, `'document' in globalThis`,
  though not of what both hold, `typeof structuredClone`, nor of one of the language's;
- **answers of the time zone or the locale**: a date's methods of local time, `getHours()`,
  `setDate()`, `toDateString()`, and the methods of the locale, `toLocaleString()`,
  `localeCompare()`, `toLocaleUpperCase()`, each by its name, whatever it is called on and given; a
  date made of parts, `new Date(2026, 0, 1)`, or of text written there that names no instant,
  `new Date('2026-01-01T09:00')`, and `Date.parse` of such text; a date written as text where it is
  made, `String(new Date(at))`, `` `${new Date(at)}` ``; and `Intl`, but a class of it made of a locale
  written there, `new Intl.NumberFormat('ja-JP')`, a date's of a time zone written there too,
  `new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo' })` — whose `format()` of no date, the
  present, is refused;
- **answers the words of an error a `catch` binds**, by that name: its `message`, its `stack`, its
  text, `String(error)`, `` `${error}` ``, which each engine writes otherwise; not where it is read by
  a pattern or another name (below);
- **answers the source or the name of a function** or a class it declares, `pick.name`,
  `String(pick)`, which each side's bundle writes otherwise;
- **asks whether a value is frozen**: `Object.isFrozen`, `Object.isSealed`, `Object.isExtensible` and
  `Reflect.isExtensible`, of whatever they are handed, as the authority's inputs are frozen copies and
  the page's are not;
- **makes or reads a `Proxy`**, whatever it does with it; `typeof Proxy` alone is taken;
- **keeps state between calls**: writes, each time a function of it is called, what its top level
  holds or imports, or a member of the global object. That is:
  - a name given again, `count += 1`, `table ??= made()`, or a member, `CACHE[key] = value`,
    `delete BOX.a`, `Object.assign(DEFAULTS, given)`, `Object.freeze(BOX)`;
  - a list, a `Map` or a `Set`, by a method that changes it, `SEEN.push(id)`, `CACHE.set(key, value)`,
    `ROWS.sort()`; an element of one, as a method answers it or hands it to a function written there,
    or of a copy, `ROWS.find(…)!.done = true`, `BY.get(key)!.n = 1`,
    `ROWS.forEach((row) => { row.n = 0; })`, `[...ROWS][0]!.n = 1`; and either by a name the function
    gives it once, `const rows = ROWS; rows.push(row)`;
  - a value it made of the platform's classes, by a method that writes it: a query,
    `QUERY.append(key, value)`, a date, a controller, a buffer it transfers, and a pattern of the flag
    `g` or `y`, by `test` and `exec`, which move where it starts next;
  - an object, an instance or a class it made, by a method of its own, or of a class it extends by
    name, that writes `this`: `ids.next()` of `const ids = { last: 0, next() { return ++this.last; } }`
    or of `const ids = new Ids()`, and `Ids.next()` of a static method. A method that names `this` or a
    member of it by a variable, by a pattern too, is read as writing it, fail closed:
    `const { prefix } = this` refuses the module, and `this.prefix` does not. So is a method of the
    name that a base writes `this` by, though the class gives its own that writes none, and a
    generator's, though nothing iterates it;
  - any of these by a method borrowed by `call`, `apply` or `Reflect.apply`,
    `Array.prototype.push.call(LIST, item)`, fail closed: one borrowed by `call` or `apply` is taken
    where it is of the language's that write nothing, `includes`, `indexOf`, `has`, `hasOwnProperty`,
    `join`, `toString` and their kin, and `Array.prototype.forEach.call(ROWS, …)` is refused.

  What a module writes as it loads is no such state, `for (const id of IDS) LABELS[id] = …` at its top
  level, nor is what a function makes and writes itself, `[...ROWS].sort()`.

| In a `shared` module                                                                                             |         | Write instead                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------- |
| `LABELS[status]` of `const LABELS = { done: 'Done' }`                                                            | taken   |                                                                     |
| `BY_ID.get(id)` of `const BY_ID = new Map(ROWS.map((row) => [row.id, row]))`                                     | taken   |                                                                     |
| `ROWS.filter(…)`, `ROWS.toSorted(byTitle)`, `[...ROWS, row]`                                                     | taken   |                                                                     |
| `ROWS.sort(byTitle)`                                                                                             | refused | `ROWS.toSorted(byTitle)`                                            |
| `CACHE.set(key, value)` of `const CACHE = new Map()`                                                             | refused | the value computed at each call, or held in a state                 |
| `` `id-${++last}` `` of `let last = 0`, `ids.next()` of `class Ids { last = 0; next() { return ++this.last; } }` | refused | an id handed to it, of a state or of the database                   |
| `TABLE.of(id)` of `const TABLE = { prefix: '#', of(id) { return this.prefix + id; } }`                           | taken   |                                                                     |
| the same, by `const { prefix } = this`                                                                           | refused | `this.prefix`                                                       |
| `WORD.test(text)` of `const WORD = /a/g`                                                                         | refused | a pattern of no `g`, or one made in the function                    |
| `text.replace(SPACES, ' ')` of `const SPACES = / +/g`                                                            | taken   |                                                                     |
| `Date.now() - at`, `crypto.randomUUID()`                                                                         | refused | a parameter, `now - at`, `id`                                       |
| `at.getHours()`                                                                                                  | refused | `at.getUTCHours()`                                                  |
| `new Date(2026, 0, 1)`                                                                                           | refused | `new Date('2026-01-01')`, `new Date(Date.UTC(2026, 0, 1))`          |
| `price.toLocaleString('ja-JP')`                                                                                  | refused | `YEN.format(price)` of `const YEN = new Intl.NumberFormat('ja-JP')` |
| `new Intl.DateTimeFormat('ja-JP')`                                                                               | refused | the same of a time zone, `{ timeZone: 'Asia/Tokyo' }`               |
| `a.localeCompare(b)`                                                                                             | refused | `new Intl.Collator('ja').compare(a, b)`, or `a < b`                 |
| `catch (error) { return error.message; }`                                                                        | refused | words of its own, `catch { return 'Not read'; }`                    |
| `catch (error) { throw new TypeError('Not read', { cause: error }); }`                                           | taken   |                                                                     |
| `typeof window === 'undefined'`, `process.env.NEXT_PUBLIC_SITE_URL`                                              | refused | a parameter, or a module no site is computed of                     |
| `new Date(row.createdAt)` of text it is handed                                                                   | taken   | text of an instant alone, as `toISOString()` writes it              |

It takes what follows, though the two sides, or two calls, may answer otherwise of it. Each is a known
limit: what a site is computed of these, the application is to keep alike.

- **The words and the frames of an error no `catch` binds by a name**: `new Error('x').stack`,
  `(error: Error) => error.message`, `String(error)` of what it is handed, `catch ({ message })`, what a
  promise's `catch` is handed; and of one a `catch` does bind by a name, read by a pattern, another name
  or a key the code computes: `const { message } = error as Error`, `const failure = error as Error` then
  `failure.message`.
- **`Temporal`**, but `Temporal.Now`, which is refused: the rule takes it for the language's own, which a
  side may not hold yet; and a test of it, `typeof Temporal`, or of `SharedArrayBuffer`.
- **A date of text the code does not write**, `new Date(text)`, `Date.parse(text)`: text of an
  instant, as JSON writes a date, reads alike on both sides, and text of no zone, `'2026-01-01T09:00'`,
  in the zone of each, alike on one machine and otherwise in production; and a date a name holds,
  written as text, `String(date)`.
- **A global by another name, handed on or extended**: `const { random } = Math`, `const Clock = Date`,
  `class Stamp extends Date {}`, `Reflect.get(Math, 'random')`, `const { isFrozen } = Object`.
- **State that a call writes**: what a function writes into what it is handed, `add(LIST)`; what a
  function closes over, `const next = counter()`; a method bound to what it writes, `const push =
  ROWS.push.bind(ROWS)`; a method that writes `this` through another it calls, or is called as a
  template's tag; an instance a function answers or a static field of its class holds, or of a class a
  constant holds, `const Ids = class { … }`; an iterator, `IDS.next()`, or a stream's writer; a buffer
  transferred by options a name holds; a name a loop's head gives again, `for (last of rows)`; and a
  pattern that the module imports, that is of flags it computes, or that is of the flag `y` and handed
  to `match` or `replace`.
- **What the platform makes of its host**: a `Request` of a path, a `Blob` of `endings: 'native'`, the
  boundary of a `FormData` body, and the `timeStamp` of an event a name holds; and a property's
  descriptor of an input, whose flags differ as whether it is frozen does.

Where the two sides, or two renders, answer otherwise of a module the rule takes, the page converges to
the authority's render of what a site's element is given — the authority alone computes it, and the page
shows its answer — and of an update's prediction, which gives way to the authority's frame; and a state a
site reads that starts of it starts as the authority's value. It does not converge of a condition a site
stands under: where the page holds it and the authority does not, no rendering of the site comes, the
page's `<Suspense>` fallback stays, and nothing is logged. Nor of state a module keeps: the authority
loads one module graph for every session, so its own answer moves from one session's render to the
next. A list's array or key the two answer otherwise of throws where the item stands.

### Custom hooks

A custom hook is a `function` declaration named `use…` in a `.ts` or `.tsx` module under the source
directory that imports `useReactiveState` from `@arkorlab/reactive-state`, whose body declares state —
`useReactiveState`, or another such hook — and constants, each with `const`, and ends with `return`.
A constant may be a pattern's, `const { step } = options`, `const [step] = [options.step]`: each
name it declares is one of the hook's top-level names, declared once, as a component's are.
It runs in the browser: the compile writes a copy of its module (`hooks/use-estimate.ts` under
`<dir>`) that imports the package's `useReactiveState`, each update its setters are given registered
once for every component that calls it.

When every known caller reads the value and setter of a single local state, the compiler can
generate a copy of the hook of its own that returns just those two properties. This includes values
a dynamic site needs to send. For example, the workspace's result list still normalizes its filter
on the authority, while the workspace controls read the filter and its setter from the private
hook. The compiler checks each discarded expression, including the browser implementation of a
helper it calls, for effects and exceptions. It follows a unique `@/` alias to a local helper.
Next.js can rewrite package imports, so the compiler preserves those calls. A caller that
needs another property, an opaque use of the hook module or an ambiguous import keeps the
ordinary hook. The compiler also keeps it when a Next.js or Babel configuration can change how
browser modules are resolved or transformed.
A fixture built with a platform adapter that can modify that configuration uses the ordinary
hook during both the authority precompile and the Next.js build. The original module stays
available with its full return value.

A component can extract local state into an application hook such as
`function useDraft(initial: string) { return useState(initial); }`. Calling that hook starts
the client part even when it is the component's only state. Another custom hook can call it,
and the module can declare `'use client'`. React runs the hook while rendering, including
during HTML prerendering. A compiled hook can also return a native state tuple directly.
When a `'use client'` hook uses both kinds of state, import the hook by name and call it in a
top-level state declaration. Named aliases and re-exports through modules that only forward
exports from the same source work too. Import the hook directly when a re-export also runs
module-level code. To use a sibling export, import it by name through a forwarding module
or import the namespace directly from the hook's module. The generated client module keeps
its client component exports available. A client that imports only a native hook or a component
from the same module also uses the compiled copy, including through a forwarding export.
The browser evaluates the copy's runtime imports and re-exports in source order. An application
import such as `import { type Theme } from '@/theme'` evaluates the module even when only the
type is used. Use `import type { Theme } from '@/theme'` to erase that dependency.
A hook module can also re-export a helper directly
from another compiled hook module. The generated re-export points to that module's compiled copy.
An event handler in a copied hook module can load the same copy with `import('@/hooks/use-mixed')`.
Use a literal module specifier so the compiler can verify the target. A call such as
`import('./format')` still loads an ordinary module relative to the hook's source directory.
Relative targets must resolve to browser modules. The same browser check rejects server-only
packages such as `node:fs/promises` and `cloudflare:workers`. Import a server operation
statically by name so the client uses its generated stub.
If the authority needs the same helper, define it in an ordinary module and import it from there:
`@arkorlab/reactive-state` exports nothing at run time, so no runtime links a module that imports
`useReactiveState` of it as it is written, and the compile refuses what the authority would load
so. A component's server part's import, or a route middleware's guard's, whose module, or one it
loads at run time — through a helper, or a module that exports it again — imports a module of
hooks, is refused at the import, and so is a `'use server'` module that does, imported or named
`*.operations.ts`, at its import of it: "This authority import loads a source module that uses
`useReactiveState`. Move the authority helper into a separate module and import it directly." A
type alone, `import type`, loads nothing.

A compiled custom hook can declare React's own `useState` alongside `useReactiveState` in either
order. For example, a hook can edit a draft with `const [draft, setDraft] = useState('')` and save it
with the setter of a field bound by `useReactiveState(ref)`. The generated hook preserves the React
call, its initializer and its setter. A lazy initializer can run when Next.js prerenders HTML and
when React mounts the caller in the browser. Each mounted caller has its own draft. An event can give a JSON
draft to a field setter or capture it in a registered updater. For example, with a string field
`title`, `const [draft] = useState(title)` can be saved with `setTitle(draft)` or appended with
`setTitle(previous => previous + draft)`. The compiler reads React's inferred type when an updater
captures the value, including one initialized from a typed prop, a lazy initializer or a plain
JSON record. Arrays, tuples, unions of portable types and values returned through another custom
hook can be captured too. An explicit type argument such as `useState<string>(() => '')` remains
available. The setter and values such as functions and dates stay in the client. Dynamic site inputs and guards need a local
`useReactiveState(initial)` fed by a hook parameter, including when another hook returns the value
to the component.

A parameter a state is declared with as it is — `useReactiveState(ref)` — is the caller's to give,
and the authority evaluates the caller's argument at each call. The argument is the one written at
the parameter's place, and a spread written at or before that place may displace it:
`useThing(initial, ...rest, mode)` gives the third parameter what the compile cannot tell, whatever
the spread holds — an empty one, `...([] as [])`, too. A hook that calls a hook so, where that
parameter declares a state, is refused at the spread, and so is a dynamic site whose value is
computed of that parameter or of the state it starts; a spread after the place displaces nothing.
Typed `FieldRef<T>` — the value's type
named, which the copy types the state's input by; `FieldRef` of none is refused — the state binds
a field of the database: the caller gives a field's reference (a server value), and the copy takes
`StateInput<number>` where the source says `FieldRef<number>`. Typed as the value itself
(`initialPanels: readonly TodoPanel[]`), the copy takes `LocalStateInput<readonly TodoPanel[]>`,
and the state is local — its setter React's — and starts from a
value of the page's the caller gives (Updates, above), whose own globals are those of what they are
given alone — never `window` or `Date`, which the authority, evaluating it in place of the browser,
has not or answers otherwise: a dynamic site may read it, and what the hook computes of it. A module
that declares the name its copy writes such a type by — `StateInput` or `LocalStateInput`, the one
the copy uses — as a hook's type parameter (`useCounter<LocalStateInput extends number>`), a type
alias or an interface is refused at the declaration, where the copy would have the wrapper name
that: declare the type under another name; a declaration of a wrapper the copy does not write, and
any other name, is taken. Such a
parameter's type is written, it takes no default — which the browser's call would apply where it
gives `undefined`, and the authority, starting the state of what the call gives, would not — it is
no optional one, which a call may give nothing, and the state is its one use. A hook is neither async nor a generator,
renders no JSX, reads no `server` module and no component, and does not call itself; modules of
hooks import each other in no cycle, and run nothing as they load: each statement of one but a
declaration — of a variable, a function, a class, a type, an enum, a namespace, an import or an
export — and the empty statement is refused, at the statement, `if (enabled) register();` and a loop
among them, and so is such a statement of a namespace's body; a declaration's initializer still
makes what it declares, `const context = createContext(null)`, `export default register()`. A module
exports a hook by `export function useThing`, `export { useThing }`, under a name written as a
string too, `export { useThing as 'use-thing' }`, and as its default by `export default function
useThing`, or by `export default useThing`, read past parentheses and casts, in angle brackets too;
`export type { useThing }` and `export { type useThing }` export none, nor does a call or a value
given to `export default`, and `export =`, which is CommonJS's, is refused, as is `import thing =
require('thing')` — but `import alias = Hooks.value`, an alias of a namespace's member, is taken. A
namespace, of a dotted name its first, and such an alias are among the names a module declares at its
top level. What a hook returns — an array or
an object literal, item by item, or one value — is named item by item by its caller where an item
writes a state or is one. A dynamic site must likewise destructure the returned items it reads;
a whole-result object or tuple binding is refused before authority or client emission.

The setter of a state a hook starts itself, `const [count, setCount] = useReactiveState(0)`, is a
local one, as that of a local state a parameter gives is: it registers nothing, and it, and a
function of the hook's that calls it, are called from a handler alone, by the hook and by a caller
that names the hook's items — `const { count, bump } = useLab()`, then `{bump()}`,
`onClick={bump()}`, `ref={bump}` or `items.map(bump)`, is refused. An item that is another name of
a local setter or of a function that writes, `const reset = setCount; return { count, reset };`, is
to the caller what that name is — through parentheses, casts and a chain of such constants of any
length, down to a setter, a function the hook holds of another hook, or a constant function of its
own, which writes what its body does — and a name a pattern binds of one,
`const { length: arity } = setCount`, is a part of it and no setter. A hook none of whose items
holds a state a parameter gives may be bound whole, `const lab = useLab()`: `onClick={lab.bump}`
and `onClick={() => lab.bump()}` are taken. The compile names a setter and a function that writes
by the name a caller binds an item to, and names none through the whole, so the rule above is not
applied to what the caller reads off `lab`.

### Server operations in a component

A component gives a server operation — an export of a `'use server'` module it imports — to a form
as it is, or bound: `<form action={deleteTodo.bind(null, projectId, id)}>`. It calls none while it
renders. The program holds the operation by reference, the tree carries it with the JSON it was
bound to, and the host binds the module's stub to the same arguments; the authority registers the
module itself (`authority.mts`) and runs it when the form is sent ([Running a server
operation](#running-a-server-operation)). A Client Component the component renders takes one as a
prop the same way: `<Completer complete={completeProject.bind(null, projectId)} />` hands it the
stub bound to those arguments. The operation may also stand inside a plain object or an array of the
prop, at any depth, several in one prop and one at several places:
`<Menu commands={{ rows: [{ complete: completeProject.bind(null, projectId) }] }} />` hands the
component the same object, each operation in it a stub. The authority names such a prop on the node
it renders (`nested`), and the host walks only the props named: any other prop is handed on as it
is. What cannot be carried is refused where the prop is, with an error of the render: an operation
inside a `Map`, a `Set` or an instance of a class, beside a function or an element in the same prop,
bound to what is not JSON, or beside JSON shaped as an operation (an object whose `kind` is
`'action'`); a closure that calls an operation is refused as any call of one in a render is. A
computed key (`{ [id]: completeProject }`) is only a key and is taken. Calling it answers what the
operation returned, or throws an `OperationError` of its refusal or of an outcome unknown, which
`operationOutcome` of `./react` tells apart, and of which `operationRefusal` reads the code a
refusal was named by; and the arguments bound to it come back from the browser, so the operation
reads them as it reads any it is sent. The browser part may import a `'use server'` module too, and
calls its stub. Such a module exports its operations by name — a function, or
`export { more } from './more'` — since the compile writes a stub for each: `export *` re-exports
what it cannot list, and is refused. Each name the module exports as it runs is listed once: a
function by its implementation, not by the signatures that overload it —
`export function save(value: string): Promise<void>;` before
`export async function save(value: string): Promise<void> { … }` is the one `save`, and an
overloaded `export default function` the one default — and by no `export declare`, which TypeScript
erases; a constant by each name its pattern binds, `GET` and `POST` of
`export const { GET, POST } = handlers`, `PUBLIC` and `QUOTED` of
`export const { internal: PUBLIC, "quoted-key": QUOTED } = handlers`; and a name a list writes as
text by that text, `export { main as "default" }` being the module's default. A name exported twice
is refused (`` `save` is exported twice. ``): a function implemented twice, an overloaded function a
list exports again, `export { save }`, a pattern's name beside a function of it, and a name written
as text beside the same name written bare, `export { other as "save" }`. The stub of a name no
function is declared by — a text such as `"my-op"`, a reserved word such as `delete` — declares the
function under a name of its own and exports it by a list, `export { operation$ as "my-op" }`, as
the registry imports it.

A `'use server'` module no component and no hook imports is registered by its file's name: each
`*.operations.ts` under the source directory — none under
`node_modules`, a test runner's `__mocks__`, a hidden directory or `<dir>`, nor through a link — is
the authority's, as an
imported module is, with its stub and its operations among the elements' actions, for the
application's server to hand a page the stub to bind. Its id is its path without its extension, as
any module's: `members.operations.ts` is `members.operations`, whose stub is
`<dir>/members.operations.ts`, and a hooks module `members.ts` beside it keeps its own copy,
`<dir>/members.ts`. The registry and the stub import it by a relative path with its extension, from
where each is written, measured from the real path of the output's directory to the real path of the
file, as Node resolves it (`'../src/members.operations.ts'` from the registry, even where `<dir>` is
a link to a directory elsewhere); a module both imported and so named is one, imported as its first
importer writes it. `.operations.tsx`, `.operations.mts`, `.operations.test.ts` and `.d.ts` files are
ordinary ones. A file so named that does not open with `'use server'`, of no directive or of
`'use client'`, is refused at its start: the authority runs only a `'use server'` module's exports.
A `'use server'` file meant as a Next.js Server Action of the application's own is named otherwise:
so named, the authority would load it, and all it imports.

The compile refuses what would write a stub where it does not belong, naming the module or `--out`:
an output directory that is the source directory, holds it, or is a file, or has a file in its path;
a stub whose destination would lie outside the output directory, or would replace a file, a
directory or a link the compile did not write; and a module whose path from the output holds `#`,
`?`, `%` or a backslash, or lies on another drive or share (Windows), which no import specifier can
carry. A discovered module whose syntax is wrong is refused with TypeScript's own words, as an
imported one is. Where the output directory lies inside the source directory, the walk skips it by
its identity — through a link, or under another spelling of its name where the file system keeps no
case — and a page that imports a stub the compile wrote is no input of the build: its id and
`--check` do not read it.

Every operation stub answers asynchronously, including one whose original answers synchronously.
A directly written callable type literal, or a whole local alias of one, keeps each nongeneric
overload's parameters and its own promised, awaited result. Its private input and result types stay
attached to the original export rather than being copied into the stub. When an overload set has a
generic signature, the whole set keeps its written order, generic binders and input/result
relationships; its types may name those binders and unshadowed global type references, including
native utilities, platform types and global namespace paths. TypeScript validates the availability
of those global names in the source and generated stub; no compiler-owned built-in name list
replaces its global scope. Imports, local declarations and captured namespace roots retain the
existing written-scope refusal. A generic signature
that depends on a private or imported type, an outer alias parameter, a type query, an import type
or an inline `unique symbol` identity is refused where it is written: the syntax-only compile
cannot carry that type's scope or nominal identity into the stub. A written receiver parameter is refused too, since the transport carries ordinary argument
values alone; only `this: void` (also written `this: (void)`) is accepted, TypeScript erasing it, and
the stub transports the remaining positional parameters. This receiver check includes directly
exported function declarations and named or anonymous default declarations; only the declaration's
own parameter list contributes a receiver.
Imported annotations, interface inheritance, intersections and re-exported
declarations remain opaque to this written-signature check; their source type is read through
TypeScript's existing parameter and result utilities. The compile does not run a type checker to
expand those shapes.

## TypeScript 7.1's API

The compiler is a client of TypeScript 7's native compiler, through the API 7.1 publishes:
`typescript/sync` starts the compiler as a child process and speaks to it over pipes, and
`typescript/ast` reads the trees it hands back. A module is parsed with `api.createSourceFile`, held
by the compiler process until its lease is disposed, and a syntax error is read from
`api.transpileModule(…, { reportDiagnostics: true })`. Both builds register the named
components before asking about types. On demand, the compiler creates a checker snapshot
for the relevant configuration and reuses it across those components. A type query on a
module read later can require a new snapshot. The application's own build checks the types
of the generated code. One `API`
(`openTypeScript`) serves any number of compiles and is disposed with `using`.

The compiler API is pinned to TypeScript `7.1.2` through `catalogs.typescript-api` in
`pnpm-workspace.yaml`, following the stable release published on 2026-12-17, as it followed the RC
of 2026-12-04 and the beta of 2026-10-20. Its public API paths are `typescript/sync` and
`typescript/ast`; native platform packages use the same exact version. The package's own `typecheck`
runs 7.1's `tsc`. The rest of the workspace stays on the catalog's 6.0.3 for its compatible
tooling, including type-aware lint. Follow the next stable release as it becomes available.

The RC's API, which 7.1.2 keeps, is the beta's in all the compiler reads but one guard: its
`isTypeNode` leaves out the expression with type arguments — a class's heritage (`extends Base<T>`,
`implements make()`) and an instantiation expression (`f<T>`) — which TypeScript's own counts among
the types, and the beta's did. The compiler's walks that skip type syntax, or tell it from a value
(`type-syntax.ts`), were written to see it there, so each reads its own `isTypeNode`
(`type-nodes.ts`), which counts it as the beta did; the lint refuses the API's.

Its types of the trees, the RC's and 7.1.2's, say what the beta's did not: a member written with
no type (`{ label }`, of any value) has no `type`, a JSDoc signature's `typeParameters` are its
`@template` tags, and a namespace's body may be the name of a JSDoc namespace
(`@typedef {…} ns.Name`). The compiler had read those children as the beta typed them, and threw on
a member of no type; it reads such a member as of any value now. They say too where a child is
always there — a function or constructor type's result — so the casts and checks of `undefined`
the beta's types asked for are gone.

## The application's modules

`./server` is what an application writes the modules its components import with: its sign-in, its
permissions, its `'use server'` operations and its route middleware — `requireUser()`,
`currentUser()`, `forbidden()`, `refuse()`, `changeSession()`, `prepared()`, `RouteMiddleware`.
Its tables are its Drizzle schema's, in D1 or in PostgreSQL, which its `@/db` declares
(`reactiveDb`, or `followedDb` of its follows) and its own Drizzle reads and writes, in its
components, its permissions and its operations alike. From `src/db.ts` and `src/permissions.ts` of
`fixtures/next-project-todo`, abridged:

```ts
// src/db.ts
export const { db, orm } = await reactiveDb(schema);

// src/permissions.ts
export async function assertCanEditTodo(user: User, projectId: string, todoId: string) {
  await assertCanEditProject(user, projectId);
  const [todo] = await orm
    .select({ projectId: todos.projectId })
    .from(todos)
    .where(eq(todos.id, todoId));
  if (todo === undefined || todo.projectId !== projectId) forbidden();
}
```

An application of no `@/db` runs of no tables: the registry the compile writes imports no
database, its manifest names none, and the authority is given none. Only the database the compile
is told of by default, `@/db#db`, may be absent: one it is told of — `--database`, or the
`database` option of `withReactiveState` — is imported as it is named, of the application's or a
package's (`@acme/db#db`, of a workspace of its own), and the authority resolves it as the registry
loads, through the application's aliases or as Node does.

### Reading and writing

What `db` answers of each table of the application's schema is the row a condition names:
`db.<table>.where(condition).<column>` is [a row's column](#binding-a-row), a reference
`useReactiveState` binds, which reads nothing. The rest of the tables is the application's own
Drizzle's ([Drizzle tables in PostgreSQL](#drizzle-tables-in-postgresql),
[Drizzle tables in D1](#drizzle-tables-in-d1)), and what a render reads by it is followed by the
tables' change log. A server operation writes them with its Drizzle too, and what it writes as one
is its Drizzle's: a transaction in PostgreSQL (`orm.transaction`), and a batch in D1
(`orm.batch([...])`), which runs no statement of a transaction. `db` holds no other method.

### Drizzle tables in PostgreSQL

An application whose tables are its Drizzle schema's, in PostgreSQL — PGlite as it develops — reads
them in its components and writes them in its operations with its own Drizzle, and SQL of any shape
(joins, aggregates, ranges, views) is what a render reads. `./drizzle` makes those tables the
tables of one store, which the authority follows by the tables' change log. From
`fixtures/next-reactive-drizzle`, abridged:

```ts
// src/db.ts: the whole of it
import { reactiveDb } from '@arkorlab/reactive-state/db';

import * as schema from '@/schema';

export const { db, orm } = await reactiveDb(schema);
```

```tsx
// src/reactive/project.reactive.tsx: a component reads with Drizzle, as any server code does
export default async function Project({ projectId }: { projectId: string }) {
  const { role } = await requireRole(projectId);
  const list = await orm
    .select({ id: tasks.id, title: tasks.title, done: tasks.done })
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.done), desc(tasks.createdAt))
    .limit(50);
  // …
}
```

`reactiveDb` connects to the server `DATABASE_URL` names, through a `pg.Pool`, and of none to PGlite
in `.data/pglite` (`PGLITE_DIR`) of the directory the process runs in. Setting `PGLITE_DIR` to
an empty string or `memory://` opens an in-memory database. A `file://` URL must name a path. PGlite holds its process
lock inside that directory, so the directory can be a writable mount in a read-only parent.
A server is PostgreSQL 16 or
later, whose `EXPLAIN (GENERIC_PLAN)` a render's reads are read by: the authority does not start on
one before it. From 17 a change renders again what read its rows, and on 16 what read its table,
which is as correct and renders more. The authority it is given to
does the rest as it starts, and ends it as it closes: it makes the change log, reads it through a
connection of its own, listens for what commits, and prunes it. A `db` serves one authority, as its
connections end with that authority or with its failed start: another start is refused. A close
waits 5 seconds for what a lost link holds, says what it left, and leaves that to the process. Its
tables answer `db.<table>.where(…)` alone, the row a state binds ([Binding a row](#binding-a-row)),
as a database of `followedDb`'s does ([A database of follows](#a-database-of-follows)): `orm`
reads and writes them.

A schema of SQLite's tables (`drizzle-orm/sqlite-core`) is D1's, and `orm` is `drizzle-orm/d1`'s.
On a machine of no D1, `reactiveDb` opens a SQLite file in D1's shape, `.data/d1.sqlite`
(`D1_FILE`, or `:memory:`), as Miniflare's D1 is of the one process that made it. The authority
makes the log's triggers as it starts, where the file holds them not as `captureSql()` makes them
([Drizzle tables in D1](#drizzle-tables-in-d1)), and reads the log each second, so a write of any
process to the file reaches the pages. A migration run with an up-to-date journal leaves those
triggers installed. Two starts of one file migrate and seed it in turn, by a
lock of SQLite's of `<file>.lock` beside it, which ends with the process that held it. The file runs a
call as D1 runs one: each statement of its text, in a transaction of the call's own, so it refuses
a statement of a transaction, as `orm.batch([...])` is one, and `PRAGMA foreign_keys = OFF`
changes nothing. It binds a value as D1 does, a boolean as its number and bytes as a blob, and
refuses at `bind` what D1 refuses there: an object, `undefined`, a `bigint`. It answers a blob as
its bytes' numbers, as D1 does, and a refusal in D1's words (`D1_ERROR: … SQLITE_CONSTRAINT`),
which a state's write is told apart by. It holds D1's limits of SQLite's — 100 parameters of a
statement, 100 columns, 5 terms of a compound, 127 arguments, a pattern of 50, triggers 10 deep,
100,000 bytes of a text — and ends a text where D1 does: a comment or a `;` after its last statement
is a statement of none, which D1 refuses, and a blank statement of a batch is left out, as D1 leaves
it. It refuses `ATTACH` and `DETACH` as D1 does (`D1_ERROR: not authorized: SQLITE_AUTH`), so every
view and trigger it runs is of its own schemas. It is a file of SQLite all the same: what D1's own
rules refuse beside — a `TEMP` table, a table named `_cf_…`, most `PRAGMA`s, a function D1 offers
not — it runs, and its `meta` holds `changes`, `last_row_id`, `rows_written` (its changes again, a
trigger's among them) and `changed_db` (the changes or the last id moved) alone. It takes Node 24.15
or later (25.8 of Node 25), whose `node:sqlite` holds a database to limits (`limits`), binds `?1` by
its place, as D1 does, and authorizes a statement (`setAuthorizer`). On Cloudflare, the authority's
object opens the Worker's D1 itself, as [Drizzle tables in D1](#drizzle-tables-in-d1) says.

`reactive dev` is the rest of a development machine's hook-up, in place of `next dev`, whose options
it takes: it compiles the components, runs Drizzle's migrations (`drizzle/`) and the export `seed` of
`src/seed.ts` where there are any, and starts the authority and `next dev` through the adapter. A
change of the components compiles them and starts the authority again, and so does one of
`drizzle/`, `next.config` or `.env`, which it reads as `next dev` does. The seed of a `reactiveDb`
runs once of its log, noted in the database, so it may be a plain insert: delete `.data/` or make
the database anew to run it again. One that fails runs again at the next start, so write it in a
transaction, as the fixture's is, or it finds what it wrote then. A role that may not note it leaves
it, and says so. A database of no host notes nothing, and runs its seed at each start. Of two
processes that start at once, one migrates a new database and seeds it. `next dev` reads rewrites as
it starts, so a `middleware` added while it runs takes a restart. Elsewhere a host runs the
application's migrations before it starts the authority, `await migrate(db, 'drizzle')`, as `./db`
exports.

A role that may not make the log goes on where it may read one, and says so; where it may not read
one either, the authority does not start, and says what to run. Each table's triggers are read all
the same: of a table that lacks them, as a migration that made it again leaves it, a role that may
not make them does not start, as no change of that table would reach a page. Run
`followDrizzle(schema).captureSql()` as the role that owns the tables after each migration then,
which is to be the role that made the log: no other role makes a trigger of the log's functions,
though it may make triggers on the table.

`./drizzle` is what `reactiveDb` is made of, for a host that opens its own connections, and D1. Its
database is `followedDb`'s ([A database of follows](#a-database-of-follows)), whose store is the
follow's own:

```ts
import { followDrizzle, followedDb } from '@arkorlab/reactive-state/drizzle';
// src/db.ts, by hand
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

import * as schema from '@/schema';

export const follow = followDrizzle(schema);
export const pg = await PGlite.create('.data/pglite');
export const orm = drizzle({ client: follow.client(pg), schema });
export const db = followedDb(follow);
```

```ts
// The host, after the application's migrations: the log and its triggers. The store is the
// follow's, which reads the log through `pg`, the PGlite `follow.client` was given.
for (const statement of follow.captureSql()) await pg.query(statement);
const authority = await startAuthority(application);
await pg.listen(follow.channel, () => void authority.engine.poke());
```

- **What a render read.** `follow.client(pg)` is the PGlite Drizzle is given. Before a render's
  statement runs, its plan — `EXPLAIN (GENERIC_PLAN, VERBOSE, FORMAT JSON)` of the statement as a
  cursor's, `DECLARE … CURSOR FOR`, of no values, so that no value of the first render's folds
  away a table a later one reads, asked once per statement text and kept for the connection, the
  1,024 texts asked most lately — names every table it scans: a join's, a subquery's, a CTE's,
  those a view reads in its place. A cursor is declared of one query alone: PostgreSQL itself
  refuses, as it reads the text, a statement that is no query, `SELECT … INTO`, which makes a
  table, and a data-modifying `WITH`. The text is first planned through `query`, which takes one
  statement alone and runs none, and waits its turn on the connection as every query does, with a
  null for each value: a value the database refuses is refused by the component's own query, where
  its code can catch it, and of what that plan is refused, what PostgreSQL refuses of a cursor's
  text (`42601`, `0A000`) is the render's. The render depends on the rows each scan of the plan
  reads, as its conditions name them (below), and on each table whole that a scan reads otherwise.
  In a render, a text PostgreSQL refuses as a cursor's, a text of more than one
  statement, a plan that writes or locks rows (`FOR UPDATE`, `FOR SHARE` and their kin, in a
  subquery too), any method of the connection but `query` and `transaction`, by a name or a symbol
  (`exec`, `sql`, the raw protocol, `listen`, `describeQuery`, `clone`), and a table of the plan
  that the schema does not hold are the render's faults, whatever its code does with them. In a
  connection's object-valued extension namespaces, nested methods are refused too (`live.query`),
  including a namespace or method captured before rendering; they retain their receiver outside
  a render. A root or namespace method returning its receiver, synchronously or in a promise,
  retains the guarded facade, including `valueOf`; ordinary query result objects retain their
  shape. A member read by its descriptor is guarded as one read by its name, but for one the
  connection fixed and may not write, of which a proxy may answer nothing else. Such a namespace
  exposes its original methods. A render must issue its reads through the followed client's
  `query`. To have the facade enforce the render guard on an extension's methods, install the
  namespace as a writable or configurable property of the connection. PGlite's own `waitReady`
  settles in a render. Any other promise or thenable a connection
  answers is refused, through the rejection its `await` handed it: what holds a promise says nothing
  of when it started, or whether the render started it, and a `then` of its own may start a statement.
  Namespace assignments and deletions outside renders update the original object, including
  serializers registered after an enum's OID is discovered. Configurable property definitions
  forward too; explicitly fixed definitions are configured on the original client before wrapping.
  Direct `set_config` calls are refused: a render changes no query context. Names of
  Unicode escapes and a string syntax the guard cannot resolve are refused conservatively.
  A direct reference to a temporary table's row type whose changes nothing counts — a staging
  table's — is refused, qualified (`pg_temp.staging`) or visible without its schema; an occurrence
  of its visible name is conservative. A database with a known string-body SQL function naming one
  refuses renders too, because PostgreSQL records no dependency on types mentioned only within that
  body; a log's own functions are not read for it, as a word of theirs (`keys`) names no type. Ordinary temporary staging tables remain usable outside renders without invalidating
  unrelated reads. A temporary relation whose changes the schema count follows, with an event
  trigger or by the digest alone, is no staging table: a temporary view, one of the name of a type
  of PostgreSQL's or of the application's, and one a domain, a range, a function or a composite
  type's attribute is of (a domain over it, a function's result) outside a log's own schema —
  once none is, it is one again, as the count of that drop reads the catalog anew. A staging
  table's column, constraint or rule leaves it a staging table, since a staging table's drop is
  counted of nothing; so does an object in a log's schema, this log's or another's that made its
  event triggers, which is a log's own place, whatever the count reads of it, and, to keep the first
  plan's catalog lean, a view of it.
  A render's statement reads no type or relation by text through PostgreSQL's own means for it,
  whatever the text says, as the check reads no literal's contents: `pg_input_is_valid`,
  `pg_input_error_info`, `to_regtype`, `to_regtypemod`, `to_regclass`, `to_regprocedure`,
  `to_regoperator` and the input functions `regtypein`, `regclassin`, `regprocedurein` and
  `regoperatorin` are refused, and so is a cast or a typed literal of `regtype`, `regclass`,
  `regprocedure` or `regoperator`, or of an array of them, of any operand, as one that reads no text
  cannot be told from one that does: `tableoid::regclass` too, whose `tableoid` a statement may read
  as it is.
  Function-style conversions (`regtype('x')`), a function that takes a name by a parameter of its own
  (`pg_relation_size('x')`, `has_table_privilege`, `table_to_xml`), a value bound to such a type
  (`paramTypes`), a domain over one, and such a text in a function's body are
  opaque to this check; so is a string-body function's utility statement
  (`CREATE TEMP TABLE z (a staging)`), a side effect of the function's, which the check of its
  body's reads does not parse.
  Explicit casts, typed literals and native SQL/JSON `RETURNING` clauses use built-in types, permanent scalar/domain/enum/explicit
  composite types, the followed schema's column or row types proven by the initial catalog, and
  the session's temporary domains, enums, ranges and composite types and the row types of such
  followed temporary relations, as `pg_temp`'s or by the schema's own name; unknown types are
  refused too. That includes a new unqualified
  temporary row type created after the catalog was read. Function-style conversions share the
  syntax of opaque function calls and remain outside this contract, as hidden function reads do.
  A temporary row type shadowing a known built-in is counted by the background schema tracking.
  Typed-literal admission checks every expression position, including simple `CASE`, `TRIM` and
  `OVERLAY`. The same catalog response carries PostgreSQL's keyword classes: a keyword that can
  name a type (`like`) is exempt only in a proved operator context, and never where a schema
  qualifies it (`pg_temp.between '(1)'` is a typed literal). A column named by a keyword is a proved
  operand after a dot, or bare unless its word is syntax where it stands: PostgreSQL's grammar puts
  a closed set of words directly before an expression (`by`, `first`, `rows`, `value`, `zone` and
  thirteen others), and such an operand is refused conservatively; quote it to make its role
  explicit.
  The closing parenthesis of `DISTINCT ON (…)`, `OPERATOR(…)` or `RETURNING WITH (…)` proves no
  operand.
  A Unicode string's `UESCAPE` clause after the literal is syntax (`U&'d!0061t' UESCAPE '!'`), as
  are `FETCH FIRST` and `FETCH NEXT` before a literal row count, and a window frame's `ROWS`, `RANGE`
  or `GROUPS` before a bound that runs to `PRECEDING`, at the start of a window's parentheses — of
  a call's `OVER (` or a `WINDOW` clause's `AS (`, which `over(` of a function of that name is not —
  or after its `ORDER BY`. A call's shape before a literal is a type with its modifiers, checked as
  any other (`numeric(3) '1'`, `foo(3) '1'`), and so is `XMLSERIALIZE`'s `AS` type.
  Scalar `JSON_EXISTS`, `JSON_QUERY` and `JSON_VALUE` admit `PASSING` after a proved path value;
  so does `XMLEXISTS`, with its `BY REF` or `BY VALUE`.
  `JSON_TABLE`, `XMLTABLE` and FROM-function record column type definitions (`AS x(v text)`,
  `AS (v text)`, including `ROWS FROM`) are refused even for built-in column types: their type
  clauses are not yet proven by this admission lexer. A `PATH` word alone grants no exemption.
  In a
  transaction, what Drizzle runs of the transaction's own, in the whole forms it writes them — its
  options (`set transaction read only`) and its savepoints, by which it nests one — reads nothing,
  and runs unplanned; a setting of the session's (`set transaction.name = …`) is planned, and
  refused. Outside a render — an
  operation, the host, and what an operation's code runs after it settled — the connection is
  PGlite as it was, and asks no plan; an operation's statements that may write are told to the
  authority as they go ([Running a server operation](#running-a-server-operation)).
- **Observed query context.** Through the followed client, `SET`, `RESET`, `DISCARD` and direct
  `set_config` calls outside renders — in an unquoted channel of `listen` or `unlisten` too, which
  PGlite writes into its statement as it is — invalidate plans before and after the call, including a
  failed call or one whose transaction rolls back; `SET TRANSACTION`, whose options no plan reads,
  does not. A shared context count enters every background
  log response, so a setting changed and changed back before the next schema digest still
  invalidates views. Transaction completion also counts the restoration of observed LOCAL
  settings. These checks add no SQL call. Context changes through the raw client or hidden
  within an application's function body remain unsupported; give renders the followed client.
- **Which rows.** Each table's keys are its columns of a primary key, a unique constraint, a foreign
  key or an index, and its boolean and enum columns, of the types `text`, `varchar`, the whole
  numbers, `boolean`, `uuid` and an enum's; each is declared a text field of the table,
  `k_<column>`, of names `\w{1,62}` alone. A scan of a sequence, an index or a bitmap (`Seq Scan`,
  `Index Scan`, `Index Only Scan`, `Bitmap Heap Scan`) reads the rows its `Filter`, `Index Cond`
  and `Recheck Cond` hold: of each term their top-level `AND` joins that names a key of the scan's
  own relation equal to a parameter of the statement or to a constant — or to one of a list,
  `= ANY (ARRAY[…])`, of 32 queries at most, or a boolean key alone, `NOT` it or not — the render
  depends on the rows of the key's value, as PostgreSQL writes it as text: a whole number in
  decimal, a boolean as `true` or `false`, a UUID in lower case, text as it is. Conditions
  PostgreSQL derives across a join are followed too (`members.project_id = $2` of
  `tasks.project_id = $2`). Every other term — an `OR`, a range, `IS NULL`, a function, a
  `COLLATE`, a column of another relation, a subquery's value, a cast but a text or varchar
  column's to `text` (an enum's is the application's to define, and any collation may compare
  it), a constant of a type other than the key's own or its kind's (`'p1'::ci_text`, a domain's)
  or of a backslash, which PostgreSQL writes doubled with `standard_conforming_strings` off — and
  every value whose text could be another (a `NULL`, a number past those a JavaScript number holds
  that is no `bigint`, `' 5'`, `0x1F`, a lone surrogate, a text parameter of more than 63 bytes,
  which a parameter PostgreSQL reads as a `name` keeps no more of) is left out, and the render
  depends on more rows than it read, never on fewer. The catalog, asked with the connection's first
  plan, keeps the keys whose type is the one the schema says, of a deterministic collation, of a
  table no policy hides rows of, which is no partition — and no text key at all in a database that
  holds a collation that finds two texts equal (`deterministic = false`), which a `COLLATE` may
  compare any column by though the plan writes the comparison as the column's own
  (`(users.email)::text = $1`, an index's `users.email = $1`, a condition pushed into a branch of
  a `UNION`); nor a key of an enum named as one of PostgreSQL's types (`app.text`); nor a text
  key of a database of another encoding than UTF-8, whose bytes of a text are not those a read's
  digest is of; nor any condition in a database where a view or a SQL function names a table's
  columns otherwise (`FROM projects AS p(code, id)`), whose plan writes a column by the name given
  it — as the tree PostgreSQL keeps of a view's rule or of a body of the standard's says (a table's
  entry of an alias that names its columns, not a view's, whose own tables a plan names as they
  are), or as the text of another SQL function's body
  reads: a statement
  that reads a table with
  row-level security on reads every table whole — the policy's own scans are of the role that
  planned it — and so do all of PostgreSQL before 17, which writes a subquery's value as a
  parameter of its own, and a database where the application has an `=` of a type a key may be,
  which the search path may resolve before PostgreSQL's own. A constant of an enum written with
  its schema (`'x'::app.status`) is followed only where both its type's name and schema match the
  key's catalog type; another schema's enum of the same name is left out.
  Every statement reads a table of the store besides, `reactive_state_schema_<store>`
  (`reactive_state_schema_sql`; of a store's name of more than 40 characters, a digest of it,
  `reactive_state_schema__<16 hex digits>`) — the database of the follow declares it beside the
  schema's tables; no schema of `followDrizzle`'s may export a table of that name — which no row is
  of: a change of the schema renders a statement whose plan PostgreSQL folded to no table at all
  again too.
- **What a plan does not say.** A plan names what a statement scans, not what its functions do:
  a table a function's body reads is not followed, and a function that writes (`nextval`,
  a PL/pgSQL body) writes in a render unrefused. A function declared `IMMUTABLE`
  and called of constants is folded into the plan as its value, which the plan kept for the
  statement's text holds after: one so declared whose value is not — of a setting
  (`current_setting`) or a table — is followed by the value it first gave, as PostgreSQL's own
  cached plans reuse it; declare it `STABLE`. So is a special value of a date or a time, read as
  the plan is asked (`'today'::date`, `'now'::timestamptz`), whose statement is one of the
  database's clock besides (below): write `CURRENT_DATE` or `now()`, which PostgreSQL computes as
  the statement runs. A render's SQL reads; what writes is
  an operation's. In a transaction, a statement whose plan of nulls PostgreSQL refuses — a function
  folded of a null it refuses, `array_fill(0, ARRAY[$1])` — aborts the transaction as it is checked,
  though its own values would have been taken, and fails the render with PostgreSQL's reason. A
  query whose options bind its
  values otherwise than the plan types them (PGlite's `paramTypes`, `serializers`) follows none of
  its conditions on them, nor does a value the connection's own serializers
  (`PGlite.create({ serializers })`) send as other text than PGlite's would. A serializer is asked
  that text before PGlite asks it again as it binds the value, and the two answers are taken for
  one: a serializer the application gives answers the same text of the same value each time it is
  called, and changes nothing as it is. One that answers otherwise from one call to the next (a
  count of its calls, a clock) is not followed, and nothing looks for one. A statement that
  names a table's columns otherwise (`FROM users AS u(email, id)`), whose plan writes a column by
  the name the statement gave it, follows none of its conditions: a list after a table's name and
  an alias of it, in a `FROM` list or a `USING` one, read of the text as PostgreSQL lexes it in the session's
  `standard_conforming_strings`, and a text that cannot be read so taken for one. Of the plans a
  render asks at once, one carries the catalog's statement; another of the same connection or
  transaction awaits that answer before admission, and where the plan that carried the statement
  failed, carries it itself: no plan is admitted or kept where the catalog is not known. An active
  transaction never waits for a main
  connection's catalog that its own mutex may block: it can carry the metadata in its existing
  plan batch too. A statement planned across an observed context change is planned again, with
  the catalog asked anew, rather than admitted with stale metadata — up to three times, as a host's
  change moves the context before and after it runs; then it fails the render. A statement's plan is kept for
  its text while the schema stays as it was, as a store of the log's namespace reads it — of the
  same `followDrizzle` as the client or of another of the schema. `captureSql()` makes two event triggers, of each command
  that made or changed an object (`ddl_command_end`) and of each that dropped one (`sql_drop`),
  that append a row to the log's `ddl` table — as the role that made them, in no row a writer's
  trigger takes, and failing no command of any fault of their own — which the store counts with
  each page of the log, of the rows that committed; they fire in every session, a replica's
  (`session_replication_role`) too (`ENABLE ALWAYS`). The lock on `ddl` is a command's as any lock
  is: only a migration of the log, an operator or a vacuum's truncation holds one in its way, and
  the session's `lock_timeout`, a deadlock or a cancel fails the command as it waits, which leaves
  nothing to count but what a command of several transactions committed before it: a
  `DROP INDEX CONCURRENTLY` runs again, and a `DETACH PARTITION … CONCURRENTLY` left pending, which
  the digest tells of, ends by its `FINALIZE`. A grant, a comment, a security label, a default
  privilege, a trigger made or
  altered, a refreshed view, an index made or built again (a plan asked before a unique one was
  made reads more, never less), a command that changed nothing
  (`CREATE … IF NOT EXISTS` of one there is, `DROP … IF EXISTS` of none), and a command of the
  log's own, or of the functions of another namespace's log in the database that made its event
  triggers, are not counted; nor is one of temporary objects, unless of one a statement may read
  in place of the application's or beside it — a temporary view, a temporary table or sequence of a
  name of the application's relations, or a temporary type of a name of its types (a temporary
  table's row type too), which a statement's name of it resolves to first, or a table that inherits
  from the application's, after which each change of the session's temporary relations is
  counted — or a temporary object a statement names as `pg_temp`'s, after which none is — a type, a
  domain, an enum, a composite type and its attributes, a function, an operator, a collation, a
  text search object, an operator class or family, a conversion, and a temporary table one of them
  is of — of its row type or its array, or of a table that inherits from it (a domain over its row
  type, a function's result) — but not a temporary table's
  constraint, statistics or row type of its own; an index dropped or altered is. A temporary
  relation's own row-type dependencies are checked directly; its descendants are walked only
  where PostgreSQL says it has, or once had, children (`pg_class.relhassubclass`). A read of the log takes a digest of the
  application's schema besides — what the catalog defines of each relation but an index (its
  owner, its options, a view's `security_invoker` among them) and its schema's name, column (its `NOT NULL`
  too), constraint (a domain's too), unique index, inheritance (a temporary table's too, and a detach left pending), default and generated
  expression, rule, function, aggregate, type, enum label, operator, operator class and family,
  collation, cast, text search configuration and dictionary, and policy; of each relation of the
  session's temporary schema a statement may read in place of the application's — a temporary
  view, and a temporary table or sequence of a name of the application's — the whole of what the
  catalog records of it and of each of its columns (its rows of `pg_class` and `pg_attribute`, and
  of `pg_rewrite` a view's rule): its owner, its options (a temporary view's `security_invoker`
  too), its row security, a column renamed (`ALTER VIEW … RENAME COLUMN` renames one in no rule),
  and a right granted of it or of a column of it to any role, whether that role reads or not — but
  what its own upkeep moves: its size and statistics, the file its rows are in, the horizons a
  vacuum froze it to, what PostgreSQL says it has or once had (an index, a rule, a trigger, a
  child: flags a `VACUUM` or an `ANALYZE` clears late), and the value a column added with a default
  gives the rows that were there, which a rewrite clears — so that a write of its rows, a `VACUUM`,
  an `ANALYZE` or a truncation of it changes nothing of the digest; of such a table, each unique
  index and each table that inherits from it besides, as of the application's, where an index that
  is not unique and a trigger are of none;
  each of its types but a table's row type and an array of which nothing a statement names is,
  and each of its functions, operators, collations and
  text search objects, each by the whole of its row, a function's and a type's owner and the rights
  granted of it to any role among them; of the role the session reads as and the one it logged in
  as, by name (`current_user`, `session_user`, which a policy may name); of the `search_path`, the schemas it
  resolves to, `row_security`, and the settings whose values a plan folds into a constant
  (`extra_float_digits`, `bytea_output`, and `DateStyle`, `TimeZone`, `timezone_abbreviations`,
  `IntervalStyle` and `array_nulls`, by which a date's, a time's, an interval's or an array's text
  is read) or reads by (`transform_null_equals`); of the file each
  followed table's rows are in, which a rewrite of a column's rows of its own type makes anew (a
  truncation, `VACUUM FULL` and `CLUSTER` too, which render everything again); and of what the
  roles a statement reads as may read and run of them — the store's role, and the owner of each
  view of the application's and of the session's temporary schema, whose rights and policies a
  view that is no `security_invoker` reads its tables by — each of those roles by the whole of its
  row (`pg_roles`: `BYPASSRLS` and every other attribute, a connection limit too, but its password,
  which is masked there), and by each role it is a member of, at any depth: its name, whether
  the reader has its rights, and by whom and with which options (`ADMIN`, `INHERIT`, `SET`) the
  membership was granted (`pg_auth_members`), which a policy's `TO` and `pg_has_role` ask of — a
  role renamed to the name a policy asks of is another role — and a superuser by none, as it is a
  member of every role; but not a grant of a table or a function of the application's to another
  role, nor a role the readers are no member of, made, renamed or granted; a column's own rights,
  granted to any role; not statistics — read again once a second at most. What a result depends on
  that none of those rows holds, the digest tells nothing of: what a `SECURITY DEFINER` function
  reads, and the rights of its owner (a plan names no table a function's body reads); a role that
  reads nothing, which a policy may ask of by a value (`pg_has_role(owner_name, 'admins',
  'member')`); a setting of the session that a policy, a view or a function reads
  (`current_setting('app.user')`), a change of which through the followed client is counted apart
  (Observed query context, above); the rows of a materialized view, which a refresh changes and no
  entry of the log tells of; the clock; and a relation of the session's temporary schema of no name
  of the application's, which a statement names as `pg_temp`'s. The digest and the search path are
  of the session the store reads through, and its role: give it a client of its own, of the role
  the application renders as, not a pool the application's sessions share. The event triggers are
  the database's: a dump holds them, which a role that is no superuser restores not. Once either is
  another — a table altered, a view or a function defined again (one PostgreSQL inlines or folds
  into a plan), an enum's label renamed, a schema renamed, a unique index a plan left a join out by
  dropped, a role granted — or the store reads them first, the authority renders again whatever
  read the store's tables, as for a log begun anew, and asks every plan again; a plan asked as it
  changed reads its tables whole, and a plan that names a temporary table is a fault of the
  render's. Where the host's role may not make an event trigger (it needs a superuser), or does not
  own both the log's schema and its `ddl` table (a role that made them first would own what the
  triggers write), the digest alone tells, and a change made and made back within its second goes
  unseen; a write within the second after a change is followed by the plans of before until the
  digest tells of it, a second at most, when whatever read the store's tables renders again; so
  is one after `DISCARD TEMP` or `DISCARD ALL` on every host, which fires no event trigger. Making a unique index renders everything again on every host, as the digest holds it. Unseen on
  every host are a role's right granted and taken back within its second, a session's setting
  set and set back within its second (`SET search_path`, `SET ROLE`), and a change of the schema
  made and made back within its second in a session that turned event triggers off
  (`SET event_triggers = off`, a superuser's). A session that sets its role between renders (`SET ROLE`) renders everything again
  as the digest is read under another. What the
  application queries through anything but `follow.client(pg)` — `pg` itself, Drizzle's
  query cache, which answers without a query — is not followed: give a component the Drizzle of
  `follow.client(pg)` alone.
- **The database's clock and chance.** A statement that reads PostgreSQL's own clock or chance
  answers otherwise with no commit of a row it read. A read missed is a page that stays as it was,
  and a read noted without need costs a render's sharing: so each rule that takes a statement for
  no such read holds only where it is certain, and any doubt is a read. It is told as its plan is
  (`clock-plans.ts`), of the expressions the plan writes back — a view's body and an inlined SQL
  function's too, each call by the function PostgreSQL resolved, quoted or qualified — and of the
  statement's words, which hold what no node of a plan writes: a `LIMIT`, an `OFFSET`, a `VALUES`
  list. It is one where it calls a function the catalog holds `VOLATILE` — `clock_timestamp()`,
  `timeofday()`, `random()`, `gen_random_uuid()`, `nextval()`, and an application's own function
  of no volatility declared, PostgreSQL's default: declare one `STABLE` whose answer is of its
  arguments and the tables alone, and an aggregate whose transition, final or other support
  function is one, though PostgreSQL holds the aggregate itself `IMMUTABLE` — or `now()`, `transaction_timestamp()`,
  `statement_timestamp()`, `pg_conf_load_time()`, `pg_postmaster_start_time()`, or `age(x)` of one
  argument; where it names `CURRENT_DATE`, `CURRENT_TIME`, `CURRENT_TIMESTAMP`, `LOCALTIME` or
  `LOCALTIMESTAMP`; where a string of it or of its plan names `now`, `today`, `tomorrow` or
  `yesterday` as a word (PostgreSQL reads a date's punctuation as a space, `'now()'` as `'now'`):
  no rule tells for certain that such a text stayed a text, as PostgreSQL may have read it as a
  date as it parsed the statement and folded that into a number or a truth
  (`extract(year FROM 'today'::date)`), or a view's body may hold the same text; and where it
  converts to a type that may read the clock — a date, a time, a range, a domain, a composite, any
  but a text, a number, a truth, JSON or an interval — what is computed (`('to' || 'day')::date`,
  whose plan writes `('today'::cstring)::date`, read as it runs): a conversion of a constant, a
  value bound or a column is none of its own (`clock-casts.ts`). A node of the plan that samples its
  table (`TABLESAMPLE`, of the statement or of a view) reads chance, of a seed (`REPEATABLE`) too: a
  seeded sample picks rows by their place in the table, which `VACUUM FULL` and `CLUSTER` move with
  no commit. A run of a statement is one besides where a text of a value it is run with — each text
  an array holds, an object's JSON — names such a word anywhere (`' NOW '`, `'tomorrow 10:00'`,
  `'{"now"}'`, `'[now,infinity)'`, `['now']`, as `` sql`${'now'}::timestamptz` `` or
  `lt(tasks.due, 'now')` bind it), checked of each run, of a plan kept too. `epoch`, `infinity`,
  `-infinity` and `allballs` are dates of their own, of no clock; `AT TIME ZONE` reads the session's
  zone, a setting, not the clock; `to_timestamp(1700000000)` and `make_date(2020, 1, 1)` are of
  their arguments alone (`IMMUTABLE`). Noted without need: a string or a value bound to a text
  column that names such a word (`title <> 'today'`, `eq(tasks.title, 'back now')`), as no plan
  says of what type a parameter is; a conversion of what is computed to such a type that reads no
  clock (`(CASE … END)::date`); and a name of PostgreSQL's keywords of the clock used as an alias or
  a column's name (`title AS current_date`, `tasks.current_date`). Each render that runs one, of a
  plan kept too, notes it: a render every visitor shares is the request's, rendered again for each
  request once the memo lets it go, as one whose code reads the clock is; a session's render is
  timed by `a statement that reads the database's own clock or chance`, of no text of the statement
  (`timed` of [What the authority says of what it follows](#what-the-authority-says-of-what-it-follows)).
  A function declared `STABLE` or `IMMUTABLE` is taken at its word, whatever its body reads
  (above). Not seen: a view's or a function's own `LIMIT`, `OFFSET` or `VALUES` list of the clock or
  chance, which neither the plan nor the statement's words write (`CREATE VIEW … LIMIT (random() *
  2)::int`); a special value inside an inlined function's body; a column's stored text that names
  such a word, converted to a date as the statement runs; and a session's or a transaction's own
  state (`current_setting()`, `txid_current()`, `pg_backend_pid()`), which is no clock nor chance.
- **What the client reads as it runs.** PGlite's runtime reads the clock as its backend runs each
  statement, and a `pg.Pool` reads chance as it signs a connection in (SCRAM's nonce): the client's
  own, which no render's answer holds. The framework's client sends a render's statements, their
  plans, and a pool's checkouts in an async context of their own, in which the watch of what a
  render reads untracked (`watchUntracked`) notes nothing: a session's render over PGlite is not
  timed of it, nor is a render every visitor shares the request's. The render's own code is noted
  as ever, what the client calls of it too, as the render's: a transaction's body, a statement's
  `onNotice`, `parsers` and `serializers`, its `types.getTypeParser` and the parser it answers
  (one level: a function such a parser answers is not followed); a column's default runs before the
  statement goes. So
  is another render's code that runs while a statement waits its turn, and a statement the code
  sends its PGlite past `follow.client(pg)`. What the client was given beforehand runs as its
  own: a type's parser of `PGlite.create({ parsers })` or of `pg.types`, a pool's listeners. So does
  code a statement hands the client another way than those named — a value's own `toPostgres`, a
  parser attached to a list of types — which a component's query does not write: a known limit,
  not followed. What a statement reads of PostgreSQL's own clock or chance (`now()`) is the
  statement's, told of its plan and its words, of PGlite as of a server (above).
- **The log.** `follow.captureSql()` makes `reactive_state.changes`, its head, and statement-level
  triggers on each table of the schema, named by the namespace (`reactive_state_insert`), so that
  the logs of two namespaces follow one table each — a trigger of the application's of such a name
  is replaced, so a namespace is one of the log's own, and a name PostgreSQL holds unquoted
  (lower-case letters, digits and `_`), as a host's `LISTEN` writes its channel — no schema
  PostgreSQL keeps for itself, of any name of `pg_` (`pg_catalog`, `pg_toast`, a session's
  temporary `pg_temp`), which a server's `CREATE SCHEMA` refuses, or `information_schema`: a log in
  a temporary schema goes with its session, and no other session sees it. Nor is it the
  application's own — `public`, or the schema of a followed table — whose objects the schema's
  count would take for the log's: a change of them would render nothing again. `followDrizzle`
  refuses a followed table of the log's schema before any statement is made, of `reactive_state`
  where no namespace is given as of one that is. Each statement may
  run each time the host starts, after migrations that may have made a table again, and must run
  again after this package is upgraded, before the store reads the log or `follow.prune` prunes
  it: a log made before reads of columns and functions it has not. A missing row-image column or
  schema-count helper in the store's own SQL reports that `follow.captureSql()` must run again,
  with PostgreSQL's original error as its cause; unrelated query errors keep their meaning.
  A writer's role needs no right of the log: what the triggers run, as all that writes the log, runs
  as the role that made it, and no other role may call what holds an entry, or attach a function of
  the log's triggers to a table of its own, whose rows' entries would reach the log: `captureSql()`
  takes the execution of the functions that write the log (`capture_inserted`, `capture_updated`,
  `capture_deleted`, `capture_all`, `settle`, `hold`, `note`, `image_sql`) from every role but the
  one that made it — from `PUBLIC`, from a role that one's default privileges name for functions
  (`ALTER DEFAULT PRIVILEGES … GRANT EXECUTE ON FUNCTIONS TO app`), and from one granted it since,
  with what that one granted on — in the statement that makes them, each time it runs. A superuser
  and a member of that role keep it, as they hold its rights. The right is asked as a trigger is
  made, not as it fires: a writer writes on, and a trigger another role attached before fires on
  until it is dropped. So `captureSql()` is run by the role that made the log, which makes the
  triggers of the followed tables: another role's run of the log's statement is refused whole
  (`must be owner of function`, of the first function it would replace, or the first right it
  lacks), and its run of a table's statement makes no trigger the table lacks, though it may make
  triggers on the table (`permission denied for function reactive_state.capture_inserted`). A statement
  that changed rows appends an entry of each row it changed — of an update, each row it took out
  and each it put in, counted apart: a move across partitions that a trigger of the partition skips
  puts in none — holding its keys' values as text, which renders again what depends on rows of those
  values; one that changed more than 100 rows, or of a table of no keys, appends one entry naming
  the table alone, as a `TRUNCATE` does, which renders again whatever read the table; a statement
  that changed none appends none. A read of the log further behind its head than a turn of the
  authority's reads reaches (10 pages of 200 entries) reads the tables those entries changed
  instead, each as of a `TRUNCATE`, so that one turn — the read an operation's answer waits for —
  reaches the head; of more tables than a page holds, or of more than ten turns' entries, whose
  read would hold PGlite's one connection, whatever read the store's tables is rendered again. A commit of the log's rows names one record of each table it changed, not one of each
  entry. An entry written by triggers of before — of no row, or whose row
  lacks a key the table has now — names its table alone. A transaction's entries are written as it commits, numbered from a
  sequence under a lock its commit lets go of: writers of followed tables commit in the order of
  their numbers, so a follower that read an entry has read every one before it. A transaction's
  entries notify `follow.channel`, `reactive_state_changes`, once, as it commits. A row's keys are read alone, each as its type's output writes it — by no cast the
  application may define, a boolean as `true` or `false` — by a statement the trigger writes of
  them: a long column of the row is not read. The log keeps each as the SHA-256 of that text, in
  hex, and a read's condition is of the same digest: the log holds no key's value (a token, an
  e-mail) that a role that may read the log could not read of its table. Each function a writer
  runs of the log's holds its search path (`pg_catalog, pg_temp`): a function of another role's
  on the writer's path runs not in its place. The triggers fire as PostgreSQL makes them: of no
  session of `session_replication_role = replica` (a restore's), whose writes are not logged; a
  logical subscription's apply fires no statement trigger at all.
  `follow.prune(pg, before)` discards older entries; the head keeps the last of them, and the
  schema's changes counted before `before` are folded into one row of their sum. The store reads
  that count, and the prune discards and folds, by functions of the role that made the log
  (`ddl_count`, `prune`, `fold_ddl`, with `next_number` and `catch_up` below), which `captureSql()`
  grants to all though the database's default privileges keep functions from them: a store's role
  needs `USAGE` of the log's schema and `SELECT` on its entries and head alone, and a publication of
  all tables deletes the rows of `ddl` and `marks` by their whole (`REPLICA IDENTITY FULL`). A log of
  a head of before, which counted its entries, goes on from that count once `captureSql()` runs, in
  a new epoch, and the rights granted on its tables stay; those granted of the functions that write
  it do not (above). An object of
  the application's in the log's schema — a view, a table, a type, a function — is counted and in
  the digest as any other's, though a render reads none of its tables: a statement that does is
  refused, as one of a table nothing follows. The log's own objects — its tables, their primary
  keys and row types, its functions, each known by its kind and, of a function, its arguments —
  which `captureSql()` makes anew as each host starts, are not counted.
- **A host's start.** `captureSql()` answers one statement of the log and one of each table, which
  a host runs by itself, in order, each time it starts, after the application's migrations. A
  statement takes no lock of a followed table whose triggers stand as they should, so a start waits
  for no open transaction. A trigger that stands otherwise — missing, turned off, or of another
  definition — is made again, which waits for each open transaction that wrote its table and holds
  its writers meanwhile, of that table alone: run them in one transaction, and a start holds each
  table's lock until the last. Two hosts that start at once wait for each other, a statement at a
  time, on an advisory lock of the database, so a start with nothing to make may wait on another's.
- **Writers.** No statement of a writer reads the log or takes a row of it. A transaction holds its
  entries in a setting of its own (`reactive_state.held`), and its first leaves a row in `marks`,
  whose deferred trigger writes them as it commits, after the application's deferred constraints.
  So writers of followed tables wait on one another for that commit alone, and none fails to
  serialize on the log, under `REPEATABLE READ` or `SERIALIZABLE` too. A transaction holds 256 KiB of
  entries at most; past them, a statement's entries become one naming its table, once a transaction.
  A savepoint rolled back takes back what it held, as it takes back its rows. What that costs:
  - The lock spans the commit's flush to disk: followed writes commit one after another, and how
    long a commit takes bounds how many a second there are.
  - What failed at a statement may fail at `COMMIT`: the lock's wait past `lock_timeout` (`55P03`) or
    `statement_timeout`, or a deadlock (`40P01`).
  - A commit that fails once it was numbered leaves a gap of the numbers, which a follower reads
    past. Just before the first entry kept, it reads as entries let go of, which renders again more
    than it need.
  - A subscription copies no sequence. A read of the log that finds the sequence behind it moves it
    past the log, in a new epoch, so a switchover to a subscriber renders everything again once,
    and a write before that read may fail at `COMMIT` on a number an entry holds. Run `captureSql()`
    before writes resume, which does the same.
  - `SET CONSTRAINTS ALL IMMEDIATE` numbers at each statement from then on, and holds the lock from
    the first until the commit, every other writer's commit behind it.
  - `RESET ALL` in a transaction takes what it held, of which no entry can tell: the log's epoch
    changes, which renders again whatever read it.
  - `SET TRANSACTION READ ONLY` after a write fails the transaction at `COMMIT`, as the log writes
    there.
  - A transaction that wrote a followed table cannot be prepared, as `NOTIFY` refuses
    `PREPARE TRANSACTION`.
- **A server of many sessions, by hand.** `reactiveDb` does all of this. `follow.client` takes a
  `pg.Pool` as it takes a PGlite, and `drizzle-orm/node-postgres` is given what it answers:

  ```ts
  import { drizzle } from 'drizzle-orm/node-postgres';
  import { Client, Pool } from 'pg';

  const config = { connectionString: process.env['DATABASE_URL'] };
  // A read of the log that stalls is given up on at the authority's call timeout, but holds its
  // connection until the server answers: a `query_timeout` gives the connection back.
  export const pool = new Pool({ ...config, query_timeout: 5_000 });
  export const orm = drizzle({ client: follow.client(pool), schema });
  export const db = followedDb(follow);

  // The host, after the application's migrations: the log, and what wakes the authority. The
  // store is the follow's, which reads the log through the pool, as a render does.
  for (const statement of follow.captureSql()) await pool.query(statement);
  const authority = await startAuthority(application);
  const listening = new Client(config);
  await listening.connect();
  listening.on('notification', () => void authority.engine.poke());
  await listening.query(`LISTEN ${follow.channel}`);
  ```

  - A `pg.Client` is refused of `follow.client`: Drizzle opens a transaction on the connection it is
    given, and on one session a concurrent render would read what that transaction has not
    committed. A pool gives each transaction a connection of its own.
  - Every connection of the pool must be alike: one role, one search path, one set of settings, no
    temporary objects. A plan is kept for the pool and read on any of them. Give a setting as a
    connection opens (`options`, `pool.on('connect', …)`). A statement on the pool that changes one
    — `SET`, `RESET`, `DISCARD`, `set_config` — is refused outside a render, as it would change one
    connection of many. The pool also refuses a statement that leaves a transaction open. The
    `END` closing a SQL function or procedure's `BEGIN ATOMIC` body leaves the surrounding
    transaction open until a transaction command ends it. Declaring the routine stores its body and parameter defaults.
    This also holds for declarations inside a PL/pgSQL `DO` block. A setting in a SQL `RETURN`
    expression or atomic body takes effect when the routine runs. Check out a connection to use
    transaction-local settings (`SET LOCAL`, `set_config(…, true)`).
    Renders through it resume after the transaction ends. A local setting issued while idle is
    discarded even if the next transaction has already been queued. Changing a session setting prevents
    further renders through that checkout and closes the connection on release.
  - The follow's store reads the log through the pool `follow.client` was given, under the pool's
    role: the schema's digest says what that role may read and what its session is, which a plan
    of the pool's connections relies on. `reactiveDb` reads it on a pool of one connection of its
    own.
  - `LISTEN` holds a connection of its own, which a pool would give back and another use.
  - Listen for `error` on the pool and on each client: `pg` throws one no listener hears at the
    process.
  - A render's `query` takes a text or an object, and is awaited: a callback, a submittable and a
    statement of no text are faults, as is any method but `query`, `connect` and a checked-out
    connection's `release`. A connection a render checks out reads as the render does, Drizzle's
    transactions on it too, and each runs what a transaction runs of its own, unplanned.
  - A statement's plan is checked by the extended protocol whatever its values, so that a text of
    several statements is refused before any of it runs: `pg` sends a text of no values by the simple
    protocol, which would run them.
  - A render holds a connection for each statement, and a transaction's for all of them. A render
    that holds one and asks the pool for another waits for it, as any code of `pg` does.
  - A render that settles while its transaction runs on, of a sibling that failed, leaves the
    transaction to end: what opens and ends one runs though the render settled, and Drizzle's
    `rollback` ends it. A connection given back in a transaction, by any code, is closed, as the
    next to take it would write into what no one will commit. `pg`'s own `getTransactionStatus` says
    which, so `pg` is a peer of this version. A client-side `query_timeout` can answer while the
    server is still executing. That checkout refuses subsequent render queries and is discarded
    when released.
  - The pool refuses a `DO` block that changes a setting, builds SQL with `EXECUTE`, or has a body
    the guard cannot read. It reads dollar-quoted bodies in the default language, PL/pgSQL, or
    when the statement explicitly selects that language. Other languages are treated as unreadable.
    Tables and columns named `execute` may be used in ordinary SQL inside
    the block. When the server's string syntax is unknown, ordinary quoted strings
    must end in the same place with either setting of `standard_conforming_strings`.

- **Operations.** A server operation writes with the application's Drizzle, in its own transaction
  if it wants one, at most once however often it is sent: its record is made before its first
  statement that may write ([Running a server operation](#running-a-server-operation)). Once an
  operation's code has run, though it failed, or once an operation is
  answered again by its id, the authority reads its stores' logs before it answers — for a second
  at most, then the read goes on behind the answer, and a read that fails is logged — so the page
  the answer renders again shows the operation's writes. A refusal before the code runs, of the
  session or a reused id, is answered at once.
- **What is not here.** A condition on a column that is no key, and every term above that is left
  out, renders the read again for each change of the rows its other conditions name, or of its
  table. `db` reads none of these tables — the application's Drizzle does — and a state binds a
  row of one by [`where`](#binding-a-row). A scan of a partitioned table, a
  partition, or a table inheriting from another is refused, including where the schema exports it:
  a statement targeting its parent does not fire that child's statement triggers. A plan of a
  partitioned table names its partitions, and one of a table others inherit from names them too,
  so a render that reads either is refused whichever of the tables the schema exports: as a table
  of a hierarchy where it exports what the plan names, and as a table nothing follows where it
  does not — exporting that partition or child gets the first refusal, so read such a table
  outside the render. The catalog says which followed tables these are whether or not it follows
  any condition (on a PostgreSQL before 17 too). The rows of a table others inherit from, read
  alone (`FROM ONLY parent`), are followed as any table's: a write to a child, none of whose rows
  such a read holds, does not render it again. A write through a partitioned table the schema
  exports is logged as that table's, though no render reads it. Tables the
  schema does not export are not followed either. A schema whose columns
  Drizzle names of their keys by its `casing` option, of no name given them, has no key the
  database holds by those names: its tables are followed whole. The first plan of a connection,
  and the first after each change of the schema, carries the catalog's statement — every view's
  definition and every SQL function's body among it — in the same exchange: no round trip more,
  but milliseconds more of the database's as views and functions grow (about 2 ms of the trees
  of a PGlite of no view of its own). The authority's own
  state stays in Node's SQLite: the
  PostgreSQL authority stores its tables itself, and is a separate model.

### Binding a row

A state binds one column of one row of a table of a Drizzle schema, in PostgreSQL, PGlite or D1
([below](#drizzle-tables-in-d1)). What its setter sets shows at once, and the authority writes the
row. From `fixtures/next-reactive-drizzle`:

```tsx
export default async function TaskTitle({ projectId, taskId }: Props) {
  await requireRole(projectId, 'editor');
  const row = db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
  const [title, setTitle] = useReactiveState(row.title);
  return <input value={title} onChange={(event) => setTitle(event.currentTarget.value)} />;
}
```

- **The condition.** `where` takes `eq(column, value)`, alone or under `and`, of the table's own
  columns, whose columns hold a primary key, a unique column or constraint, or a unique index of no
  condition and no expression whole: those name one row whatever the database holds. The others
  among them are held of each read and each write as well, as `projectId` is here. A fault says why
  of anything else: `or` of two conditions, `gt`, `not`, `sql` that says anything but an `eq`, a
  column of another table or of the other side, a value of `null` or of nothing, a column named
  twice, or columns that hold no key whole. The schema is taken at its word: a unique index the
  database does not hold names no one row.
- **The columns.** A state binds a column that is `NOT NULL`, of a type a state holds: `text`,
  `varchar`, an enum, `uuid`, `integer`, `smallint` or `boolean`. A type refuses any other, and
  reading it is a fault: a column that may hold `NULL`, one PostgreSQL generates, one of another
  type, and — of the run time alone — one the schema names by no field's name (`_revision`), and one
  the condition names, as a write to it would leave the state no row to follow.
- **What a render reads.** Each row once, of all the component's states bind of it, through the
  connection `follow.client` was last given, in the render and held to its time: its plan says what
  it read, as of any of the application's queries, and the value goes with the rendering. No row
  shows the type's empty value (`''`, `0`, `false`) until one is there, and a value of a kind no row
  could hold — a URL's text, of a `uuid` — finds none. A read is held to no length a write is.
- **What a write runs.** The path the binding names, in the write's turn: the component that binds
  the row evaluated again, with what it was handed where it stands. What the memo holds of these
  tables is as fresh as the logs' committed reads, and a membership whose end the log has not been
  read for yet would pass: so a component above it that read one is answered by the memo only where
  what the logs hold past their committed reads — read in the same turn once the path is walked,
  later than its evaluation would read the store, and committed by no one — changed nothing it
  read, and where it read nothing a log does not tell of: the clock, chance, another service, what
  only the request answers. Otherwise the path is walked again, each such component evaluated: a
  change it read; a log that cannot say, whose read failed, or that did not answer within half the
  write's time left; a refusal, a state no longer there, or a fault the tentative walk met, which an
  evaluation alone answers. A component
  that refuses the session refuses the write (403), one that binds another row now leaves it
  nothing to write to (409 `TARGET_CHANGED`), and the condition's values are what the component
  computes for this write: no token carries them. Then one `UPDATE` of the
  row, in the queue, under the whole condition — a `set`'s, of a row that holds another value than
  the one it was sent alone, in one call to the database (`set` and `apply`, below).
- **What a write answers.** The receipt commits with a row shaped as the log's, of the keys the
  condition names: the frame at its revision shows the value without waiting for the log, and what
  read the row by those keys renders again. What read it by other keys follows the log, which the
  answer reads for a second at most, as an operation's does. No row of the condition is 404
  `NOT_FOUND`; another row's value of a unique key, 409 `UNIQUE_VIOLATION`; a value the column or
  the database refuses — its type, a label the schema lists, a `CHECK`, a foreign key, what a
  trigger's `RAISE EXCEPTION` refuses of its default SQLSTATE, what an index cannot hold — 422
  `INVALID_VALUE`; a right the connection's role has not, or a policy's `WITH CHECK`, 403
  `FORBIDDEN`. Each of those would answer the same again. Anything else is a fault, which the page
  sends again: a lock timeout, a serialization failure, a deadlock. The write is held to the call's
  time, and a statement that outlives it is not called back.
- **`set` and `apply`.** A `set` writes what it was sent, whatever the row holds, and only where
  the row holds another value. It is decided in one call to the database, which writes at most
  once. In PostgreSQL that is one statement: an `UPDATE` of the condition and of a column whose
  value differs, in a `WITH`, beside a read of the row as the statement began. In D1 it is one
  batch, which D1 runs as one transaction: that `UPDATE`, and a read of the row. A row that holds
  the value already is left as it is, and the write is answered as one that wrote. Its receipt
  commits the row once, so what read the row renders again all the same, as what the write found
  may be newer than what they read; nothing reaches the log, and no trigger of the table runs,
  the application's own `UPDATE` triggers among them. What an update of the row would have met,
  such a write does not: a value a trigger or a policy's `WITH CHECK` refuses is not refused of a
  row that holds it, a row a policy's `USING` or a trigger keeps from every update is not 404 of
  the value it holds, and the write waits for no lock another transaction holds of the row, whose
  change then lands after it. A right the connection's role has not is 403 all the same. So a
  write sent again after its answer was lost finds the row as it left it, and writes nothing. The
  row holds the value only of the same type and the same bytes: the text the column's type writes
  of it, of no collation, is the value's — its output's (`format('%s', …)`), by no cast, which an
  application may define of an enum of its own to write a label otherwise; a boolean's by
  PostgreSQL's own cast. Text a collation that is not deterministic or `citext` finds equal, a
  `numeric` of another scale, a UUID spelled otherwise than PostgreSQL writes it and text a
  `char(n)` would pad are each another value, written as before, and so is any value beside
  NULL, in a column the schema calls not null and the database lets hold it. A row of another
  value that the `UPDATE` wrote not is one the database keeps from an update — a trigger that
  answers `NULL`, a policy's `USING` that shows it a read — and is 404, as before: the trigger
  ran once, and nothing is written again. In PostgreSQL the `UPDATE` may also have waited for
  another writer's lock of the row, and found the row gone or of this value once it had it: one
  read settles which. So a `set` is one statement in PostgreSQL — with one read more where a
  writer raced it, where the database kept the row, or where it refused a value of the
  condition's that no row could hold — and one round trip in D1, of two statements. No statement
  that writes starts after the first call, though that answers past the call's time.
  An `apply` reads the row, computes, and writes only
  where the row holds what it read: of a row that changed, it reads again, up to three times, then
  409 `ROW_CHANGED`, this operation's alone. One that computes what the row holds writes nothing,
  and what read the row renders again all the same, as what it read may be newer than what they
  did. The row and the receipt land apart, so an `apply` may apply twice in two cases: the
  authority stopped between them, or a statement outlived the call's time and landed, whichever
  side of the page's resend. A `lock_timeout` below the call's time ends such a statement first.
- **What a write passes by.** The application's operations: `$onUpdate`, and validation an Action
  would run. What holds a column is its type, the labels the schema lists — `text({ enum })`, of
  which PostgreSQL knows nothing — and the database's constraints. A text a state sends holds 2000
  characters at most.
- **Column names.** A statement names a column as the schema does. A schema whose columns Drizzle
  names by its `casing` option, of no name given them, names columns the database does not hold,
  and the database's refusal is the render's fault: give those columns their names.
- **Queue.** The write holds the authority's one queue; an operation's own SQL does not
  ([Running a server operation](#running-a-server-operation)). So what holds the write holds every
  render behind it, until the call's time: a transaction of another session that holds the row, or
  the commits before its own. On PGlite, every statement waits its turn on the one connection all
  the same.

### Drizzle tables in D1

A schema of SQLite's tables (`drizzle-orm/sqlite-core`) is followed in D1 the same way:
`followDrizzle(schema)` of one answers a follow of D1 (`DrizzleD1Follow`), whose client is the D1
binding Drizzle is given (`drizzle-orm/d1`). A schema of both PostgreSQL's tables and SQLite's is
refused, and so is `namespace`, which names PostgreSQL's log alone.

Of `reactiveDb` (`./db`), the application writes none of what follows, as on Node:
`export const { db, orm } = await reactiveDb(schema)`. In a Worker (`workerd`), `./db` reads the D1
of the Worker's bindings — the one it is bound, or of several, `reactiveDb(schema, { binding })`'s,
of no platform's names, as the object reads its site of its own — found as its first statement runs,
never as `@/db` loads: Cloudflare evaluates a Worker's modules as it takes an upload, of an
environment that holds no binding yet, and a refusal there refuses the upload; a Worker of no D1
says so at its first statement — and the authority's object makes the log and its triggers as it
starts, where the D1 holds them not as `captureSql()` makes them (A start of `reactiveDb`, below),
before it answers anything — waiting 10 s at most, a third of what Cloudflare lets a start wait, and
making it on past that while calls go on — and prunes the log from an alarm it arms of its own every
ten minutes, the time of its last prune kept in its storage, so that a life begun since prunes no
sooner. An object that cannot make it, as of tables the application's migrations have not made yet,
says why and makes it at its next render or alarm, while every other call goes on: it is not reset,
which would take every page down. A deployment's Function reads the D1 its runtime publishes
(`upwind.resources`). A Worker runs no migration of a deployed D1, nor the seed: on a host of one's
own, they run before the deploy (`wrangler d1 migrations apply`); on a host with releases of its
own, the release of an application whose authority is the object the compile writes applies
drizzle-kit's (`drizzle/`), after their review, and the seed is the deploy's own. An application
that registers an authority of its own (`durable-objects/authority.ts`) has none applied: its
migrations are its deploy's, as on a host of one's own. The compile writes the object,
`.reactive/durable-object.mjs`, whose class is `ReactiveAuthority`, for a host to register ([On
Cloudflare](#on-cloudflare)). A host that registers it by a module path of its own, as one that
registers `.reactive/durable-object.mjs` whatever the `out` does, names that path from the
application's root in `REACTIVE_AUTHORITY_MODULE` as it builds, and a build's compile given another
`out` then writes there a module of one line that re-exports `ReactiveAuthority` from
`<out>/durable-object.mjs`, refusing where a file of the application's own stands there, and where
the path is a file inside the `out` (read through links), which the compile owns, other than the
object itself.

What follows is a database of the application's own making, as the authority's Durable Object
imports it:

```ts
import { followDrizzle, followedDb } from '@arkorlab/reactive-state/drizzle';
import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';

import * as schema from '@/schema';

export const follow = followDrizzle(schema);
export const orm = drizzle(
  follow.client(() => env.DB),
  { schema },
);
export const db = followedDb(follow);
```

```ts
// A migration, of the application's own statements and then the log's and its triggers', in
// its one batch — not a module's top level, where a Worker does no I/O.
export async function migrate(binding: D1Database, own: readonly string[]): Promise<void> {
  const statements = [...own, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
}

// The authority's Durable Object: the follow's store reads the log through `env.DB`, which the
// function `follow.client` was given answers.
export const Authority = authorityObject(application);
```

`follow.client` is given `() => env.DB`, a function that answers the binding, and not `env.DB`
itself: Cloudflare evaluates a Worker's modules as it takes an upload, of an environment that holds
no D1 yet, so the binding is read as a statement first runs, never as `@/db` loads. Given
`env.DB` there, `undefined`, `client` would wrap it in the `Proxy` of its tracked client as the
module loads, which refuses what is no object, and the upload with it. A function is asked at each
call of D1's methods and each read of the log, and where it answers none — a Worker whose
environment holds no such binding — a call throws, naming the store, at the first statement ("Of
none, no change", below).

A host whose D1 binding is made as its object starts, of the environment the object's constructor
is given — one of D1's shape over a service and a token, or none where the environment holds none
— gives `client` a function of its own, that answers the binding its constructor connected, or
none, and connects it in the constructor of a class of `authorityObject`'s, before `super` starts
the engine:

```ts
// @/db
let connection: D1Database | undefined;

/** Connects the follow to the D1 of an object's environment. */
export function connect(env: { readonly DB?: D1Database }): void {
  connection = env.DB;
}

export const follow = followDrizzle(schema);
export const orm = drizzle(
  follow.client(() => connection),
  { schema },
);
export const db = followedDb(follow);
```

```ts
// The authority's Durable Object, which connects the follow as its constructor runs.
export class Authority extends authorityObject(application) {
  constructor(ctx: DurableObjectState, env: Env) {
    connect(env);
    super(ctx, env);
  }
}
```

- **Of none, no change.** The follow's client asks the function at each call of D1's methods —
  `prepare`, `batch`, `exec`, `withSession`, `dump` — and calls that method of the binding it
  answered: a statement runs through the binding of now, and so does a state bound to a row. While
  it answers none, `undefined` or `null`, a call throws, naming the store, and the follow's store
  reads nothing: its log tells of no change, of an epoch of its own, so that nothing asks a
  database the object holds not. A render whose statement was thrown so fails, whatever its code
  does with the error, so that no answer of it is kept to outlast the binding's arrival. `prepare`
  is such a call: a statement prepared ahead, at a module's top level (Drizzle's `.prepare()`),
  runs it as the module loads, before the object's constructor connects anything, and keeps the
  binding it was prepared of; prepare a statement where it runs. Once the function answers a
  binding, the store reads the log through it, of that log's epoch: whatever read the store's
  tables renders again, once. A store reads the binding the read before was of; of another, or of
  one it comes back to, a store made anew reads it, whose first read of the schema brings the
  follow's plans to that database's — though give a follow's function the bindings of one database
  alone ([A database of follows](#a-database-of-follows)). So answer the one binding while the
  connection stands: one made anew at each call is a store anew at each read of the log, which
  reads the schema each time; and of a table whose triggers are not `captureSql()`'s, what read it
  is no longer rendered again at each read of the log, as it is of a binding kept. What the
  function throws, the call throws, and a read of the log fails, which the authority reads again
  at its next turn. The object opens, listens to and prunes nothing of the follow's database, and
  arms no alarm of its own for it as it starts, but the reads of its log following needs
  ([On Cloudflare](#on-cloudflare)). A follow of PostgreSQL takes no
  function.
- **Binding a row.** [As in PostgreSQL](#binding-a-row), but for what SQLite holds and what D1
  answers. A state binds `text`, `text({ enum })`, `integer()` and `integer({ mode: 'boolean' })`,
  a boolean as Drizzle reads and writes it. A read is the statement Drizzle writes of one table, so
  its condition is followed as any of the application's, of the table's keys; a write's `apply`
  holds the column `COLLATE BINARY`, of whatever collation it declares. A `set` finds its value
  there of the same type and the same bytes alone: text a `NOCASE` column finds equal is another
  value, and so is an integer beside a real of the same number. D1 binds every number as a real,
  of which a column declared `INTEGER` or `NUMERIC` holds an integer: there a whole number is the
  integer the row holds. A column of no declared type would hold the real, so the integer it
  holds is another value, written once. Its batch is one round trip, of the `UPDATE` and one
  read of the row by the condition. A value of a kind a column
  holds not is no error of SQLite's: it finds no row. D1 answers no SQLSTATE, so what it refuses is
  told by the text of its error, which its documentation does not promise: `UNIQUE constraint
  failed` is 409 `UNIQUE_VIOLATION`, and any other `SQLITE_CONSTRAINT` or `SQLITE_MISMATCH` — a
  `CHECK`, a foreign key, a trigger's `RAISE(ABORT, …)`, a type of a `STRICT` table — 422
  `INVALID_VALUE`. Every other error is a fault, which the page sends again: D1's own, and what it
  answers as an `internal error` of no cause, a deferred foreign key, a `RAISE(ROLLBACK, …)`, a
  constraint's `ON CONFLICT ROLLBACK`. A `RAISE(IGNORE)` and an `ON CONFLICT IGNORE` change no row: 404, and what the trigger did before it stands, done once. D1 holds no role, so no write of it is 403. SQLite keeps any value in any column. One no
  state holds (a blob) shows as no value, and an `apply` of it is 404. One JavaScript reads
  otherwise — past the safe integers, or of a boolean column other than `1` or `0` — an `apply`
  finds held no more: 409 `ROW_CHANGED`, which writes nothing.
- **What a render read.** In a render, a statement's text is planned once — `EXPLAIN` of it with
  its values, beside `sqlite_schema` and, of a statement read plainly, `PRAGMA table_info` of each
  table it names, in one `batch` — and the plan is kept for the follow, of every binding it is given (one
  database), for the 1,024 texts asked most lately, while the schema stays as it was. Each b-tree
  the bytecode opens to read (`OpenRead`, `ReopenIdx`) names its table by its root page: a join's,
  a subquery's, the tables a view reads in its place, the table of an index read alone. A
  statement that begins with `SELECT`, which writes nothing, runs as its plan is asked, so that a
  render waits for one of D1's round trips rather than two — D1 runs the two one after the other,
  as it runs each query of a database; any other is planned before it runs. In a render, a
  statement whose bytecode writes anywhere (a write transaction, `OpenWrite`, `VUpdate`; an FTS5
  table's update, which opens the table first, too), a text of more than one statement — D1 runs
  each statement of a text, and `EXPLAIN` says what the first does; a named parameter (`$a(…)`),
  which SQLite reads to its own end, makes a text one of more — a text of a byte order mark
  (U+FEFF), a space to SQLite where a token begins, — a text whose first word is no
  query's or write's (`SELECT`, `WITH`, `VALUES`, `INSERT`, `UPDATE`, `DELETE`, `REPLACE`), of
  which `EXPLAIN` makes a statement of another kind (`QUERY PLAN PRAGMA …`), a `PRAGMA`, which SQLite
  applies of a flag (`case_sensitive_like`) as it compiles it, so that it is refused by its words
  before its plan is asked — a statement that names a `pragma_` function too, of which
  `pragma_optimize` writes tables of statistics as it is read, which its plan says nothing of; a
  view the application made of one hides it, and is the application's to read in no render — a
  batch holding a statement
  of another binding, any method of the binding but `prepare` and `batch` (`exec`, `dump`,
  `withSession`; not an object's own, `toString`), any method of an object the binding holds
  (`alwaysPrimarySession`) or of a session it opened
  (`withSession`) and of a statement the session
  prepared, outside the render too, and a table of the plan that the schema does not hold are the
  render's faults, whatever its code does with them; a method that answers at once (`prepare`)
  throws. A statement whose bytecode
  opens a b-tree of a database other than `main` or a root page `sqlite_schema` names not, or is
  answered by `EXPLAIN` with no program as SQLite writes one (of no `Halt`), says no table it reads,
  and reads every followed table whole. Of any other, each b-tree the bytecode opens is a followed
  table's or the render's fault, as above; and one that opens more virtual tables than its words
  call of JSON's table functions (`json_each`, `json_tree` and their `jsonb_` forms, which read
  nothing of the database: of a text read scope by scope (below), those it reads among its sources;
  of any other, each such word of no quotes before a `(`, outside a string and a comment), as an
  FTS5 table or a virtual table inside a view is opened, reads every followed table whole too. A
  render every visitor shares takes either as a statement of no plan (A D1 that answers no
  `EXPLAIN`, below). A text not read plainly that calls JSON's table functions over followed tables,
  as many as it opens, reads those tables whole; one read plainly, of a table function of JSON where
  a table of that name stands in its place or beside a source that is a view, reads every followed
  table whole. Either is every visitor's. No session of D1's Sessions
  API is opened: a statement of none reads the primary, which holds every write the log has told
  of. Outside a render — an operation, the host — the binding is D1's as it was, of a batch of its
  own statements and D1's too, and asks no plan; an operation's statements that may write are told
  to the authority as they go ([Running a server operation](#running-a-server-operation)).
- **Which rows.** Each table's keys are its columns of a primary key, a unique constraint, a
  foreign key or an index, and its boolean columns, of Drizzle's `integer` (a number's or a
  boolean's) and `text`; each is declared a text field of the table, `k_<column>`, of names
  `\w{1,62}` alone. Of a statement Drizzle writes of one table — `select … from "t" where …`, or
  of the table by an alias, as its relational queries write it (`from "t" "a"`), whose bytecode
  opens that table and its indexes alone — each term of the condition's top-level `AND` that names
  a key equal to a `?`, or in a list of them (`inArray`), names the rows of the value's text as
  SQLite's `CAST(… AS TEXT)` writes it: a whole number in decimal (a safe number, a `bigint`, or
  the text of one, within 64 bits but the least, which a column of integers holds of a real as a
  real), a boolean as `1` or `0`, text as it is (well formed, of no NUL). A read names 32 records
  at most: a term of more values is left out, and a table whose sources name more together reads
  whole. The database must declare the column so that it
  compares the value as that text says (`PRAGMA table_info`: an integer or a boolean key of a type
  that holds `INT`, a text key of one that holds `CHAR`, `CLOB` or `TEXT`), and a table whose SQL
  holds a `COLLATE` follows no text key. The condition ends at `GROUP`, `HAVING`, `LIMIT` or
  `ORDER`, which SQLite reserves, and at no `OFFSET` or `WINDOW`, which may name a column. Every
  other term — an `OR` of the top level, a `BETWEEN`, a `CASE`, `IS`, a range, a function, a
  constant, a `COLLATE` — is left out; a statement of a set operation, a `WITH`, a comment, a
  numbered (`?2`) or a named parameter (`:x`, `@x`, `$x`), a name quoted otherwise than `"`, a NUL,
  at which SQLite stops, or a lone surrogate, which reaches it as U+FFFD, follows no condition and
  reads its tables whole. Every statement reads
  `reactive_state_schema_<store>` besides, as in PostgreSQL.
- **Joins and subqueries.** A statement of more than one source, or of a subquery, is read scope by
  scope, each `SELECT`'s sources and conditions apart, and each source's rows are named as a table's
  are above. A table that stands in the statement more than once reads what each source names, and
  reads whole where one of them does. A term `"o"."c" = ?` restricts `o`
  where it stands at the top level of an `AND` of `o`'s own scope's `WHERE`, of an inner join's
  `ON`, or of the `ON` of the `LEFT JOIN` whose right table `o` is, at any depth and under
  `NOT EXISTS` too, as what it restricts is the subquery's own rows. A term under an `OR`, a `CASE`
  or a `NOT`, a term of a `HAVING`, a term of a `LEFT JOIN`'s `ON` of any other table, whose row
  stands whether it holds or not, and a bare name, which may be of a scope around it or a source
  beside it, but in the one source of an outermost scope, say nothing. An `OR`, a `CASE` or a `BETWEEN` says nothing of any term of its level, where a
  statement of one table keeps the terms beside a `BETWEEN`. An equality of two columns hands a parameter on: `"b"."k" = "a"."f"` beside
  `"a"."f" = ?` restricts `b` too. It hands one between columns compared alike alone — of a type
  that holds `INT`, or `CHAR`, `CLOB` or `TEXT`, in tables whose SQL holds no `COLLATE` — as `INTEGER`
  5 equals `TEXT` `'05'`, to a column of the scope it stands in, from that scope or one around it,
  and a `LEFT JOIN`'s `ON` to its right table alone. The columns of a derived table hand nothing on.
  A source no term restricts reads its table whole, beside what the table's other sources name, but
  for a candidate (below): of
  `member inner join user on "user"."id" = "member"."user_id" where "member"."organization_id" = ?`,
  the organization's members, and every user. A `LEFT JOIN` SQLite leaves out, of a table its
  bytecode opens not, is no read. A statement of what this does not read plainly reads
  its tables whole: a comma join, a join of no `ON`, `USING`, a join of any words but `INNER`, `LEFT`
  and `LEFT OUTER` — a `CROSS`, `RIGHT` or `FULL` one, a `NATURAL` one, and what SQLite takes of up to
  three such words in any order — an alias of one of those words before a `JOIN`, a parenthesized
  join, a table named
  without quotes or of a schema's name, an `INDEXED BY` or a `NOT INDEXED`, a window, a `FILTER`, a
  `VALUES`, `x IN "t"`, and `IS DISTINCT FROM` or `IS NOT DISTINCT FROM` outside any parenthesis. So
  does one that names what is no plain table of the database or opens a table its text names not — a
  view, which reads tables its text does not name, of rows no term restricts — and it reads every
  followed table where its bytecode opens a virtual table besides.
- **Candidates.** An event stream's render names the rows of a table no key term restricts where it
  can: by an equality that holds of the table's rows, between one of its keys and a column of a
  source read by key terms of its own, the driver. Beside the statement it asks
  `SELECT DISTINCT "f" AS "value" FROM "d" WHERE "c" IN (?) LIMIT 33` of each such table, of the
  driver's key terms alone, the rows its read follows, the statement's candidates in one batch, and
  reads the rows of those values.
  A row of another value joins no row of the driver, and a row that comes to count in the driver
  holds its key terms, whose read renders the statement again, of a new candidate. A `NULL` names
  nothing, a driver of no row names no row of the table, and more than 32 rows, or a value that is no
  key's text, read the table whole; so does a batch that fails, with a warning, and none is asked for
  a minute after it. A source named so drives no other: two sources each named by the other would
  each wait for a change only the other notes. A page's render asks no candidate, and reads such a
  table whole. So does a stream's render that asks its statement's plan, or whose statement waits for
  its reads, as a batch does of a statement that begins with no `SELECT`: a candidate there would be
  one round trip more, in a call the page behind it in the authority's queue waits for.
  What a render read rides with it in the memo: a stream that finds a page's render there follows
  the table whole until a change of it wakes the stream, and a page that finds a stream's is answered
  by it. A page's render may put the table back to whole in the memo, which only wakes a stream more.
- **A D1 that answers no `EXPLAIN`.** Cloudflare's documentation of D1 tells of
  `EXPLAIN QUERY PLAN` alone, not of the bytecode's `EXPLAIN`; D1 as Miniflare runs it answers
  one. Where a plan's batch fails and `EXPLAIN SELECT 1` fails too — D1
  refuses it, or failed twice running — the follow warns once (`console.warn`) and asks no plan
  for a minute, then asks again: meanwhile each statement of a render reads every followed table
  whole, and one is refused in a render unless it begins with `SELECT` or reads by its words alone
  — one statement, read plainly (no comment, no named parameter), of no word a statement that
  writes holds (`INSERT`, `UPDATE`, `DELETE`, `REPLACE`, `CREATE`, `DROP`, `ALTER`, `PRAGMA`, …;
  SQLite's `replace()` too) but in a quoted name or a string, as a `WITH … SELECT` is. Where a
  plan's batch fails and `EXPLAIN SELECT 1` does not — the statement's own failure, or the
  batch's — a statement that begins with `SELECT`, or reads by its words, reads every followed table
  for a minute, of which the follow warns once, then its plan is asked again; any other fails the
  render with D1's error. Of no
  plan, a render that reads a table the schema does not hold is no fault: what it read of that table
  is followed not. So a render every visitor shares stays every visitor's only where each such
  statement's words say it reads followed tables alone: a text read plainly — of one table, or scope
  by scope (above), a join's and a subquery's too — each table it names explicitly in the `main` database, such as
  `main."tasks"`, and one the schema holds, as SQLite compares names. Of any other — a table the schema does not hold, a view, a `WITH`, a set
  operation, a comma join, a table named without quotes or without its database — the render is the request's, rendered
  again for each request once the memo lets it go; and so is one of a statement whose plan D1
  answers but which says no table it reads, or not every one (above): an answer of no `Halt`, a
  root page `sqlite_schema` names not, a b-tree of a database other than `main`, a virtual table
  its words do not call. A table function of JSON over followed tables is read by the b-trees its
  plan opens, as any statement is. A session's render is as it was, but timed of such a statement
  (`timed` of [What the authority says of what it follows](#what-the-authority-says-of-what-it-follows)). What a statement reads of the
  database's own clock or chance is told of its words where it has no plan (below).
- **The database's clock and chance.** A statement that reads SQLite's own clock or chance answers
  otherwise with no commit of a row it read. As of PostgreSQL's (above), each rule that takes a
  statement for no such read holds only where it is certain, and any doubt is a read. Its bytecode
  names each function it calls by its name (`EXPLAIN`: a `Function` of `datetime(-1)`), whatever
  the text calls it by — a quoted name, a view's body — as D1 answers it and the file in D1's shape
  does (`clock.ts`). It is one where it calls `random()` or `randomblob()`, or names
  `CURRENT_TIMESTAMP`, `CURRENT_DATE` or `CURRENT_TIME`, which SQLite compiles to calls of functions
  of those names; and where it calls a function of a date — `date`, `time`, `datetime`,
  `julianday`, `unixepoch`, `strftime` (after its format), `timediff` — of a time value that is not
  certainly of no read. SQLite reads the clock of none, and of the text `now`, `subsec` or
  `subsecond` in any case (`unixepoch('subsec')`); any other modifier in the time value's place
  makes it answer NULL, and no modifier after it reads the clock (`unixepoch(due, 'subsec')`,
  `date(due, 'now')`, which answers NULL). A time value is of no read where the bytecode shows it
  certainly: a constant one instruction alone loads into its register and no other may write, as
  SQLite's documentation says of each opcode's operands (an opcode it says not of is doubt of any
  operand that names the register) — a text that begins as a date, a time or a number does, a
  digit, a sign or a point, a number or a NULL, or a value bound, judged of each run's
  (`` sql`unixepoch(${'subsec'})` ``) — or a stored column, which the instruction right before the
  call reads of a cursor of a table or an index and no jump passes by. Any other is a read: a modifier
  in its place (`date('start of month')`), a constant computed (`datetime(lower('SUBSEC'))`), a
  register loaded in more than one way (`CASE`, `coalesce`), what is computed of a column
  (`datetime(n / 1000, 'unixepoch')`, `datetime(due || '')`, noted without need), a column of a
  `WITH` or a subquery, and none (`strftime('%Y')`, of its format alone, which no register tells
  apart). Of a statement of no plan, its words tell the same, of keywords and calls outside
  strings, quoted names and comments: of no read, a number, a NULL, a text of a date, a value bound,
  or a column of a statement of no subquery; any other time value — a call, a concatenation, a
  `CASE`, a cast, parentheses — is a read, and so is a text of a named parameter, which they cannot
  read. Each render that runs one, of a plan kept too, notes it: a render every visitor shares is
  the request's, rendered again for each request once the memo lets it go; a session's render is
  timed by `a statement that reads the database's own clock or chance`, of no text of the
  statement. A date of a column (`datetime(due)`, `strftime('%Y', due)`, `date(due, '+1 day')`) is
  none, nor is a column of a default of `CURRENT_TIMESTAMP`, which a read evaluates not, nor a
  column, a string or a comment of such a word; a generated column is of no such function, which
  SQLite refuses there. Not seen: a column's stored text `'now'` or `'subsec'` that a function of a
  date reads as the statement runs, and what a statement reads of its connection (`changes()`,
  `last_insert_rowid()`).
- **What the binding reads as it runs.** A binding of D1's shape may be a transport over a URL, as a
  host's D1 may be on previews, in `next dev` and on local stacks: it calls the global `fetch`
  of each statement it sends, and may read the clock and chance beside. The framework's client
  calls the binding — `prepare`, a statement's `bind` and its run (`all`, `raw`, `first`, `run`), a
  batch, and its own asks of a plan, of `EXPLAIN SELECT 1` and of a stream's candidates — in an
  async context of its own (`clientsOwn`), for the span of each call alone: what the binding reads
  as it runs one is the client's own, which no render's answer holds, and the watch of what a
  render reads untracked (`watchUntracked`) notes nothing of it — of a run's answer and a batch's,
  awaited within the call, too: a thenable the binding answers sends as the client's. A session's
  render is not timed of it, and its view is kept; nor is a render every visitor shares the
  request's. So of a binding given through `ownChanges`, as `reactiveDb`'s is, and of one given as
  a function that answers it, whose call is the binding's too. That holds of a binding that answers
  each statement of the database as it is now: the primary of the database whose log the store
  reads, of no answers kept of its own, as such a transport reads the primary. One that
  reads a replica, which may lag, or keeps answers by a clock of its own, answers what no log tells
  the change of: a render of it, timed before of the binding's `fetch` or its clock, is kept now,
  and an entry of the log evaluates it again of an answer that may still be the one before. Such a
  binding is none to give a follow, as a render may open no session of D1's Sessions API (above),
  whose reads may be a replica's. The client hands the binding texts, values and D1's own
  statements, none of the render's code: what Drizzle makes of an answer (a column's `mapWith`, a
  custom type's `fromDriver`) runs once the call settled, as the render's, and is noted as ever; so
  is the render's own code that runs while a statement is under way, and a statement it sends past
  `follow.client(binding)`. Whatever the binding makes of a value of the render's as it binds or
  sends it — the value's own `toJSON`, `toString`, `valueOf` or `Symbol.toPrimitive`, a getter
  `JSON.stringify` reads, the `String(value)` that words a refusal of it, as D1's own does — runs as
  the client's: a known limit, not followed, as a value's own `toPostgres` is of PostgreSQL's. What
  a statement reads of SQLite's own clock or chance (`datetime('now')`) is the statement's, told of
  its plan and its words (above). A Worker's own D1 reads nothing a watch sees, and runs as it did.
- **The log.** `follow.captureSql()` makes the log, `_rs_changes` and `_rs_meta`, and
  each table's triggers, `_rsd_<hex of the table's declared name>_<event>`, dropped and made again,
  and appends an entry of each table alone: a migration that made a table again — of the same text
  too, which the schema's digest tells not — dropped its triggers and its rows with no entry of
  them. Run them in one `batch` after each migration. After each insert, update and delete — a
  foreign key's cascade too — a trigger appends an entry of the row, holding its keys' text before
  and after (`{"k_<column>": "…"}`); of a table of no keys, an entry of the table alone. `REPLACE`
  (`INSERT OR REPLACE`, `UPDATE OR REPLACE`, a constraint's `ON CONFLICT REPLACE`) deletes each row
  its new values meet on a unique index or on its `rowid`, and SQLite runs no delete trigger of it
  with `recursive_triggers` off, which D1 sets of one transaction alone. So a trigger before each
  insert, and before each update that changes the values of one of the schema's unique column sets
  — its primary key, its unique columns, its unique constraints and its unique indexes — or the
  row's `rowid`, appends an entry of each row the new values meet on one of them, as deleted; an
  insert that then fails, or is ignored (`INSERT OR IGNORE`, an upsert's `DO UPDATE`), leaves an
  entry of more than it changed. The triggers read no index's condition: a unique index of part of
  the rows (`uniqueIndex(…).where(…)`) is met on its columns' values alone, whatever the condition
  says of the rows met, and by each update, whatever it changes — a column of the condition alone
  may bring the row into the index — of every row but the updated one, its `rowid` told apart: an
  entry of more than it deleted, of rows of the same values. That holds where an index of all of
  the rows begins with one of its columns — an index, the primary key, a unique column or
  constraint — which the statement finding those rows reads by: an index of part of the rows serves
  no statement of no condition of its, and the statement would read the whole table at each insert
  and update. Of none, such an index, as one on an expression, and a table of columns named
  `rowid`, `_rowid_` and `oid` in any case, make each insert and update of the table an entry of
  the table alone; so do, as `PRAGMA index_list`, `index_xinfo` and
  `table_xinfo` (of generated columns too) say, which the store reads once the schema's digest
  changes (of every table, with a warning, where D1 answers them not, and asks again a minute
  after), a unique index of the database of other columns than one of the schema's unique column
  sets, of more too — the trigger before an update reads the set it holds alone changed — or of
  part of the rows where the schema's index of its columns is of all of them, of which the trigger
  reads the same, or compares by another collation than `BINARY`, or holds a column
  `NOT NULL` of a default — which `REPLACE` writes in place of a `NULL` after the trigger before it
  read the `NULL` — or a generated column, which may be of such a column's value or of the rowid
  SQLite assigns after the trigger read `-1` (a rowid a `REPLACE` writes of a function of no fixed
  value, `random()`, is reckoned apart for the trigger and for the row, and is the application's
  to write of none); and
  a column of the database of the name the triggers read the `rowid` by. A
  table the database makes `WITHOUT ROWID`, which Drizzle declares none of, has no `rowid` the
  triggers read: its writes fail. An entry written by triggers of before, whose row lacks a key the
  table has now, names the table alone. A read of the log further behind its head than a turn of
  the authority's reads reaches (10 pages of 200 entries) reads the tables those entries changed
  instead; further than ten turns', or of more tables than a page holds, whatever read the store's
  tables is rendered again. What a trigger writes counts in D1's own `meta.changes` of a write;
  `reactiveDb`'s `orm` answers the statement's own ([A statement's own
  changes](#a-statements-own-changes)).
- **The prune.** `follow.prune(binding, before)` discards the log's entries older than `before`, a
  time in milliseconds: those logged before the first entry at or after it, all of them where none
  is that new. An entry the database's clock stamped earlier than one logged before it is kept with
  it, so a prune never leaves a gap between two kept entries that a follower would read past. A
  follower behind what was let go of renders again whatever read the store's tables; the log's
  head stays where it was, even where no entry remains. The object of `reactiveDb`'s database
  prunes it from its alarm; a host of `followedDb`'s prunes it on a schedule of its own. A host
  that reaches its D1 by another way than a binding, as a private database gateway, prunes it with
  `./d1`, which runs on Node as well, without loading `cloudflare:workers`:
  `pruneChanges(executor, before)` is `follow.prune`'s, of a `D1Executor`, whose
  `all(sql, params)` answers a statement's rows, and `d1Executor(binding)` is a binding's.
- **Triggers of before.** Once the schema's digest changes, the store holds each table's triggers
  in `sqlite_schema` to those `captureSql()` makes. While one is missing or another — a migration
  that made the table again ran, and `captureSql()` not yet; a table the database holds not yet;
  an index made unique since; a column renamed, which SQLite renames in the triggers too — or a
  trigger of the application's own on the table was made after them (SQLite fires a table's
  triggers newest first, and a `RAISE(IGNORE)` one runs — of its text, or of a view it reads —
  skips the row's triggers due after it, the log's), the store warns once it reads the schema —
  within ten seconds of the change — and from then on reads it once a second, each read of another
  epoch: whatever read any of the store's tables renders again each second, until `captureSql()`
  runs. Run `captureSql()` in the migration's own batch, as above, so that no read finds the
  triggers of a table made again missing; an authority of a version before this package's, whose
  triggers are others, renders so until it is replaced.
  The trigger before an update reads a unique column set changed exactly, of its type and its
  bytes, whatever the column's collation, and meets the rows of the set by its values, as an index
  of it reads them. SQLite reads the columns a `SET` names not again after the triggers before
  it, of which an application's may have changed them: of a table of a trigger of the
  application's that is no `AFTER` one, each update is an entry of the table alone. SQLite refuses to drop a column a trigger names (`ALTER TABLE … DROP COLUMN` of a key, of
  a boolean column too): a migration drops the table's triggers first (`DROP TRIGGER
  "_rsd_<hex>_<event>"`), and `captureSql()` runs after it. A table declared by another name since
  keeps the triggers of the name before, which log entries of no table: drop them too. Two
  `followDrizzle` schemas of one database that declare a table by one name and of other keys make
  triggers of one name, the last `captureSql()`'s: give each its own names. A log's trigger of
  another follow's — `_rsd_<hex>_<event>`, of the head `captureSql()` gives it, of statements that
  append to the log alone and read its own table alone — is no trigger of the application's to
  either; a trigger of the log's own table (`_rs_changes`), which may drop its entries, makes every
  table's triggers others; names are compared in ASCII's case alone, as SQLite compares them.
- **A start of `reactiveDb`.** The host of a database of `reactiveDb`'s — the object in a Worker,
  the authority of Node over the file — makes the log as it starts, and reads first what the D1
  holds of it, in one `batch` of two statements: the triggers of `sqlite_schema` with the log's own
  tables and index, and the log's epoch. Where that is what `captureSql()` makes, it runs none of
  its statements and writes nothing: the triggers stay the rows of `sqlite_schema` they were, which
  the schema's digest is of, no entry is appended, and the authority reads on from the cursor it
  kept ([A database of follows](#a-database-of-follows)); another authority of the same D1 is told
  of nothing either, where a start that made the triggers anew gave its store another epoch. The log
  stands where the D1 holds `_rs_meta`, `_rs_changes` and its index, each of the text `captureSql()`
  makes it of, as SQLite keeps a statement's text; an epoch; each followed table's triggers as the
  store holds the database to them (Triggers of before, above) — of `captureSql()`'s text, on the
  table, and no trigger of the application's on it made after them, so that a start which writes
  nothing leaves none the store would render everything again of; and no trigger `captureSql()`
  drops and makes not again, of the keys a table has no more. Where anything of it differs — a first
  start, a table a migration made again, a table or a key the schema gained, a column renamed, a
  trigger dropped or of an earlier version of this package, an epoch or a log gone — or the read
  fails, the host runs the batch of `captureSql()` as ever, which makes each table's triggers anew
  and appends an entry of each table: whatever read the store's tables renders again, once, and what
  the batch fails of is told as ever. In doubt it writes, which costs that one round, where a log
  taken for whole that is not would lose changes; a log's own table of other columns than
  `captureSql()` makes, which `CREATE TABLE IF NOT EXISTS` leaves as it is, so has the batch run at
  every start. The triggers of a table the schema holds no more are none `captureSql()` makes or
  drops: they stay, a start writes nothing for them, and the authority drops the entries they
  append, of a table it follows not (drop them, as above). The statements of `captureSql()` are run
  in one batch: run apart and stopped after the last trigger and before the entries, the log looks
  whole to a start, and what changed unlogged meanwhile is told to no authority. Two hosts that
  start at once each read before either writes: where the log stands neither writes, and where it
  does not each runs the batch, one after the other, as two starts ever did. A start over a log that
  stands costs D1 one read of `sqlite_schema`, each row of which it counts, where the batch of
  `captureSql()` reads the schema once for each trigger it drops: of 200 tables, 1,406 rows read
  and none written, against 1.4 million read and 1,600 written, as Miniflare's D1 counts them.
  Nothing is added before a first render: the read takes the place of the batch a start waited for.
- **The schema.** The store reads `sqlite_schema` with a page of the log, once in ten seconds at
  most while each table's triggers are those `captureSql()` makes, and once a second while one's
  are others; D1 counts each read of it as rows read of every row it holds. The log's epoch holds
  its SHA-256: once a table, an index, a view or a trigger is made, altered or dropped, whatever
  read the store's tables renders again, and every plan is asked again. It is the whole schema, of
  the tables nothing follows too: SQLite leaves out a left join of a table whose unique key matches
  one row, when the statement reads none of its columns, so a plan of the followed tables may stand
  on a key of a table nothing follows; once a migration drops the key, the plan asked again refuses
  the read. A write within the ten seconds after such a change is followed by the plans of before
  until the digest tells of it, which renders it again then. The digest alone tells: a change made
  and made back within those ten seconds — an index made and dropped again — goes unseen, and a
  plan asked between them is kept until the digest changes again.
- **Time to first byte.** A text's plan is asked once an isolate, in one batch — once of the
  statements of a text that run at once, which await the one ask — which a `SELECT` runs beside; a
  text asked before asks nothing. The batch reads every table and index of the schema by its root
  page, which the bytecode's reads are named by, and the statements of the tables the text names
  alone, whose collation and kind it reads. The log is written by the writer's triggers and read
  off the render's path, with the schema and what the database holds of the tables. D1 runs a
  database's queries one at a time: a render's statement may wait behind a page of the log, read
  once a second while the authority follows — of the schema too, once in ten seconds — and, once
  the schema's digest changes, behind its `PRAGMA`s.

### A database of follows

`followedDb(...follows)` (`./drizzle`) is the database of a host that opens its own connections: it
takes one or more of what `followDrizzle` answered, of PostgreSQL's tables or of D1's, and answers
the object the compile's `--database` names, of every follow's tables, which the authority and the
compile read. It holds, of each table, the row a condition names ([`where`](#binding-a-row)), and
nothing else: the application reads and writes the tables with its Drizzle. `reactiveDb`'s `db` is
of the same type.

- **The stores.** Each follow brings its own, which the authority makes as it starts, of the
  connection the follow's `client` was last given, and reads the follow's log through; of two
  follows, each log is followed by itself. The authority reads no other: it is given no store. It
  opens, listens to and prunes nothing of them, which it does of a database of `reactiveDb`'s:
  that is the host's, as it opened the connections. An authority that starts before a follow was
  given a connection does not start, and names the store and `follow.client`. A follow of D1's
  given a function that answers its binding starts it whatever the function answers, and its store
  reads no log while it answers none ([Drizzle tables in D1](#drizzle-tables-in-d1)).
- **Following.** What a follow's log says changed enters the authority's commit queue, advancing
  its revision and invalidating memos, shared views and streams through the same dependency checks
  as its own writes — of a database of `reactiveDb`'s too. The logs are read at the streams' pace
  while streams or retained views need it, or a personal view of a followed table was used within
  30 s ([Personal views](#personal-views)): once a second, unless `externalPollMs` of `Engine`,
  `startAuthority` or `authorityObject` says otherwise; and `poke()` of the engine reads them at
  once, which a host calls as it is told a change committed, as of PostgreSQL's `LISTEN` on
  `follow.channel`. While nothing needs that pace but a kept personal view of a followed table, of
  a user seen within the last 24 hours (the pump's window, [Personal views](#personal-views)), they
  are read at the idle pace: every 15 s, and never more often than `externalPollMs` — so that a
  change another system made while nobody reads marks the views it changes, which the pump then
  evaluates, and a prune of the entries an hour old, as of a database of `reactiveDb`'s, never
  passes the authority's place in the log, which would mark every view of its tables. The next read
  is due its pace after the last one ended, whatever began it — a turn of the authority's, `poke()`,
  a read an answer waited for — so a stream that opens, or a kept view's answer, brings it forward
  to the streams' pace at once: to now where the last ended longer than an interval ago. The idle
  pace is no retention: the shared children are let go of as nothing holds the streams' pace, as
  before. On Cloudflare the reads share the object's one alarm with delivery and the pump's
  backstop — the earliest is armed, the others again once it rang — and a turn that starts an
  object let go of meanwhile reads at once, as its due was the life before's. Failed alarm writes
  retry in the background with backoff only while following is needed; ending that need cancels
  the retry. Neither scheduling nor its retries are awaited by the first answer.
- **An idle object, and what it costs.** An object nobody reads is so no longer always asleep: it
  reads each followed log every 15 s until 24 hours after the last sight of the last user of whom a
  kept view read a followed table — a session of the user's resolved, or a view of the user's used,
  as the views' rows keep it across a start — and then arms nothing more, and sleeps. A start
  follows again only where such a view of a user within the 24 hours is kept, as its rows say. That
  is 5,760 reads at most in the 24 hours after the last reader, for each authority: each a
  statement of each followed log for each page it reads — of D1, one batch of the log's page and,
  as a store reads the schema again past ten seconds, of `sqlite_schema` whole, which at 15 s is
  each read: a row read of each table, index and trigger the database holds. That read is not
  spared at the idle pace: a change of the schema — a table made again, a trigger dropped by a
  migration — is told by it alone, as another epoch of the log, which marks every view of the
  store's tables. A read writes nothing where the log did not move, but the alarm armed again. On a Durable Object each is an
  alarm's request, and, where the object was let go of between two — Cloudflare's documentation
  says one with no timer, I/O or `waitUntil` pending may hibernate ten seconds after its last
  event, which an idle authority has none of — a start: the object made again, which reads the
  views' rows whole but their bodies, twice (what each holds, then the rows), parses what each
  read, and reads the shared views' rows and its meta, before the read. An object that opened its
  database itself (`reactiveDb`) asks it besides, as each life starts, whether its log stands as
  it is made — one read — and prunes it no sooner than a life that stayed would have: the time of
  its last prune is kept in its storage, so a start at the idle pace sends no prune of its own.
  `stats()` counts them
  (`personalIdleReads`), and those that brought a change (`personalIdleChanges`): what they buy.
- **The log.** A page of a log holds its changes in order, a monotonic `head`, the retained log's
  `floor`, and an `epoch` naming that log. A change names its rows by the keys of their table,
  before and after where the log keeps them, or its table alone. A change whose images no longer
  hold the table's keys renders again what read the table, conservatively: it does not stall the
  cursor. A new epoch or a cursor behind the retained floor renders again whatever read the log's
  tables. The cursor advances only with successful ingestion. A read of a page of the log answers
  within the authority's call timeout (`timeoutMs`, five seconds unless given), or it is a failed
  read, retried from the same cursor: one that never answers would else hold every later read, the
  host's alarm and each `poke()` behind it. A change names its rows in the change log alone: the
  authority keeps no version of a followed row.
- **A start.** The authority keeps its cursor in each log — the log's epoch, and the last change it
  read of it — in its own database, by the store's name (`log_place:<store>` of its `meta`), saved
  after the commit of what a read told and never before it. One that starts again over that
  database — a Durable Object made again of its storage, an authority of Node over its `stateDir`
  — reads on from there at its first read of the log: what the log gained while no authority ran
  enters as any change does, and where the log did not move nothing is committed — the revision
  stays, and no view it kept is evaluated again before it is asked for. The cursor is read at that
  first read and not before: a start reads neither it nor a log, and a first render waits for
  neither — but for a kept render of a personal view kept from before the start, which waits for
  one read of the logs, a second at most, before it is answered of what was kept ([Personal
  views](#personal-views)). The first read of an authority that kept no cursor — one of memory alone, a store it
  follows for the first time — or whose log is another than its cursor is of — a new epoch, a
  cursor behind the retained floor, a head behind the cursor, an entry at the cursor written
  after the cursor was kept (a database restored, below) — renders again whatever read the log's
  tables, once: it is one commit, of each table of the store whole. An authority that ends
  between a commit and the save of its cursor reads the same page of the log again as it starts,
  and renders what read it once more than it need: no change is lost. What is kept that reads as
  no cursor is taken for none. The cursor of a store the database declares no more stays as it
  was kept. A database of `reactiveDb`'s in D1 starts the same way: its host reads what the D1
  holds of the log as the authority starts, and writes nothing where that is what `captureSql()`
  makes ([Drizzle tables in D1](#drizzle-tables-in-d1)) — the triggers stand as they were and no
  entry is logged, so the cursor reads on. Where the host makes the log — a first start, a table a
  migration made again, a schema whose tables or keys changed — it logs an entry of each table
  with the triggers, and that start renders again whatever read its tables, once.
- **A database restored.** A database put back as it was at a past time — D1's Time Travel, a
  restore of PostgreSQL — has its log put back with it, of the same epoch, its head behind the
  cursor: an authority that reads the log then renders again whatever read its tables. Once the
  database is written past the cursor the head says nothing, and the entries numbered up to the
  cursor are others than the authority read. So the cursor is kept with the log's own clock as
  the read reached it — the database's, in milliseconds, which stamps each entry as it is
  written: the read's, or the stamp of the last entry it read where that is later — and the first
  read after a start asks one entry back. An entry numbered as the cursor and stamped after it is
  of another history: the read renders again whatever read the log's tables, once, as of a new
  epoch. One stamped as the cursor or before it is the entry the authority read, told no more.
  It is the same statement, of one row more, and no other read of the log. Nothing is held to
  the clock where the log holds no entry numbered as the cursor — one a prune let go of, an hour
  after it was written of a database of `reactiveDb`'s, or one more than a turn of the
  authority's reads behind the head, whose page is of tables whole — nor of a store that tells
  no time, a cursor kept with none, or a database whose clock was set back past the time
  between; and an authority that runs through a restore tells it by the head alone: the entry is
  asked back at a start's first read, and at none after. So after restoring a database to a past
  time, make its log anew: drop it — `_rs_changes` in D1, the log's schema (`reactive_state`, or
  the follow's `namespace`) in PostgreSQL — and run the statements of `captureSql()` again, for a
  new epoch, of which every authority renders again whatever read the store's tables.
- **Consistency and cost.** A frame names the revision at the start of its evaluation; data newer
  than that revision is corrected again when its log entries arrive. Nothing promises a snapshot of
  several statements, or a transaction spanning databases. A render's statements hold the
  authority's queue as the rest of its code does, so a slow database delays other work on the same
  object: use one object per coordination scope. No extra gate or read of a log is added before
  the static shell's first byte; a kept render of a personal view waits for one where no read of
  late stands behind the view, a second at most, in place of an evaluation.
- **One database to a follow.** Give a follow's `client` connections of one database alone — a
  pool and a client of it, say: its store reads the log through the last one given as the
  authority starts, and a state bound to a row reads and writes through the last one given at all.
  Of two databases, a render read through the first is not rendered again when it changes, as its
  changes are logged in the database the store does not read. Follow each database with a follow
  of its own, of its own store (`followDrizzle(schema, { store })`).
- **What it refuses.** A value `followDrizzle` did not answer — a copy of the follow, a
  database —, no follow at all, two follows of one store's name, one follow given twice, and two
  follows whose schemas export a table by one name, of which one database would let the second
  hide the first.

### A statement's own changes

D1 counts what a trigger writes in a write's `meta.changes` — of a table the log follows, a row
inserted answers two — so code that asks a write for an exact count, as a claim or a compare-and-set
does (`meta.changes === 1`), reads its own write as another's. `ownChanges(binding)`
(`./own-changes`) is the D1 binding, and each session it opens (`withSession`), whose `run()` and
`all()` answer each statement's own changes instead. `reactiveDb`'s `orm` writes through it, and a
Worker of the application's that writes followed tables through a Drizzle of its own wraps its
binding the same way:

```ts
import { ownChanges } from '@arkorlab/reactive-state/own-changes';
import { drizzle } from 'drizzle-orm/d1';

const orm = drizzle(ownChanges(env.DB), { schema });
```

- **What is counted.** A statement that begins with `INSERT`, `UPDATE`, `DELETE` or `REPLACE`, a
  `WITH` of more than reads before one, or a text this reads not (of several statements, of a byte
  order mark, or of no word first) runs through `run()` or `all()` as one batch of three, a read of
  the log's head (its row of `sqlite_sequence`) and of SQLite's `changes()` either side of it: one
  transaction and one query of D1's, the round trip the statement took alone. A statement D1
  answers none of of the three, as of a text it reads as blank, it ran none of, and it is sent
  again as it is. A batch's statements are read the same way, one read between two counted in a
  row, its answers in its order: of none of a blank statement, which D1 answers none of either. The
  reads' answers are told apart by their columns' names (`_rs_head`, `_rs_own`); a batch whose
  answers are not one of each statement it answers is answered as D1 gave it, of none of the reads,
  and the binding says so once.
- **What it answers.** D1's answer of its count less the rows the log gained, where D1 counted more
  than the statement's direct changes, as SQLite's whole count does (`total_changes()`); of D1's
  count as it is where D1 counted the direct changes alone, as `changes()` does, which hold no
  trigger's rows, or where the log gained none. It holds whichever way a D1 counts: Miniflare's
  counts a trigger's rows, and Cloudflare's documentation says of production's only "the number of
  changes made to the database". A cascade's rows and those of the application's own triggers stay
  in the count, as D1 counted them. Where D1 counted fewer than the log gained past the direct
  changes, which no count of SQLite's is, the answer is D1's as it is, and the binding says so once.
  The read of `changes()` beside a statement is its direct count as long as D1 runs nothing of its
  own between a batch's statements, which its documentation's word — each statement executes
  "sequentially, non-concurrently", in one transaction — is taken for.
- **What runs as it is.** `raw()` and `first()`, which answer no count; a statement of any other
  word (`SELECT`, `VALUES`, `EXPLAIN`, `PRAGMA`, `CREATE`, `DROP` and the rest) — a `DROP TABLE`
  of foreign keys on deletes its rows first, a child's of a cascade too, and answers D1's count of
  them as it is, with the rows the child's triggers log; a text of no word, of white space as
  JavaScript reads it (`\s`, which D1 trims) and of comments alone, which is of no statement; a
  statement that writes the log itself (`_rs_changes`), the package's own writer's — a
  write of a table whose value or condition names the log is counted; a statement the binding did
  not make, in a batch of its too; and `exec`, `dump` and `getBookmark`. `rows_written`,
  `changed_db` and `last_row_id` stay D1's: the log's rows are rows written all the same, and an
  operation's proof that a write wrote nothing reads them so.
- **A database of no log.** A database of no `sqlite_sequence` holds no log, whose key is
  `AUTOINCREMENT`: D1 refuses the batch's read of the head, which then ran none of its statements,
  and the statement runs as it is. Each counted statement asks again, so that the first write once
  a log is made is counted: until then, each costs one refused batch more. A database wrangler
  migrates holds `sqlite_sequence` from its first migration, as its `d1_migrations` is
  `AUTOINCREMENT`; one Drizzle's migrator migrates, as `reactive dev`'s file is, holds none before
  its log, as `__drizzle_migrations` is not.
- **Wrap the binding, then follow it**: `follow.client(ownChanges(binding))`, as `reactiveDb`
  does, so that a render's reads stay the follow's to note, and an operation's proof that a write
  wrote nothing reads the write alone. Around the follow's client, each counted write would reach
  the follow between the head's two reads, a batch of three an operation would be told of for its
  one statement, its proof read of the reads' answers beside the write's: `ownChanges` refuses the
  follow's client, and a session of it.

### What the authority says of what it follows

A read of a table whole renders the same as a read of its rows, and a render for a change that shows
nothing sends a page nothing, so neither shows on a page. `stats()` of the authority (`GET
/api/stats` on Node, the object's `stats()` on Cloudflare) says, since it started, in `follow`:

- `reads`, of each followed table: how many reads named rows (`keyed`) and how many read it whole
  (`whole`), of a render's, a shared render's or a guard's statements. A statement of three values in
  a list makes three. `whole` above zero says a statement reached the table by no condition: a table
  of a join on D1 no parameter reaches, which a page's and a shared render read whole and a stream's
  may name by a candidate, a condition of no key, or a plan that failed, of which the follow warns. At zero it says what was read
  was read by rows, not that nothing else renders it again: see `table`.
- `rendersAgain`, of each page's root and each table: how many times a commit woke an open stream to
  render it again, by why. `row` says it read what changed. `whole` says it read the table
  whole, and `table` that the log tells of the table alone: those may have rendered for nothing. A
  commit that lands while the stream renders wakes it uncounted, a stream that cannot keep up counts
  each commit and renders once, and a shared view's stream is not counted: `reads` says what it read.
- `timed`, of each page's root: how many of its renders — a session's, a visitor's of none — read
  first what no commit announces the change of, by that read's name: `Date.now()`, `new Date()`,
  `Date()`, `Math.random()`, `fetch()`, `crypto.randomUUID()`, `crypto.getRandomValues()`,
  `performance.now()`, `a statement that reads the database's own clock or chance`, or, of D1, `a
  statement of no plan whose words do not say it reads followed tables alone`, with nothing of its
  text. A render is counted once, by its first such read: one that defers parts, by what its first
  step read, or else its parts. A component the memo hands a render counts as evaluating it would
  have. The framework's own clock, by which a session's expiry is judged as the code reads its
  user, counts never. A view every visitor shares is never counted — such a read makes it the
  request's — nor a shell's probe of its parts for a visitor of no session, which serves no render.

`REACTIVE_DIAGNOSTICS=on` in the authority's environment writes the same to its log, as a line that
begins `reactive-state diagnostics:`, and beside it the personal views' counts (`personal`,
[Personal views](#personal-views)): how many are kept, and each `personal*` count of `stats()` by
its name — why the kept renders evaluated in their turn were evaluated among them. It is written at
most once a minute, of a minute in which something was counted, as a call of the authority's queue
ends: a line never stops part way through a render. A read of the logs at the streams' pace that
brings nothing writes none; one that brings a change commits it in a call of the queue, whose end
writes the line as any call's does. What is counted outside the queue ends no call — a kept render
answered of what is kept, a read of the logs at the idle pace, on a Durable Object its alarm's — and
asks for the line itself where a minute has passed since the last: it is written a turn of the event
loop after, once the answer is out, where no call of the queue is under way then, and as that call
ends otherwise. So an authority whose only work is answering kept renders writes it too; what an
answer pays for it is one comparison of the clock, and nothing it awaits. What was counted since the
last line waits for the next call, answer or idle read. A Durable Object's counts start again with
the object. It holds tables, components, the names of reads and counts, and no value a read named
nor a statement's text: a key's text never reaches the log; of the personal views, counts alone — no
user, session, root, props or fence. Counting adds no I/O to a render; the log is off unless asked
for.

### Refusals and faults

`requireUser()` answers the session's user, `{ id }`, or refuses (401); `forbidden(message?)`
refuses (403); and `refuse(code, message?)` (`./server`) refuses a server operation with a code of
the application's own (422): a capital, then capitals, digits or `_`, 64 at most, and none of the
authority's — no code the authority answers anywhere, its routes', views' and sessions' as well as
the Refusals table's (`src/refusal-codes.ts` lists them), nor any under `OPERATION_` or
`AUTHORITY_`, which is a `TypeError`. A page reads the code of a refused operation's error with
`operationRefusal` (`./react`, `./next`); an error-tracking hook imports it from `./outcome`,
which pulls in nothing else. Thrown as a component renders, as a write is replayed or
as a route's middleware runs, `refuse` refuses that as the authority's other refusals do, 422 with
the code; its message is `Refused: <CODE>.` where none is given. Those are the authority's
refusals, and keep their status whichever copy of the package threw them. Anything else
a component throws is a fault: the render fails (500), and a page reads again rather than loses its
access over it. In a server operation, anything else the application's code throws — its own checks
of what it was sent — rejects the operation (422), unless a statement of the application's own
tables may have landed by then, which makes it a failure (500 `OPERATION_FAILED`,
[Running a server operation](#running-a-server-operation)). A read or a write that failed otherwise
— the storage, a statement the follow refuses in a render — is the call's fault, whatever the code
did with it: caught, it would otherwise become a refusal, or an answer read wrong.

A site refusal discards every nested client instance already walked within the refused subtree
from both the frame's view and the signed subscription baseline. Earlier siblings remain present,
and dependencies read before refusal remain watched so the site can recover.

### Running the application's code

The database and `requireUser` are read inside the authority alone, while it renders a component,
replays one for a write, or runs a server operation, and throw anywhere else. Each call is one
evaluation — an `AsyncLocalStorage`, kept under a global symbol so that the engine and an
application that load copies of this package of their own share it — closed once the call settles,
so a timer or a promise the code left behind reads nothing. A call that has not settled in 5 s
(`timeoutMs`) is a fault, and the authority's one queue moves on — a call that waits, that is: a
loop it runs holds the thread, which no timer interrupts. A server operation holds no queue while
it runs, and its time bounds its run alone. A server operation's statements that may
write the application's own tables are refused once its time is up. On Cloudflare the platform's
CPU limit ends it; in Node nothing does, as with any of the application's server code. A deferred render's
outer tree and parts share one absolute deadline: the second step spends only the time remaining
from the first, including the gap before it starts. Parts starting after expiry execute no
application code. Shared-child probes use the enclosing render's deadline: a new or dirty child
gets no fresh time allowance, and no later probe starts after that deadline.

**`onError`.** The authority writes what it meets to the log, and an application that wants it
elsewhere gives `onError(error, event)`: an option of `Engine`, `startAuthority` and
`authorityObject`'s second argument, typed `OnError` and `AuthorityErrorEvent` (`./authority`); on
a Durable Object the hook may also take a third parameter, the object's environment
(`onError(error, event, env)`, where a reporter finds its key), and is typed by
`AuthorityObjectOptions['onError']`. Where it
is given it is called in place of the authority's own `console.error` of that; without it the
logging is as it was. It is told of what a server operation's code threw that is not the authority's
own refusal — a plain throw (answered 422 `OPERATION_REJECTED`) and a fault (its time, the
storage's) alike — as `{ kind: 'operation', module, name, operationId }`; of a render's fault, as
`{ kind: 'render', component }`, from the engine, so on either host (a page's, a shared route's, a
shell's — `component` its route's root; not of a resume whose allowance ran out as it evaluated the
shell, which is evaluated again behind it — the parts a session's render deferred, which a resume
of a shell renders too, the replay of a write's, a site's own function of the inputs a view sent);
of a route's guard that
threw, as `{ kind: 'route', route }`; of a followed store's change log that could not be read,
ingested or scheduled, as `{ kind: 'log' }`; and of a commit listener that threw (`'commit'`) and a
shared view whose artifacts could not be made (`'shared-view'`); on Node, also of the change log of
a database that holds its own connections, when reading or pruning it failed (`'log'`). Each failure
is told of once, where it happens — a change log's read once, however many wait on it, and an error
thrown again by another call each time — and on a later turn than the one that met it, so that every
answer and log of the fault is made before the hook runs: a hook that changes the error changes no
answer. A refusal (`refuse`, `forbidden`, `requireUser`'s 401) is reported to
nobody. A hook that throws, or rejects, is logged with `console.error` and changes no answer; on a
Durable Object a promise it returns is given to `ctx.waitUntil`, which keeps the object for up to 15
minutes, or until it settles. A host's own log of a request it answered 500 stays. The compile does
not write `onError` into `authority.mts`: a host gives it.

The authority loads the application's modules as they are. Node strips their types and does nothing
more, so a module that holds an `enum`, a parameter property, an assertion in angle brackets
(`<T>value`) or a decorator fails as it loads
(`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`), where a Durable Object's bundle would transform it: set
`erasableSyntaxOnly` in the application's tsconfig, as this repository's base one does, and the type
check refuses that syntax before either runs it. A Durable Object's bundle resolves `@/` through the
nearest `tsconfig.json`'s `paths`, as Next.js does. Node reads no tsconfig, so
`registerPaths(tsconfig)` (`./authority`), loaded with `node --import` before anything imports the
programs, resolves the application's specifiers through `module.registerHooks` as TypeScript does:
by the configuration's `paths` and `baseUrl`, its own or inherited through `extends`, each target of
an alias that is a declaration passed over; a TypeScript file before a JavaScript one, `./x.js` read
as `./x.ts`; a specifier without its extension, or naming a directory, completed as TypeScript
completes it; and a JSON document imported without an attribute as a module whose default is the
document. It refuses a `.tsx` or `.jsx` file — Node runs no JSX, and no module the authority needs
holds any — and leaves a package's own modules to be resolved as its `package.json` says.

`server-only` is an empty module in both hosts, as it is in Next.js's server bundles, whichever
module imports or requires it — the application's or a package's — and whether or not the package is
installed: in Node through `registerPaths`, on Cloudflare through the adapter's bundle of the
object. A module that imports it loads in the authority, where it is the marker the compiler reads
(`server`, above) and nothing more. `client-only` and the package's subpaths are not answered so.

## Next.js

`./next` is what the files a compile writes call, on the application's server:

- **`renderRoot({ component, props, elements, update, view })`**, which each root entry calls. It
  reads the session's cookie first — while a page's shell is prerendered that never resolves, which
  leaves the root to the request — copies the props as JSON (an `undefined` prop left out, anything
  JSON would carry otherwise refused, and props past the JSON one request carries refused as they
  are copied, with a `TypeError`, where the authority would refuse the render past 1 MiB:
  [Running a server operation](#running-a-server-operation)), and asks the authority to render the
  root, once. It renders
  the tree with the compile's `elements` and wraps it in a `LiveRoot`, with the frame, the root's
  status, the `update` and `view` Server Functions, the event stream's path (`EVENTS_PATH`), and a
  digest of the session's id — never the id, which is the `HttpOnly` cookie. A root the session may not see
  renders nothing inside its `LiveRoot`, which keeps following it. A refusal to render it at all
  (`BUILD_MISMATCH`, `UNKNOWN_COMPONENT`), or an authority that does not answer, is thrown, for the
  route's error boundary to show. Handed the `session` its entry read — a root the deployment's
  cache keeps — it reads no cookie, as nothing inside `'use cache: remote'` may; handed the
  compile's `expire` and `forget`, it hands them on to the `LiveRoot`
  ([Roots kept in the deployment's cache](#roots-kept-in-the-deployments-cache)).
- **The renderer of the tree** is generic: an element is made as JSX makes one (`jsx` of its tag,
  with the props the authority rendered as they are — a `__proto__` among them its own, which
  `createElement` would copy by assignment as the props' prototype); a module's export is
  `elements.modules['next/link#default']`; a component with state is
  `elements.clients['components/todo-row']`, given its part with its slots and its sites' contents
  rendered; an action prop
  is `elements.actions['actions/todos#deleteTodo']`, bound to its arguments; a component's output is
  a fragment under its key. Keys stay where the authority kept them, so React keeps what each row
  holds when the tree comes again. A name the import map lacks throws: compile the application
  again.
  Several missing deferred parts in one Suspense boundary keep one copy of its fallback while
  the root resyncs. The first missing part shows it, successful siblings keep their frames, and
  separate boundaries keep their own fallbacks. Server-component replays make the same selection;
  a later complete rendering replaces the fallback.
- **`updateField(input)`**, which the compile's `update` Server Function calls: it checks what it is
  sent — anyone can post to a Server Function — and hands the write on, answering a `Result`, since
  an error thrown across the RSC boundary loses its status.
- **`viewRoot(input, elements)`**, which the compile's `view` Server Function calls: it checks what
  it is sent — the frame's subscription, of 4096 characters at most, and a view of JSON, of 64
  parts, 16 sites each and 2048 bytes in UTF-8 at most, each site's inputs an object, the limits the
  authority reads a view by (`VIEW_LIMITS`; 400 `INVALID_VIEW` otherwise). The complete view is
  checked against that byte budget before canonical serialization expands any sparse arrays. It asks the authority to
  render the root the subscription names for that view, and answers `{ status, frame, children }`,
  the tree rendered as `renderRoot` renders it, or the refusal, as a `Result`. React carries JSX
  across a Server Function's answer as it carries a Client Component's props, and the components the
  page decodes are those it shows, which keep what they hold.
- **`operate(module, name, args, build)`**, which each `'use server'` stub calls. An argument
  crosses as JSON, or a `FormData` as its text entries — React's own `$ACTION_` fields left out, a
  file refused, 64 entries and 16 KiB at most. The arguments of a call are copied within one
  budget, the bytes of its forms counted in it, and a call past it is refused with a `TypeError`
  before the session is read ([Running a server operation](#running-a-server-operation)). The
  operation's id is made here,
  `crypto.randomUUID()`, never by the browser, whose id could name another session's operation.
  Before the first call it runs the application's preparation of the operation
  (`prepareOperation`), once, for a request whose session source — the application's own, which a
  build that prepares must name — authenticates it with an unexpired assertion: its JSON answer
  goes with the call, which a resend carries as it is ([Preparing an operation on the application's
  server](#preparing-an-operation-on-the-applications-server)). A call whose outcome is unknown — a
  fault of the authority's (5xx), or no answer — is sent again under the same id, three more times
  at most, after 200 ms and twice as long each time; a refusal
  is not, and an outcome once unknown stays unknown, though a resend is refused: the session may
  have ended meanwhile, with the record of the first attempt. Where the build keeps its roots in the
  deployment's cache (the stub's `kept`), an operation that ran first expires the session's kept
  roots at once (`revalidateTag(tag, { expire: 0 })`, which leaves the browser the pages it
  prefetched where the `refresh()` follows); a refusal and an unknown outcome expire nothing
  ([What expires them](#roots-kept-in-the-deployments-cache)). Once the operation has run,
  `operate` hands the change of the session it asked for (`changeSession`) to the application's
  `sessionChange` applier, awaited, where it asked for one ([Changing the session from an operation](#changing-the-session-from-an-operation)),
  and calls `refresh()` (`next/cache`), so that the route is rendered
  again in the same answer, and returns the operation's result; otherwise it throws an `OperationError`, whose `outcome` is
  `'refused'` or `'unknown'`, with its `status` and `code`. Its `digest` says the outcome and the
  code too (`REACTIVE_STATE_OPERATION;<outcome>;<code>`): Next.js keeps an error's own digest across
  the RSC boundary while production hides its message, so a page's error boundary tells a refused
  operation from one that may have run with `operationOutcome(error)` (`./react`), as the fixture's
  `src/app/error.tsx` does, and reads the code a refused one was named by with
  `operationRefusal(error)` (`./react`, `./next`): `{ code }`, or nothing of an outcome unknown. A
  Server Function whose answer never reached the page has no such digest, and is neither.
- **`authority()`** is the authority this deployment has, decided as each call is made: the Durable
  Object bound as `REACTIVE_AUTHORITY` — read from the resources the platform publishes
  (`Symbol.for('upwind.resources')`, version 1), since `next build` runs in Node and has none — and
  told the deployment (`NEXT_DEPLOYMENT_ID`); else the Node authority at `REACTIVE_ENGINE_URL`, with
  `REACTIVE_ENGINE_TOKEN`; else none, and every call is answered 503 `AUTHORITY_NOT_CONFIGURED`.
  The object is placed, when it is first made, near where `REACTIVE_AUTHORITY_LOCATION` says
  (`wnam`, `apac`, … as Cloudflare's `locationHint` takes them) — near the data an application's
  components read, where that is elsewhere than its visitors; Cloudflare reads the hint on the
  object's first use alone, and never moves an object after.
  **`requestSession(source?)`** is the session the request is of: the application's own, where it
  is given the application's session source (`SessionSource`), else the one the demo's cookie names.
  What the compile writes hands the source on; code of the application's own that asks for the
  session hands it its source as well.
- **`sessionKey(secret, appSessionId)`** and **`endSession(key)`**: what an application that signs
  its users in itself calls from its own server — the key it asserts a session under, of its own
  sign-in's session id, and the end of every session asserted under it, as its sign-out.
- **`authorityRefusal(error)`**: the authority's refusal — `{ status, code }` — an error a root's
  render threw says, or nothing for any other error: what an application that renders something
  else in the root's place on an outage catches it by ([Prefetchable roots](#prefetchable-roots)).
- **`keptRootTag(session)`** and **`expireKeptRoots(source?)`**: the tag the deployment's cache
  keeps the roots of an application's own session under — its bucket's, one of 1,024 — and their
  expiry, of the request's session, from a Server Action of the application's own
  ([Roots kept in the deployment's cache](#roots-kept-in-the-deployments-cache)).
- **`keptUserTag(user)`** and **`expireKeptRootsOfUser(user)`**: the tag the deployment's cache
  keeps the roots of every session of a user under — the user's bucket's, one of 1,024 — and their
  expiry at once, from a Server Action or a route handler, where the application takes the reader's
  access away, or grants it, while the session stays — as it must wherever that access is decided by
  what the authority does not follow: the authority answers a view it keeps for up to a day
  ([Personal views](#personal-views)).
- **`keptSessionOf(session)`**: the session the deployment's cache may keep the roots of — an
  application's own before its `expires` — or none, which a kept root's entry asks inside its
  private cache ([Roots kept in the deployment's cache](#roots-kept-in-the-deployments-cache)).

### The application's own sessions

An application that signs its users in itself names how its server reads that sign-in
(`withReactiveState(nextConfig, { session: '@/session#session' })`, `--session`): a function, run
on the application's server in a page's render and in a route's handler alike, that answers the
session it vouches for — `{ id, user, expires }`, the key it asserts the session under (`sessionKey`, an
HMAC of its own sign-in's session id, never that id or its bearer), the user, and when it expires —
or `null` for a request of none. It reads the request's cookies as the sign-in does, and never
`connection()`, which a root a link's prefetch carries may not wait for. It may read the clock — to
check its sign-in's expiry, say — inside a cache, in a Server Function and in a route's handler;
anywhere else in a page's render, Next.js reports a read of the clock as it prerenders the page for
a link's runtime prefetch (`Date.now()` "while prerendering"), and stops the prefetch there. The
compile reads it inside a private cache wherever a link's prefetch carries a root (`prefetch`) — a
kept root's entry once a render, in its own private function, whose answer it hands the render
whether it keeps the root or not ([Roots kept in the deployment's
cache](#roots-kept-in-the-deployments-cache)). A root no private cache holds — of a build of no
`prefetch`, or of a route every visitor shares — reads it in its page's render, outside any cache:
a source read there reads the clock after `await io()` (`next/cache`), which Next.js answers at once
inside a cache and holds back in a prerender, so that what follows it is left to the request, as
that root's render is anyway. The compile writes it into
every caller (`<out>/request-session.ts`, re-exported by the elements, the Server Functions, the
stubs and the route), and the registry says the authority is to admit such sessions
(`export const sessions = 'asserted'`), which the authority's host hands on. A module of the
application's own at `<src>/request-session.ts` — a `'use server'` module, a hook module — would
be written where that re-export is, and is refused: name it otherwise.

Such a session crosses to the authority beside each call of the application's server — over the
binding, or to the Node authority in `x-reactive-session` beside its internal token — and the
browser never chooses one: no route of the browser's opens a session. The authority keeps nothing
of it, so that admitting one writes nothing: it is a session while it has not expired and its key
was not ended, under the id `app.<key>.<user>`, so that one key's users are each a session of their
own. One asserted to expire more than thirty days on is none: the application asserts its
sign-in's session to the nearer end — anew with each call, as it does. `endSession(key)` ends
every session asserted under the key in a commit whose resource (`session-key:<key>`) ends each
stream of one with `revoked`, and keeps the key ended for thirty days: past every session admitted
under it before. After that, what the application's server asserts under the key is a session
again: the application's own sign-in, which signed it out, asserts none. The receipts of an
asserted session's operations are kept a day, swept beside each receipt written, an operation's
that committed nothing too. An authority of the demo's sessions ends no key (404
`NO_ASSERTED_SESSIONS`). A stream of an asserted session
says `renew` five minutes at most after it opens — not `revoked` — and its page opens it again at
once, through the application's route, which asks the application whether its session still stands:
an application that ends a session without calling `endSession` is heard of within that while.
An open stream also says `renew`, in the Node authority's as in the object's, when a read it asked
for is refused the session once the assertion's own absolute expiry has come, by the clock the
authority judges sessions by (`clock`, `Date.now` unless given): the read waited in the
authority's queue and ran after the expiry, which is no end of the key, so the page asks the
application again; a refusal before the expiry (`endSession`) still says `revoked`. A successful
read that finishes at or after the renewal deadline sends no late frame; it renews the stream
instead. Other refusals keep their usual behavior. What the authority keeps is the user's: the
user's views of the roots a kept render evaluated, which any session of the user is answered of
while that session lasts ([Personal views](#personal-views)).

Where an application names its sessions so, the demo's sign-in is gone: the route answers no
`session` path (404), and the authority refuses a demo sign-in (404 `NO_DEMO_SESSIONS`).

### Changing the session from an operation

A server operation may need the application's own session to change once it has run — taking an
invitation up switches the active team. The authority holds no session or cookie of the
application's, so the operation asks, and the application's server applies the change as the
answer reaches it. `changeSession(change)` (`./server`) asks, and the application names its
applier the way it names its session source (`withReactiveState(nextConfig, { sessionChange:
'@/reactive/session#applySessionChange' })`, `--session-change`):

In `src/reactive/actions/team.ts`, a `'use server'` module the authority runs:

```ts
import { changeSession } from '@arkorlab/reactive-state/server';

export async function acceptInvitation(token: string): Promise<void> {
  const teamId = await orm.transaction(async (tx) => {
    /* … */
  });
  changeSession({ activeTeam: teamId });
}
```

```ts
import type { SessionChange } from '@arkorlab/reactive-state/next';
// src/reactive/session.ts — run on the application's server
import { cookies } from 'next/headers';

export const applySessionChange: SessionChange = async (change) => {
  (await cookies()).set('active-team', String((change as { activeTeam: string }).activeTeam));
};
```

- **The call.** `change` is JSON of 4 KiB at most in UTF-8 once serialised — a value that holds more
  than 4096 values, a shared object counted at each place it stands, is refused as it is copied —
  and an operation calls `changeSession` once in its run: by its own code, or by code of the run
  that outlives it while the run goes on. A transaction of the application's own tables is one the
  authority cannot follow to its end from where the change is asked, so the call is refused while a
  transaction the operation opened on its PGlite is open — the state its own last statement left
  the session in, not another operation's — or a connection it checked out of a pool is in one,
  however the transaction was opened: Drizzle's `transaction`, a `BEGIN` or `START TRANSACTION` of
  any form, a text of several statements. So is a call made while a statement or transaction of
  the operation's own is sent and not yet answered, transactional or not: an awaited statement is
  over by the time the code goes on, so the refusal meets only code that calls without awaiting.
  Call it once they have returned. A pool connection is looked at by the operation that checked it
  out: another operation that uses a connection it did not check out is not refused for it. A
  submittable (`pg`'s `Query`) counts as under way until its callback runs, or it emits `end` or an
  error; one that does neither, as a cursor closed early, keeps the call refused. A connection the
  operation did not check out itself is not looked at. A second call, a change that is no JSON or
  is larger, a call from anywhere but a server operation's run — a component's render, a route's
  middleware, a shared view, code outside the authority — and a call once the run has answered or
  timed out, from a timer or a transaction it left running, are a `TypeError`, as the others are.
  The `TypeError` is the caller's: an operation's code that leaves it refuses the operation as any
  other error.
- **What is kept.** The change is kept with the operation's answer, in its receipt: a resend of the
  same operation id answers the same change, after a restart as well, and the operation does not
  run again. Only an operation that succeeds carries its change. One that refuses, throws, or
  faults carries none, and neither does the answer of its resend; a call the application's code
  made before the refusal is let go of.
- **Where it is applied.** `operate` (`./next`) hands the change to the applier, awaited, once the
  answer has come and before it calls `refresh()`, so that the route renders again with the new
  session. The change travels as the optional `sessionChange` of the operation's receipt, over the
  Node authority's HTTP and the Durable Object's RPC alike; an answer without it is as valid as it
  was.
- **What goes wrong.** A change that arrives where the application names no applier is logged
  (`console.error`) and otherwise ignored: the operation already succeeded. An applier that throws
  is logged and thrown, and is the Server Action's error: the operation ran all the same, its
  route is not rendered again — save where the build keeps its roots in the deployment's cache, as
  the expiry of the session's kept roots before the applier has the error's answer render it — and
  a resend by the same id would run it no more. Next.js's own
  control flow — the applier's `redirect()` or `notFound()` — passes through unlogged, as it does
  anywhere. No change is applied on any failure or refusal.

### Preparing an operation on the application's server

A server operation may need what only the application's own server can look up — a lookup made
with a token that server alone holds, and refreshes. The authority holds none of the application's
context and makes no call of its own to the outside, so the application's server looks it up, and
only the result goes to the authority. The application names a hook that runs before the stub's
Server Action calls the authority, the way it names its session source
(`withReactiveState(nextConfig, { prepareOperation: '@/reactive/session#prepareOperation' })`,
`--prepare-operation`); it mirrors `sessionChange`, which runs after the operation. It requires
the application's own session source (`session`, `--session`): a compile that names a preparation
without one is refused, and so is a stub's `operate` that is handed a hook and no source. The
operation reads the hook's answer with `prepared()` (`./server`).

In `src/reactive/session.ts`, run on the application's server:

```ts
import type { OperationPreparation } from '@arkorlab/reactive-state/next';

export const prepareOperation: OperationPreparation = async ({ module, name, args }) => {
  if (module !== 'reactive/actions/members' || name !== 'invite') return undefined;
  const [login] = args as [string];
  return { account: await githubAccountOf(login) }; // with the inviter's own token
};
```

In `src/reactive/actions/members.ts`, a `'use server'` module the authority runs:

```ts
'use server';

import { prepared } from '@arkorlab/reactive-state/server';

export async function invite(login: string): Promise<void> {
  const { account } = prepared() as { account: { id: number } };
  /* … */
}
```

- **The hook.** It is handed `{ module, name, args }`: the module's id — its path under the compile's
  source directory (`src` unless said), without the extension: `reactive/actions/members` of
  `src/reactive/actions/members.ts` — the export's name, and the arguments as the operation will read
  them — copies, JSON as it crosses, a form as a `FormData` of its text entries — so that what it
  does to them changes nothing that is sent. It runs once for a call, after the arguments are
  encoded (a file, or a form past its limits, is refused first), after the application's session
  source authenticates the request and asserts a session that has not expired: where the source
  answers none, or an assertion past its `expires`, the call is refused as 401 `UNAUTHENTICATED`
  (`OperationError`), the hook does not run and nothing is sent. The hook runs before the
  authority's own checks of the operation, so it authorizes the caller for the operation and the
  resource before it reads protected context, and it only reads: a state change belongs in the
  authorized operation. It answers JSON of any type, or `undefined` for none. A resend of a call
  whose outcome is unknown carries the same preparation; the hook does not run again.
  The compile writes a re-export of the hook beside
  `<out>/request-session.ts` (`operation-preparation.mjs` and its declaration, `.d.mts`, named
  otherwise where the name is taken). The generated preparation function imports this re-export
  when called. A render loads the application's hook module if it also provides the session source
  or change applier, which `<out>/request-session.ts` re-exports statically. Put the preparation
  in a separate module to defer its top-level work until an operation needs it.
- **The answer.** JSON of 4 KiB at most in UTF-8 (`PREPARED_LIMIT`); anything else — a function, a
  `Date`, `NaN`, a cycle, more bytes — is a `TypeError`, and nothing is sent. `null` is an answer.
  It travels as the optional `prepared` of the operation's call, over the Node authority's HTTP and
  the Durable Object's RPC alike; an authority that does not know the field ignores it. It is the
  application's server's own context, like the session: it is no part of what one operation id
  names, so a resend under the same id with another preparation is answered the first receipt, and
  the operation does not run again.
- **Where it is read.** `prepared()` answers the value sent, or `undefined` where none was, inside
  the operation's evaluation — its transaction's body too. Anywhere else — a render, a route's
  middleware, a shared view, code outside any evaluation — it is a `TypeError`, and so it is once
  the operation has settled or timed out: code of a library that outlives the run — a timer it left,
  a callback of a pooled socket — is not handed the preparation of a call that is over.
- **What goes wrong.** A hook that throws is logged (`console.error`, naming the operation, with the
  hook's error; never what was prepared) and thrown as the Server Action's error: the operation is
  not sent, and the route is not rendered
  again. Next.js's own control flow — the hook's `redirect()` or `notFound()` — passes through
  unlogged. The hook's error is never an `OperationError`.
- **What is kept.** The authority keeps none of it: not in the operation's receipt or stored
  outcome, not in a row of `operations` or the SQLite file, not in the event `onError` is told
  (`{ kind, module, name, operationId }`), not in a refusal's message. What the application's own
  code returns or throws is kept as any result is: it should not echo the preparation if that
  holds anything private.

### Prefetchable roots

A root a page renders inside a `<Suspense>` is uncached I/O to Next.js, which a link's prefetch stops
at: a client navigation to it shows the boundary's fallback, and the root once its render answers.
Where the host names a private cache (`prefetch`), each root the request alone renders is rendered
inside one instead — its entry opens with `'use cache: private'` and `cacheLife` — so that a link's
prefetch (`<Link prefetch>`) carries the root's tree and frame, and the navigation shows them at
once. The server keeps nothing of it, and the browser keeps it for `stale` at most — unless the
deployment's cache keeps it too ([Roots kept in the deployment's cache](#roots-kept-in-the-deployments-cache)).
A refusal of the authority's is thrown for, never kept.

The frame a prefetch carried may be older than one the page was told of since: `LiveRoot` shows it
at once all the same (`prefetchable`), and its stream, as it opens, has it rendered again where it
changed — a round trip or two behind. Where the page showed that very root at a newer revision
already, or a field write of the page's own (a state `useReactiveState` binds) committed past the
frame, it shows what it kept of the root in the frame's place, where it kept that (below), and
renders the root again before it shows otherwise, as the page never goes back to a revision of a
root it showed past, nor shows such a write undone. A server operation's write is not among them:
the page hears of it through the route's refresh alone, and a root a link's prefetch carried from
before it shows it a round trip or two behind, as any other change. Of the roots it showed, the page
remembers the newest 256, and for the others the newest revision any of them showed at
(`Page.carriedFloor`). Nor does it show at once a frame that a notice of a view of the user's that
changed told the page is a copy from before the change (`Page.outdated`, [Following a
root](#following-a-root)) — under the revision told, or of that revision and another digest, of the
browser's cache or the deployment's, or of a route the router kept — whatever revision the page
shows: it shows what it kept of the root, where that is not outdated too, or waits for the root
rendered again. So does a root its route shows again from a hidden `<Activity>`, which kept what the
root held: as the route is shown, before the browser paints it, a root whose frame a notice outdated
meanwhile shows nothing of its tree until it is rendered again, and then what that answered, or, of
no answer, its frame (`root-return.ts`). Its tree is not unmounted meanwhile: the root suspends, as
a mount waiting on its catch-up does, and React has the Suspense boundary around it show its
fallback and hide what it showed, mounted still — its elements stay in the document, not displayed,
and its layout effects are cleaned up until it shows again. So what its components hold of their own
— a draft typed there, React's state, which no store of the page's holds — stays, and the answer is
reconciled with it in place, what is under the same keys keeping its state. It needs a boundary
around the root, as a mount that waits does; the root adds none of its own, as a boundary inside it
would change how a page hydrates every root, and React 19.3 hydrates an `<Activity>` beneath a store
whose snapshot moves on hydration, as the page's store does, in a loop. A root's mount has nothing
of the kind to lose, and waits as before; and what unmounts a tree still does: a session that ended
or changed, a root denied — of which the root suspends no more. Each root that renders again first
waits on a catch-up of its own, however many a navigation mounts at once: only an answered one no
root took is let go of, past the newest 16, and every answered one no root took once a notice
changes a floor — a root's, or every root's — past the page's count or not, as streams say their
notices in no order: answered before it, it may show the root as it was. One that slipped by that is
checked as it is taken, and asked anew where a notice read since it answered outdates it. An answer
that a notice read while it was asked may be older than — under that notice's revision, or of it and
another digest — is not shown: the root is asked once more, within the catch-up's same 5 s, and
shows what that answers, a further notice meanwhile notwithstanding, or, of no answer, the first:
notices that keep coming hold no root back for longer.

As a root is let go of — unmounted, or hidden with its route in a hidden `<Activity>`, as Next.js
keeps the routes left last — or another root key is shown in its place, as a search parameter's
navigation keeps the segment and renders its root with other props, the page keeps what it showed of
that root: the frame, and the tree it came with (`Page.keep`, `Page.kept`). Only a prefetchable
root's is kept, of the session the page shows, which the route rendered for the session (its
`status` is `rendered`) and a stream follows, of no dynamic site and no field: a tree rendered for
sites holds for the view it was rendered for alone, and a field is what the page's pending writes
show over, so a root of either renders again first, as above. The `status` is the route's: what the
root showed last is kept as it showed it, a later answer that forbids the root to the session too,
which shows again as nothing. A root mounted again from an older frame of it — a route the router
kept, gone back to — or shown so in another root's place, shows what the page kept at once, where
that is as new as anything the page showed of the root since and as the page's own field writes
(`carriedFloor`), and no notice outdated it, and asks for the root again as it shows: the
authority's answer as it is now — newer, or the root forbidden a reader whose access was taken away,
with no tree — takes its place a round trip later, as a catch-up's would have, the page held for
none of it. Its stream opens with the newest subscription. What a root kept is let go of once that
root shows its root key again — React's second mount in development, a route shown again from a
hidden `<Activity>`, which holds its own state as React keeps it, or the root key back in place —
and stays where another root shows it. Of two renders of a root kept, the newer stays, as the root's
that showed it; of two of one revision, the tree shown last — a render of the route may change a
tree at one revision, one that reads the time, say — still as the first root's, whose showing it
again alone lets it go. The page keeps the 16 roots let go of last, the least recently kept
forgotten, and forgets every one once it shows another session, the session ends, or a reload is
asked for: shown, another session's render newer than the page's own would take the page back to
that session, and drop the operations of this one.

A root a private cache keeps answers the authority's refusal by a throw — an outage among them —
as every root does: an answer the browser kept would last as long as the cache. In production,
what crosses the cache's boundary of the error is its
digest alone: its message is replaced and its `cause` let go of. The digest says the refusal, and
`authorityRefusal(error)` reads it — `{ status, code }`, or nothing for any other error — for an
application that renders something else in the root's place, its previous page, say, rather than
leave the throw to its error boundary. Each prefetch is a render in the authority's one queue, of
the session, the root and its props — the memo's, where nothing it read changed — but of the
application's own session, where the page has the compile's `expire`: it asks for the user's view
the authority keeps (`kept`), which is answered outside the queue, with no evaluation, while nothing
it read has changed: for a day at most to the fence a root kept in the deployment's cache presents,
and for 30 s to a root kept private, which presents none ([Personal views](#personal-views)).

No route of an application that reads its own sessions is a shell ([A shell](#a-shell)): a shell's
gate decides at the edge, before any of the application's code runs, of the demo's cookie alone, and
would take a signed-in visitor for one of none — refused the parts it may see, or let past a root's
guard until its resume. Each route renders as the fifth version's do, and the manifest gives each
the reason.

### Roots kept in the deployment's cache

With `prefetchCache: 'remote'` (`--prefetch-cache remote`), the deployment's cache keeps the render
the private cache keeps for the browser, so that a link's prefetch, a reload, a new tab and a
visitor far from the authority's object are answered from it, and the authority is asked less. On
the host both kinds of `use cache` go through the deployment's cache host — KV, with the cache
authority behind it. It is opt-in.

- **The entry.** A root it keeps has an entry of three functions, none exported but the first (a
  caller could else ask the third for another session's render). The entry awaits the second, a
  function of its own that opens with `'use cache: private'` and `cacheLife` of the `prefetch`
  lifetime, reads the session (`requestSession`) — the one read of the session source a render of
  the entry makes — and answers it as it read it, and beside it the session its roots may be kept
  for (`keptSessionOf`, `./next`): an application's own whose `expires` is after the clock, and none
  otherwise. Inside that private cache the session source's own I/O and a read of the clock are part
  of the cache, as a runtime prefetch includes a private cache's answer (`use-cache-wrapper.js`,
  `cache()` of a `private` kind in a `prerender-runtime` store); read outside any cache, the clock
  aborts the prefetch (Next.js's `Date` extension, `node-environment-extensions/date.js`,
  `io-utils.js`) and the session source's uncached I/O leaves the root out of it. Outside it, the
  entry hands what it answered, with the props, to the third, which opens with
  `'use cache: remote'`, `cacheLife` of the `prefetch` lifetime — held to the same floors: `stale`
  30 s, `revalidate` more than none, `expire` five minutes — and
  `cacheTag(...)` of `keptRootTag(session)` and `keptUserTag(session.user)`, which the entry awaits
  beside the render and calls once both are known, and renders the root for that session
  (`renderRoot({ session, … })`, which then reads no cookie): the render starts before the tags'
  hashes are done, and a runtime prefetch reads and fills a remote cache too. It hands `renderRoot`
  the fence of the user's kept views (`fence`, of `session.user`), which the build's `keptFence`
  answers, read beside the tags — one function of the build's, written once in a module of its own
  (`<out>/kept-fence.ts`) of a build that keeps any root, which every kept root's entry imports
  (under another name where the component's own, or a type its props name, takes `keptFence`):
  Next.js keys a `use cache` function's entry by the function, so a function of each entry's own
  would keep an entry of the cache of its own for the same user, and
  miss on its own first read, where one of the build's gives a user one fence, and one entry,
  across the roots. It is a plain module, not the Server Functions' (`server-functions.ts`, whose
  exports a browser may call): it is given a user's id. It answers inside `'use cache: remote'` of
  its own, keyed by the user alone,
  `cacheLife({ expire: 86_400, revalidate: 86_400, stale: 30 })` — of no profile the
  application may name otherwise — and `cacheTag(await keptUserTag(user))` alone,
  `crypto.randomUUID()`: the cache's own value while it keeps it, the same for every session of the
  user, made anew where the user's tag was expired, and the authority answers a view it keeps to the
  same fence alone ([Personal views](#personal-views)). A remote cache inside a remote one is nested
  as Next.js allows: the inner one's tag joins the outer's, which carry it already, and the outer's
  own `cacheLife` keeps its lifetime whatever the inner's is (`explicitRevalidate`,
  `explicitExpire`, `explicitStale`, `use-cache-wrapper.js`). Its `revalidate` and its `expire` are
  both the day a view is answered for: past its `revalidate` an entry is a miss, not an answer of
  before with a refresh behind it — the host's handler answers none of an entry older than its
  `revalidate` (`getUseCache`), as Next.js's
  built-in ones do in production — so a shorter one would give a reader back within the day a new
  fence, and every view of theirs an evaluation. Next.js refuses only a `revalidate` past the
  `expire`; the `stale` is a prefetch's floor, which lowers nothing the outer function says. The
  private cache and the remote ones are not nested in each other: Next.js refuses a private cache
  inside a remote one as it runs (`createUseCachePrivateInsidePublicUseCacheError`), and its
  documentation the other way round. Where the second answers no session to keep — no session, an
  assertion past its `expires` — the root is rendered as it comes, for the session the second read
  (`renderRoot({ session, … })`, which reads nothing of the request): the session source is not read
  again outside any cache, where a source that reads the clock would have Next.js abort a runtime
  prefetch, and an assertion past its `expires` is handed on as it is, for the authority to refuse.
  Nothing is kept of it, and a link's prefetch does not carry it.
- **What is kept: the roots of a live session.** An assertion whose `expires` is not after the clock
  — the application's server's, read inside the private cache — is rendered as it comes, as a
  request of no session is, and the authority, which refuses an expired session, answers it as one.
  A session source that answers the same assertion past its end would else match the entry's key
  and be served the render kept while the session lasted, for up to the entry's lifetime, a request
  of the route's payload that runs no page script too: so an entry is never served past its
  session's `expires`. In development, Next.js answers a private cache once more from what it kept
  while it renews it, by the request's cookies and headers: the check may come a request late
  there, as may the session a root rendered as it comes is rendered for. What a root renders is kept
  whatever its status: a root the session may not see (`forbidden`, `unauthenticated`), of no tree,
  is kept as any other render, one call to the authority, and shown as it showed. An application
  that grants a reader access a kept root refused — a member added, a role raised — expires the
  reader's kept roots there as well (`expireKeptRootsOfUser`, below), as where it takes access
  away; the reader's own operations expire their bucket anyway. Else a reload within the entry's
  lifetime shows the refusal first, until the root's stream, as it opens, sets it right. Such a
  render is not given a shorter life instead: Next.js takes the least of repeated `cacheLife`
  calls, but its development server keeps an entry five minutes at least
  (`MIN_PRERENDERABLE_EXPIRE`, `use-cache-wrapper.js`), and the host's KV serves a record from its
  regional cache for up to 30 s (`cacheTtl`).
  A refusal the authority throws (`refusedRender`) is never kept, as before.
- **The key and the tags.** Next.js keys an entry by the build (or `NEXT_DEPLOYMENT_ID`), the
  function and its arguments: the asserted session — `{ expires, id, user }`, the key the
  application asserts it under (`sessionKey`), never its sign-in's bearer — and the props. Every
  root kept for a session is tagged `reactive-state:kept:<bucket>` (`keptRootTag(session)`), one of
  1,024 buckets, `000` to `3ff`: the first ten bits of the digest of its key and its user a page is
  told of it, the same whenever it expires, so that one expiry reaches them all; and
  `reactive-state:kept-user:<bucket>` (`keptUserTag(user)`), the bucket of a digest of its user
  alone, which every session of the user shares. An entry is used again only while the session
  source answers the same `expires` for the session — its sign-in's own end, as an application reads
  it of the session's row, never a time of the request's — and never past that `expires` (above).
  The cache holds its keys and tags in plain text: its keys hold the session's key and the props;
  no tag holds the key or the user's id.

  The tags are buckets for the platform's cache scope, which keeps a row of every tag an
  invalidation names for good, under a quota of 100,000 a deployment: past it, an invalidation that
  names a new tag is refused whole — the application's own `updateTag` and `revalidatePath` too —
  which a tag of each session's would reach once as many sessions had each run an operation or
  signed out. The two kinds name 2,048 tags at most, about 2% of it. The key keeps each session's
  render its own: an expiry — a reader's `expire` called again and again as well — reaches the kept
  renders of the other sessions, or users, of its bucket too, about one in 1,024, whose next
  request asks the authority: a cost, never a render stale or another session's.

- **What expires them.** A kept render is expired at once by:
  - an operation of the reader's that ran: `operate` calls `revalidateTag(tag, { expire: 0 })` of
    the session's tag before anything else can end the Server Action — before it hands the session
    change the operation asked for to the application's applier, which may throw or redirect — as
    Next.js applies what a Server Action expired whether it answers or throws, and renders a
    redirect's target told of it. The route renders again of the authority, in the same answer. The
    tag is gone at once, as by `updateTag`, whose tag, of no profile, would make the answer say the
    static and the dynamic were revalidated (`x-action-revalidated: 1`), for which Next.js lets go
    of every page the browser prefetched; of this one, the answer is `refresh()`'s, of the dynamic
    alone, and the browser keeps them, as a private build's operation leaves them. That rests on the
    `refresh()` after it: without it, the answer lets go of every prefetched page as `updateTag`'s
    does — navigations slower after an operation, never data stale — as it does where the applier
    throws or redirects; a session change, which writes a cookie, has the answer say so already.
    The action's own render never serves the expired entry, whatever the tag's profile. Next.js's
    built-in handlers (`next dev`, `next start` of no `cacheHandlers`) have bugs of a clock's skew
    on this path, which `updateTag` shares; the host's own handlers keep no tag manifest of
    Next.js's, and put an `expire` of 0 in force at once, as `updateTag`'s. A known limit: Next.js
    16.4.6 and 16.5.0 put no expiry in force for a Server Action that redirects — the applier's
    redirect, or the application's own after an expiry — in a request it renders no page for
    (`shouldSkipPageRendering`, `action-handler.js`): one forwarded to another worker
    (`x-action-forwarded`), or a fetch action on a fallback route, resumed from its shell. The
    action's `finally` skips `executeRevalidates`, which an answer or an error still runs
    (`getRevalidationWaitUntil`) and a redirect runs nowhere: `createRedirectRenderResult` tells the
    redirect's target of the tags (`x-next-revalidated-tags`), whose render is fresh, and the kept
    entry stays for later requests, for up to its lifetime. Whether the host makes such a request is
    not established. A refusal ran nothing, and an unknown outcome — mostly the
    authority unreachable or out of time — expires nothing either, though the operation may have
    committed: an expiry would have the error's answer render the route (`pathWasRevalidated`)
    against the authority that just failed, each root refused and the page's state inside it lost,
    where a private build leaves the page as it was. Of one that did commit, a reload within the
    lifetime shows the render kept from before it until its stream sets it right, inside the
    trade-off of what a reader may see (below);
  - a page that would have the route rendered again for a session that ended or changed, a root
    the authority refused (401, 403), or a root's own refusal (`refuse(code)`, [In the
    browser](#in-the-browser), "Streams"): its `LiveRoot` calls the compile's `expire` Server
    Function in place of `router.refresh()` — of no arguments: it expires its caller's own
    session's bucket alone, by `updateTag`, then calls `refresh()`, so that its answer carries the
    route's render, of the authority's, which the router shows; a refresh after it would render the
    route a second time. The root calls `router.refresh()` only where that call fails; one under
    way it waits for, however long, as Next.js's router runs a refresh behind a Server Function's
    call under way all the same. A refresh of the route's own would else serve the kept render
    again to a reader the authority now refuses (removed from a team). Every root of such a build
    hands its `LiveRoot` the `expire`, a private one too, so that whichever root asks expires them
    first;
  - a notice of a view of the reader's that changed, of a root the page does not show, of a view the
    authority keeps — not one of the digest `''` ([Following a root](#following-a-root)): the page
    calls the compile's `forget` Server Function, of no arguments, which expires its caller's own
    session's bucket alone (`keptRootTag`), by `updateTag`, and nothing else. It asks the authority
    nothing: no view is marked dirty, and the memo keeps the user's renderings. It never expires the
    user's tag (`keptUserTag`), which would make a new fence and have every view of the user
    evaluated again, nor calls `expireKeptRoots`, which marks the user's views dirty. Of no session,
    or one past its `expires`, it does nothing, and Next.js renders nothing. Next.js 16.4.6 and
    16.5.0 answer it as any Server Action that expired a tag of no profile: the answer says the
    static and the dynamic were revalidated (`x-action-revalidated: 1`, `action-handler.js`) and
    carries the route rendered again from its root, the page's roots of the authority's render,
    which each `LiveRoot` takes as any render of the route — nothing remounts — and the browser lets
    go of its back-forward cache and of every page it prefetched, holds prefetches 300 ms, and
    prefetches every visible link again (`server-action-reducer.js`, `segment-cache/cache.js`,
    `scheduler.js`, `links.js`). It calls no `refresh()`: `updateTag` has the route rendered
    already, and `refresh()` alone would keep what the browser prefetched (`revalidate.js`). A
    navigation while it runs discards its answer, and the router renders the route again once
    nothing else is queued (`app-router-instance.js`). That render and the prefetches present the
    fence unchanged — it is tagged by the user's bucket alone — so each view the authority keeps is
    answered with no evaluation unless it is dirty then; the kept renders of the bucket's other
    sessions, about one in 1,024, miss once, and are answered so too. Every root of such a build
    hands its `LiveRoot` the `forget` beside the `expire`, a private one too, and the page calls the
    one handed last. Both are written of every build of `prefetchCache: 'remote'`, whatever roots it
    keeps — the fence's module alone only where it keeps one: a root kept private that a link's
    prefetch carries asks for the view the authority keeps too, of its `expire`, so its notices have
    the page call `forget`, which lets go of the browser's prefetched copies though the deployment
    keeps none; a build of no such root has no view kept, nothing told, and no page that calls it.
    None renders through a shell, as no route of an application that reads its own sessions is one
    ([A shell](#a-shell)), so no root of such a build goes without them;
  - a Server Action of the application's own that changes what roots read, and its sign-out
    before the session ends: `expireKeptRoots(source)` (`./next`), `updateTag` of the request's
    session's tag, nothing for a request of none. It is a Server Action's alone, as `updateTag` is;
    a route handler calls `revalidateTag(await keptRootTag(session), { expire: 0 })`. First it has
    the authority mark every view it keeps of the session's user dirty (`expireKept`, [Personal
    views](#personal-views)) — the authority first and the tag after, so that no request between
    the two has the authority answer a view of before the change and the cache keep it again;
  - a reader's access the application changes while the reader stays signed in — taken away (a
    member removed, a role lowered, the reader leaving a team) or granted where a kept root
    refused it (a member added, a role raised), as a refusal is kept as any render is:
    `expireKeptRootsOfUser(user)` (`./next`),
    of the id the session source asserts as `user`, `revalidateTag` of the user's tag at once
    (`{ expire: 0 }`), in a Server Action and a route handler alike, whatever session the roots
    were kept for — once the authority marked the user's kept views dirty, as `expireKeptRoots`
    has it. It runs on the application's server: where an operation of the authority's
    takes the access away, the application calls it once the operation's stub has answered.

  Neither leaves a revocation silently undone. An authority that keeps no views goes by quietly:
  none configured (503 `AUTHORITY_NOT_CONFIGURED`), or one of an older build, which knows no such
  call and reads no `kept` of a render either — an object whose class has no such method, which the
  binding answers 404 `NOT_FOUND` of, and Node routes of no such path, which answer the same. An
  authority that could not be reached, did not answer in time or answered a fault is asked again,
  three times in all, 100 ms and then 300 ms apart, within 2 s of the first — what an action's
  answer waits already for its tags' invalidation to be recorded; one that refuses the reader is not
  asked again. Where it was not told, the tag is expired all the same — the deployment's cache
  answers the reader's roots no more — and so, by `expireKeptRoots`, is the user's (`keptUserTag`),
  which `expireKeptRootsOfUser` expires whatever it was told: the fence of the user's kept views is
  made anew for every session of the user, so the authority answers those views no more once the
  cache serves the expiry: on the host within 30 s, as its KV serves a tag's record from its
  regional cache for up to that (`CACHE_TTL_SECONDS`), as it serves the kept render itself; but to a
  root kept private (below), which presents no fence, for up to 30 s of a view's evaluation. Where
  it was told, `expireKeptRoots` expires the session's bucket alone: the user's views are dirty and
  the memo let go of the user's renderings, and the fence stays. The function rejects with an error
  that says the authority could not be told: the application's server decides what follows (ask
  again, fail the action, tell the reader).

  A reader who loses access while signed in is served no kept render once the application calls
  `expireKeptRootsOfUser` where it takes the access away. A path that takes the access away and
  calls nothing — another service writing the database, say — leaves the kept render servable to
  that reader for up to the cache's `expire`, to a request of the route's payload that runs no page
  script: the session's key keeps another session from it, not this reader. A page that runs its
  JavaScript is refused by its stream at once, and expires the session's kept roots through
  `expire`. Of the authority's own kept views the same holds for a day: an access decided by what
  the authority does not follow — a row of no table it follows, a service the guard asks, a
  module's own state — is a change no commit marks, so without the call a reader whose access was
  taken away may be answered the view the authority kept for them on their next visit within the
  day, until its check behind that answer or the page's stream sets it right (it was once thirty
  seconds, [Personal views](#personal-views)). Call
  `expireKeptRootsOfUser(user)` wherever such an access changes, as for the deployment's cache.

  `expire`, `forget` and `expireKeptRoots` let go of every page the browser prefetched, as
  `updateTag` has Next.js do: a refusal, the application's own change, or a view of the reader's
  that changed, is the reader's access or data changed.

  Nothing else expires a kept render. A live update (`view`) and a field's write (`update`) expire
  nothing themselves: an expiry at once from a Server Function — `updateTag`, or `revalidateTag` of
  a window of none — has the route rendered again in its answer, which every live update and every
  keystroke would then bring. What they change of a view the authority keeps for the reader, of a
  root the page does not show, a notice tells the page, which calls `forget` (above): a second
  after it at the soonest, and ten seconds at least after its last call, of a visible tab alone —
  which amends the earlier rule that a live update expires nothing, of those notices alone. So a
  root of a persistent state — its own, or one
  of a component it renders, however deep — stays private, as a reload would show its write undone;
  and so does a root its route registers, whose render reads the request's headers. A kept root
  that reads the same rows as such a field otherwise — a count of a query, as the fixture's
  `ProjectSummary` counts the todos `TodoEditor`'s `setCompleted` writes — is not expired by the
  write itself. Where the page that wrote does not show it, the view the authority keeps of it,
  evaluated again behind the commit, is told of, and the page's `forget` expires the session's kept
  renders a second or more later. Where the page shows it, its own stream sets it right and nothing
  is called: a reload, a new tab or another session then shows the render kept from before the
  write until the root's stream, as it opens, sets it right, as it shows another reader's change
  and any change of the authority's data the reader did not make.

- **What a reader may see.** A reload, a new tab or a prefetch shows a render up to its lifetime
  old before its stream, as it opens, sets it right (`prefetchable`); and the renders — names,
  e-mail addresses — stay in the platform's cache for that lifetime. A refusal of the authority's,
  an outage among them, is thrown and never kept: an error inside `'use cache: remote'` errors the
  entry's stream, of which the cache stores nothing, and its digest reaches the page as it does
  through a private cache (`authorityRefusal`).

  Once a page has read a notice of a view of a root ([Following a root](#following-a-root)), a
  root of it shows at once a frame newer than the notice's revision, or of that revision and the
  notice's digest, and no other: a copy from before the change was answered at or under that
  revision with the old digest, an answer after it has the new digest at a revision no lower, and
  the browser's and the deployment's copies are copies of such frames. What remains:
  - between a commit and its notice — the pump's debounce, 10 ms for a user seen within five
    minutes, and the evaluation — a navigation shows the old copy, which the root's stream sets
    right;
  - a catch-up asked again, as a notice read while it was asked outdated its first answer, shows
    what it answers then, though a further notice outdated that as well, as a catch-up that fails
    shows what it has: its stream sets it right;
  - a return is one decision ([Following a root](#following-a-root)): a route shown again asks at
    most twice, within five seconds, and shows what that came to, whatever notices came meanwhile —
    the answer, or the frame it had where none came in time — which the root's own stream sets right
    as it shows; the route left and shown again asks anew;
  - between a notice of `''` of a root and the root's next keep — the browser's next prefetch of it,
    which the authority tells of the kept view's digest — each navigation there waits a round trip;
    and so it does where the authority has forgotten that it told `''` — it remembers a bounded
    number of such roots, and a start forgets them — until a notice of a commit that changes the
    root: slow, never old;
  - a notice told between the moment a page's copies were made (its render, a prefetch) and the
    opening of its first stream is read as missed, of the user's counts each frame carries as it was
    made ([Following a root](#following-a-root)): a copy made before it waits a round trip on a
    navigation there, whatever root it is of — and so does a page's own first frame at the bound of
    64 views, whose keep tells `''` after it, as its route is first shown again; and where it is one
    a page calls for — a view that changed — every floor rises and the page calls once, where a view
    let go of or a root kept again, which the page's own prefetches tell routinely past the bounds,
    calls nothing. A page whose frames carry no count — an older authority's — never sees it, as
    before; and an authority started again between the two, or a count let go of while no stream of
    the user's listened, is read as missed of another life: one call, though nothing the reader
    would see changed ([Personal views](#personal-views));
  - a hidden tab's floors rise, as its streams still say the notices, but it calls nothing until
    it is shown: a navigation before the prefetches again land waits on a catch-up;
  - a notice lost with a stream — renewed every five minutes, a network failure, a slow reader —
    is made good by the counts the stream says as it opens again, past the page's: of one it calls
    for, the floor of every root rises, and the page calls once; of views let go of and roots kept
    again alone, it calls nothing, and each copy made before them waits a round trip on a
    navigation there; a count begun anew — the authority started again, or the user's count let go
    of — is another life, one call for each visible tab;
  - a catch-up that fails, or passes 5 s, shows the frame it was asked for, as before;
  - what nothing notes, changed and not checked yet, and a root whose view is not kept, are told
    by no notice, as before; and the floor of every root, of notices the page missed, is strict —
    a change of that revision no commit made is not held back;
  - on the host another isolate honours a tag's expiry within the 30 s of KV's regional cache
    (`CACHE_TTL_SECONDS`): a link prefetched
    again may be answered the session's old entry, made under 30 s before, which the floor holds
    back, so that the navigation is right and waits a round trip;
  - a root the page shows as the notice comes calls nothing: its own stream sets it right, and
    its entry in the deployment's cache stays as it was, for a reload, a new tab or another
    session to show until the stream sets it right, as before; and so does a root the authority
    keeps no view of any more (`''`), whose copies the page's floor alone holds back.

- **Limits.** An application's own sessions alone: a demo session's id is its cookie, a bearer,
  which no cache's key may hold. A kept root renders inside `'use cache: remote'`, which Next.js
  forbids inside `'use cache: private'`: a page renders it outside any private scope. The components
  of the application's a kept root's tree renders (`elements.modules`) render inside the cache too:
  a Server Component among them may read no cookie or header, open no private cache, and render no
  root of its own, whose entry reads the session (a Client Component is only referenced there).

  A known limit of the host's cache: each kept root a session renders, for each props it
  renders it with, is an entry of the deployment's cache scope, which holds 50,000 entries at most
  (`QUOTA_ENTRIES_PER_SCOPE`). At the quota every new key of any kind is refused — the whole
  deployment's `use cache` and ISR writes (`dataQuota`, `scope/data.ts`) — and an entry past its
  `expire` gives its place back only when the scope's retention runs: hourly
  (`RETENTION_INTERVAL_MS`, `scope/mutation-pipeline.ts`), again within a second while a run's
  batch comes back full (`retireExpiredData`, `scope/retention.ts`; `nextRetentionAt`). So the
  distinct sessions that render kept roots in an hour, times the kept roots and props each of them
  renders, must stay well under 50,000, beside every other entry of the deployment: 12,500
  sessions of four kept roots each fill it, and its writes are refused for up to an hour. Each
  user's fence (above) is one entry more, kept a day, whatever the kept roots they render — one
  function of the build's, which every kept root's entry imports: the distinct users of a day that
  render a kept root count once each beside them — 20,000 of them hold 20,000 places for the day.

### What a build says of the routes it renders for each request

A route whose document is neither every visitor's nor a shell is no error: it shows as a later
first byte, or a later part of the page, alone. So a production build through the adapter says
once, as Next.js reads its configuration, which of the routes the compile registers the server
renders for each request, and why the compile judged each so — what the manifest holds of it,
`private`, and `unshelled` where that is another reason — a line a reason:

```
@arkorlab/reactive-state: the server renders these routes for each request, as no one document serves every visitor:
- /projects/[projectId]/publication: `components/publication-settings` reads the session's identity (`requireUser`); and is no shell: `components/publication-settings` holds a state, which each session’s frame carries
```

The compile's command says the same once it has written, but with `--check`. `next dev` and
`reactive dev` say nothing, and nor does a build of an application that turned sharing off. The
lines leave out two things:

- a page the compile registers no route of ([What a compile
  registers](#what-a-compile-registers)) — one of two reactive roots, one whose root another
  component renders — which the server renders for each request too;
- that where the edge binds no gate, as the host's binds none yet, the Function renders the
  page of a shared route and of a shell for each request as well, of what the authority evaluated
  once for every visitor.

### What an application may import of a package

The compile reads the code of no package, so a route, a route middleware's guard, a shared child or a
shell whose code reads one is none that serves every visitor — but React, Next.js, the framework,
Drizzle's builders where the authority runs them, and the exports its authors have read by hand,
each at a version. It takes those
wherever the code reads them, in a layout, a Client Component, a component's server part or a guard:

| Package                    | What of it                                                                                                                      | The versions taken                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `clsx`                     | `clsx`, and the default export                                                                                                  | 2.1.1 to 2.1.x                                                                                          |
| `tailwind-merge`           | `twMerge`, `twJoin`                                                                                                             | 3.7.3 to 3.7.x                                                                                          |
| `cn`                       | `cn`, `clsx`, `twMerge`, `twJoin`                                                                                               | 0.5.2 to 0.5.x                                                                                          |
| `class-variance-authority` | `cva`, whose answer a module may hold at its top level, and `cx`                                                                | 0.7.1 to 0.7.x, with `clsx` 2.1.1 to 2.1.x                                                              |
| `lucide-react`             | each icon by its name: not `createLucideIcon`, `Icon`, `icons`, `LucideProvider`, `useLucideContext` nor `lucide-react/dynamic` | 1.91.0 to 1.91.x                                                                                        |
| `@radix-ui/react-slot`     | `Slot`                                                                                                                          | 1.5.3 to 1.5.x, with `@radix-ui/react-compose-refs` 1.1.7 to 1.1.x and `@radix-ui/utils` 0.0.5 to 0.0.x |
| `client-only`              | `import 'client-only'`                                                                                                          | 0.0.1 to 0.0.x                                                                                          |

So shadcn/ui's `cn` and its `Button` of the style `new-york` take nothing from a page that renders
them. The `Button` a new application is given, of `new-york-v4`, imports `Slot` of `radix-ui`, which
the list does not name: `import { Slot } from '@radix-ui/react-slot'`, and `Slot` for its
`Slot.Root`, is the same component.

- **By its name**: `import { Check } from 'lucide-react'`, and `export { clsx } from 'clsx'` of a
  module of the application's. `import * as Icons`, `export * from` and an `import()` a render
  runs read a package whole, and are refused.
- **Called as the code runs.** What `cn`, `clsx`, `cx`, `twMerge` or `twJoin` answers is held at a
  module's top level as what any call answers is, so `const ITEM = cn('rounded', 'border')` there is
  refused ("reaches `ITEM` …, what a call answers …, which code may change between calls"), though it
  is text. Call it in the component that reads it, or hold a `cva('rounded border')` there.
- **Any package, where no render loads it**: an `import()` in a handler or an effect, and
  `import type { … }`.
- **Types alone, inline**: `import { type LucideIcon } from 'lucide-react'`, and
  `export { type ClassValue } from 'clsx'`, may load the package all the same, as a bundler keeps or
  drops them. Of a package the table names, at a version it takes, they read nothing, whatever the
  type; of any other they are refused in a module of the application's, and the reason says to write
  `import type { … }` or `export type { … }`. In a reactive component's own file they are taken of
  any package, as the compile writes such an import as `import type`.
- **Seeing why not.** A production build and the compile's command say why each route is rendered for
  each request ([above](#what-a-build-says-of-the-routes-it-renders-for-each-request)), and
  `manifest.json`, among what the compile writes, holds it of each route (`private`, `unshelled`) and
  of each component that is no shared child (`unshared`). Of a package the list does not name, "reads
  `format` of `date-fns`, a library whose code the compile does not read"; of one it names, what of
  the read it does not take: "reads `extendTailwindMerge` of `tailwind-merge`, an export the compile
  has no reading of", "reads `Check` of `lucide-react` 1.92.0, a version the compile has not read
  (1.91.0 to 1.91.x)", "reads `cva` of `class-variance-authority`, which loads `clsx` 2.2.0, a version
  the compile has not read (2.1.1 to 2.1.x)".
- **Upgrading one.** A patch of the minor read is taken, its code trusted and not read. At another
  minor, or an earlier patch, each route whose code reads the package is each request's again, and
  each shell and shared child that does is none: nothing fails, and the build says which version it
  found and which it takes. A cached build compiles again as the installed version moves. So pin a
  listed package to a version the list takes: `lucide-react` publishes a minor every few days and
  next to no patch, so that a range, `^1.91.0`, is out of it at the next install that moves it. The
  list moves with this package, as its authors read the other anew.

What the compile checks of an installed package is its name, its version and where it stands, not its
code ([What a compile registers](#what-a-compile-registers)): one patched in place, or that another
module stands in for, is taken for the one read. So give no module of your own a listed package's
name: not by a bundler's alias, the `browser` field of a `package.json` or the application's own
`name`, nor by an alias of `tsconfig.json` the compile finds no file of. It finds a `.ts`, `.tsx`,
`.js` or `.jsx` file, with its extension or without, an index of one, and a directory's `main`, of
the `tsconfig.json` nearest the file that imports it.

### Sharing turned off

An application that wants none of its renderings shared — none rests on the compile's judgement that
a rendering is every viewer's alike — turns sharing off
(`withReactiveState(nextConfig, { share: false })`, `--no-share`). The compile then shares nothing: no route's view is every visitor's, none is a shell
([A shell](#a-shell)), and each root renders for its own session. The manifest gives each route the reason (`the application turned
sharing off`). Nothing else changes of what the compile reads or refuses. What it writes changes
as the routes do: with `prefetch`, the root of a route it would have shared renders inside the
private cache as well, as every root a request alone renders does. An application with a proxy
shared no route before either.

`./next/route` serves `/api/reactive-state/…`:

- **`GET events?subscription=…`**: a root's event stream, the authority's handed on
  (`text/event-stream`, `Cache-Control: no-store, no-transform`, `X-Accel-Buffering: no`) and
  cancelled with the request. A refusal before it starts that every reconnection would meet — a
  4xx but 408 and 429: a session that ended, a subscription not the session's, another build — is
  answered as a stream that says `revoked`, with the refusal's code and message, and ends, since an
  `EventSource` hears of a refusal only as an error it reconnects after; the page stops, or is
  asked to reload where the code is `BUILD_MISMATCH`, or, where the code is the application's own —
  the root's render refused by `refuse(code)`, 422 — stops while that root shows what it showed, and
  until a frame of the session it did not show then shows ([In the browser](#in-the-browser),
  "Streams"). Any other refusal is answered as itself, and the page reconnects after its wait.
  A session holds at most 16 streams open at once; a stream past it is refused before it renders or
  listens, as 429 `TOO_MANY_STREAMS`, which is answered as itself, so the page waits, doubling the
  wait with each failure in a row, and asks again. An authority holds at most 256 live streams in
  all — those still opening counted — and 128 of them of visitors of none ([Following a
  root](#following-a-root)); both hosts, Node's and Cloudflare's, refuse a stream past that first,
  as 503 `TOO_MANY_LIVE_STREAMS`, which is answered as itself and asked again as the 429 is. The
  engine's own admission bounds a user of the application's own sessions at 256 over every session
  its server asserted for the user — sixteen sessions' worth, a sixteenth of the authority's, so
  that a user who signs in again and again leaves every other user room (a demo session is counted
  by no user: anybody may sign in as each of the demo's three) — and the authority at 4096 for
  every session together, each as 429 `TOO_MANY_STREAMS` too; the hosts' 256 is met before either,
  so neither refuses a stream that comes through a host. A stream that ends — closed, aborted,
  failed or signed out — gives its place back, its session's and its user's.
  On Cloudflare the Function that proxies a stream does not see its browser leave, and the stream
  holds its place until a write finds the browser gone. So a stream refused at its session's 16 —
  whatever holds them, streams open or streams still rendering for the first time — first has each
  of the session's open streams written a heartbeat, at most once a second: those whose browser
  left give their places back. The stream waits for them, 300 ms at most, and is admitted as soon
  as one comes back; every other of the session's streams refused meanwhile, as a page of several
  live roots asks for them at once, waits in line with it, 16 in all — one more is refused at once.
  Each place that comes back is asked for by the stream first in line alone, and each stream asks
  once more as the wait ends; refused then, it is refused as before. No other
  session's stream is written to, and a stream past the authority's 256 live streams, of a session
  short of its 16, is refused at once, as 503. Otherwise a stream whose browser left gives its place
  back at its next heartbeat, within 15 s. The adapter's `enable_request_signal` compatibility flag — the default
  from a compatibility date of 2026-11-17 — would let the Function see the browser leave; whether
  that gives the place back before the stream's next write depends on workerd cancelling the
  response's body as the browser disconnects, which is not checked here. Shared views' streams keep
  their own budget (`TOO_MANY_SHARED_STREAMS`).
- **`POST session`** with `{ user }`, and **`DELETE session`**: the demo's sign-in and sign-out.
  Signing in ends the session the browser's cookie named, and every stream under it, in another tab
  too; where that session cannot be ended, the one just opened is ended as well, and the browser
  keeps the session it had. The cookie is `reactive_session`: opaque, `HttpOnly`, `SameSite=Strict`, `Secure` over https
  — the request's own, or the one a proxy in front says the browser used (`x-forwarded-proto`) —
  and a day long; signing out clears it on every answer. Each refuses a request with no `Origin`, or
  one naming another host than the one it was sent to (`x-forwarded-host` first): 403
  `ORIGIN_REJECTED`.

Anything else is 404, and a method a path does not take is 405.

### A build that runs no authority

An application may run no authority at all (`withReactiveState(nextConfig, { authority: false })`,
the compile's `--no-authority`): its framework then renders
each component itself — Next.js, or another of React Server Components (vinext's and Waku's Vite,
rshono's Rspack). Each component's root (`<id>.root.tsx`, which
the loader answers an import of its source with, as before) is a Server Component that runs the
component's server part as the application wrote it — its awaits, its helpers, its JSX React's own
— and answers its client part (`clientPart`), which it hands to the Client Component the compile
writes, or to a private view function in the same root. The view places the clients in the static
JSX around them. In both cases `renderPart` comes from `./no-authority`. The same module remains
available at `./next/no-authority` for roots an earlier build wrote.
The root sends the props the browser reads, selected initial values for React state and slots
for server-rendered children. A component can return early on the server. A component without
client hooks runs entirely on the server.

**Next.js's taint is refused.** The root hands the Client Component the props and the states of its
client part as copies, as JSON carries them, and React refuses a tainted object
(`experimental_taintObjectReference`) by its identity, which a copy has none of. A config that turns
`experimental.taint` on of such an application is therefore refused, by `withReactiveState` and by
the adapter, which reads the config it is handed, whichever wrapper set it, and again the config
the platform's adapter returns (`REACTIVE_STATE_PLATFORM_ADAPTER`), which says `The config the
platform's adapter, <name>, returns` where it turned taint on:

```text
The config withReactiveState is given sets `experimental.taint`, and an application that runs no
authority (`authority: false`) hands its Client Components the props and the states of each component as
copies, as JSON carries them: React refuses a tainted object (`experimental_taintObjectReference`) by its
identity, which a copy has none of, so what was tainted would reach the browser. Leave
`experimental.taint` off of this application, and keep what must not reach the browser out of what the
server part of a component hands its client.
```

**Use `useState` from `react` for local state.** A No Authority build rejects runtime imports of
`useReactiveState` from `@arkorlab/reactive-state` or `@arkorlab/reactive-state/react`, including
through custom hooks and re-exports. Use named imports for other exports of `./react`. A namespace
import, star re-export or literal `import()` or `require()` of that entry also exposes the hook.
To migrate, change the import and the hook call in each component and custom hook, then rebuild.
React preserves state across route refreshes even before the first edit. Change the component's
`key` to reset it when the identity of the underlying record changes. Database bindings require
an authority. The framework still handles the application's `'use server'` modules as Server Actions.

#### Private declarations in a component file

With `authority: false`, a `.reactive.tsx` file may also declare its own types, interfaces,
constants and functions. Keep one named default function as the only export. For example, the
initial value below uses `advance` on the server. The button uses it again in the browser.

```tsx
import { useState } from 'react';

interface Input {
  start: number;
}

const settings = { step: 2 };
const plus = (
  <svg aria-hidden="true" viewBox="0 0 12 12">
    <path d="M6 1v10M1 6h10" stroke="currentColor" />
  </svg>
);

function advance(value: number) {
  return value + settings.step;
}

export default function Counter({ start }: Input) {
  const initial = advance(start);
  const [count, setCount] = useState(initial);
  return (
    <button onClick={() => setCount(advance(count))}>
      {plus} {count}
    </button>
  );
}
```

The compiler follows references from each side, including calls between helpers. It keeps each
needed declaration once in source order at module scope. Here `settings` and `advance` appear on
both sides, `plus` only in the client and `Input` only in the root. An async helper belongs to the
server. Call it from the server part and await it there. Calls, including `Promise.all`, keep their
original order. The declarations add no fields to the data sent to the client.

The placement walk answers only which declarations to emit. The following closed rules decide
which declarations and uses are supported. The compiler never follows a file call to infer its
result or inspects a callback recipient to decide whether it is safe.

- **Props.** Use an inline type literal, a local `type Input = { … }` or a local interface with
  explicit fields. Declare slots as `React.ReactNode` or one of the other node types described
  under [A component](#a-component). A local alias spelling such a type directly also works.
  `children` always takes nodes. Other fields use JSON. A local props declaration that requires
  resolving bases, generic parameters, intersections, utility types or missing fields through an
  index signature is refused. Flatten the fields at the component boundary. Other local types,
  including types used by a helper or an update, are copied with their dependencies.
- **Data.** Declare one name per `const`. Use literals, earlier data, ordinary arrays and plain
  records. A shared container may be read by literal key or index. Read an array's `length` or
  use `.map` with an inline arrow taking the item or its named fields and an optional index.
  The same rules apply to the item. Neither is written: `rows.map(row => { row.who = id; })` is
  refused as `rows[0].who = id` is, and so are a list's `length` and a name the arrow takes,
  `rows.map(({ n }) => n++)`. Make a fresh value inside a function to change it or pass a
  container to application code.
- **Icons.** A static element may use intrinsic tags, literal attributes and earlier constants.
  Render it in JSX, for example `{open ? plus : minus}`. To return an element from a helper,
  write the JSX inside the helper. An icon that takes props can be a function or arrow.
- **Functions.** Use a function declaration or a `const` arrow. Call the function directly or use
  it as a JSX tag. For callbacks, use an inline arrow such as `setCount(n => advance(n))` or
  `rows.map(row => format(row))`. This keeps the shared function object private. Keep hooks in
  the component or a hook module and server actions in a separate module.
- **Dependencies.** Use distinct names for file declarations, imports and the component's own
  top-level bindings. A `typeof` query on a file value needs a runtime read of that value on
  the same side. File helpers have the import restrictions of the side that uses them.

An element written directly in a JSON prop is still a compile error. As with an imported function,
the existing JSON conversion checks a file function's result when the root renders. Passing an
element that way requires a node slot. No additional checks run on a request.

```tsx
// .reactive/components/counter.root.tsx: a counter whose state starts of what its server part awaits
import { clientPart, renderPart } from '@arkorlab/reactive-state/no-authority';
import type { ClientPartProps } from '@arkorlab/reactive-state/no-authority/client';
import type { StatesOf } from '@arkorlab/reactive-state/program';

import Badge from './badge.root.tsx';
import Client from './counter.client.tsx';

function nativeInitial<T>(value: T, key: string): T {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && globalThis.Number.isFinite(value))
  )
    return value;
  throw new globalThis.TypeError(
    'The initial value of useState for ' +
      key +
      ' must be a string, finite number, boolean or null.',
  );
}

async function evaluate({ start, label }: { start: number; label: string }) {
  const doubled = await Promise.resolve(start * 2);
  return clientPart({
    props: { label },
    states: { count: nativeInitial(doubled, 'count') },
    slots: { s0: <Badge tone="info" /> },
  });
}

function View({ part }: ClientPartProps) {
  if (!Object.hasOwn(part.slots, 's0')) {
    throw new Error(
      'The authority rendered no slot "s0" for this component: compile the application again.',
    );
  }
  return (
    <section>
      <h2>{part.props['label'] as string}</h2>
      {part.slots['s0']}
      <Client states={part.states} />
    </section>
  );
}

export type States = StatesOf<typeof evaluate>;

export default async function Counter(props: { start: number; label: string }) {
  return renderPart(View, 'components/counter', await evaluate(props));
}
```

#### Server-computed initial values

React's `useState` can start from a value computed on the server.

```tsx
import { useState } from 'react';

export default async function Profile() {
  const user = await Promise.resolve({ name: 'Alice', internalId: 42 });
  const [name, setName] = useState(user.name);
  return <input value={name} onChange={(event) => setName(event.currentTarget.value)} />;
}
```

The root reads `user.name` once and sends only the name. The client calls React's own
[`useState`](https://react.dev/reference/react/useState). A [route refresh](https://nextjs.org/docs/app/api-reference/functions/use-router)
keeps the current value even before the first edit. Remounting takes the latest initial value.

Use a top-level server `const` directly, as in `const name = await loadName(); const [draft] = useState(name)`,
or select a fixed path like `user.profile['name']`. The selected value must be a string, finite
number, boolean or `null`. The existing JSON transfer turns `-0` into `0`. Objects, arrays, field
references, functions and `undefined` cannot cross this way. Compute a dynamic selection or await
a result in the server part first. A lazy initializer, browser event handler or client JSX cannot
read the server binding. Ordinary browser initializers retain React's usual behavior.

Parentheses around the React call are fine. An explicit type argument can widen the state, as
in `useState<string | null>(user.name)`. The compiler keeps reads of that wider value with its
owner when a separate control would only know the initial type. A `typeof` query on a prop
or its property uses the type at the call, including narrowing after an early return. The
query alone sends no prop. For `initial?: string`, `useState<typeof initial>(row.title)` can
start from a string and later accept `setTitle(undefined)`. The initial value itself still
cannot be `undefined`. If the compiler cannot express the type independently, name it
explicitly. Write the type argument on the React call and leave the hook itself uncast.

The compiler writes roots and clients. Native custom hooks stay in their source modules. A planned view lives in
`<id>.root.tsx`. Where an application can supply its own client, the root resolves that choice
once at module initialization. A file the application owns at the view path still constrains
extraction. Recompiling removes obsolete generated `.view.tsx` files and keeps application files.
Each client reads its states' type (`States`) from its root. Clients and views can import
`ClientPartProps` and `slotOf` from `./no-authority/client`. The build writes no program, no registry, no
Server Functions, no route, no stub, no manifest, no shared child, which leaves nothing for Cache
Components to build. `./no-authority` and `./no-authority/client` load no package but React, of
nothing of Next.js's nor of the authority's, so a bundler of any framework takes them as they are;
the clients carry the React Compiler's directives a component gives, as a build of the authority's
do ([What it accepts, and what it refuses](#what-it-accepts-and-what-it-refuses)). The CLI compiles
it — of an App Router's `app` directory, or, of a framework of none, of none:

```bash
node ../../packages/reactive-state/src/compiler/cli.ts src --out .reactive --app src/app --no-authority
node ../../packages/reactive-state/src/compiler/cli.ts src --out .reactive --no-authority
```

Of no `--app`, the CLI looks for an App Router's `app` as Next.js finds it, `app` over `src/app`, of
the package the source directory is in — the nearest `package.json` up — of the directory of the
configuration the JSX is compiled by — the nearest `tsconfig.json` or `jsconfig.json` up — and of
the directory it runs in, as of a Next.js application compiling a package beside it, and is refused
where it finds one, until it is given: a build of it reads what only the authority runs there,
a route middleware that would be served unguarded, and which `app` the application serves is the
application's to say. A framework of no App Router that has a directory of that name gives it all the
same — only those files are refused there — or renames it. Of none, the compile reads none: the
last two refusals below are of an `app` directory alone. A build of the authority writes its
route into its `app` directory, and is refused without one.

A bundler's plugin compiles it with `compileNoAuthorityProject` (`src/no-authority/compile-project.ts`):
the compile Next.js's build runs (`compile-on-build.ts`) — skipped where nothing it reads changed
since it last wrote, by one process at a time, refused whole, its refusal a `CompileFailureError` of
the paths the attempt read — of a build that runs no authority whatever the application's options
say, with its `app` directory found as Next.js finds it, in the directory the framework runs in,
named, or none (`app: false`, which the
plugin of a framework of no App Router gives: else a directory of its own named `app` or `src/app`
is read as the router's, and a `middleware.*` there is refused as a route middleware), the
bundler's own output directories left out of the walk of what it reads (`skip`), nothing taken away
beside its outputs, and each file it read answered, a refusal's too, which the plugin watches for
the change that calls for another. Where a root hands its clients less than whole props once the
build is defined, it answers what the plugin checks of its bundler before it defines it
(`properties`): the configuration the compile resolved the requests by — wherever it is, the nearest
of the files it writes — which the bundler must resolve them by, the files the compile read, which
no loader or transform may change, the requests it resolved, each of those imports by the module
that makes it and the file it resolved to (`resolutions`, of the record's second form), and the
runtime the roots render their clients through, which no alias may resolve otherwise. A call made while a compile of the same application runs gets
one compile after it, which the calls made meanwhile share: the running compile may have read past
the change the call is made of; where nothing changed, that compile is the digest's alone. A root
`app` of no file beside `src/app` — what deleting the route below leaves — is refused, and so is a
root `app` that is no directory: the App Router finds `app` by its existence alone, over `src/app`,
and would find none of the pages there.

With Next.js, `next dev` and `next build` run as Next.js runs them, through the adapter or after the
CLI. The adapter compiles such an application as a bundler's plugin does — its sources and outputs
where the loader's root says, its JSX by the configuration of the directory Next.js runs in, as of a
build of the authority, and its `app` directory as the App Router finds it there — and builds
nothing of the authority's: no route, no rewrite, no gate, no
Cache Components required. Of a production build, it checks what the roots may hand their clients
against the final config, and defines the build where nothing resolves otherwise what the compile
read ([A component](#a-component), of the nested reads of JSON props) — and none of a
`typescript.tsconfigPath` that is absolute, which Next.js joins onto its directory all the same. Of `next dev`, it compiles
as Next.js reads its config, and tells the loader the directory Next.js runs in (`devProjectDir`):
the loader then compiles the application before it answers an import of a component's source, as
the adapter does — skipped where nothing the compile reads changed — and tells Turbopack each file
the compile read (`addDependency`), whose change runs it again: each under the root Turbopack reads
(`turbopack.root`, `devRoot`), as it fails a loader that tells it of a file outside it, and, of a
refusal, each place a relative import it found no module of would be written, which creating the
module repairs. So an edit of a component, of a
custom hook or of a helper it reads is compiled as Next.js reloads the component, and a refusal is
the page's error, of the files the attempt read, until the edit that repairs it. A file the
compile reads that no file it read names — a route middleware added to `app` — is read at the
next edit of one, or at a restart: Turbopack runs a loader again on a change of a file it was told
of, not of one added to a directory. A production build's loader answers at once, as before, and so
does `next dev` after the CLI, without the adapter: a change then takes a run of the CLI. `reactive
dev`, which builds and runs the authority beside Next.js, refuses an application that says
`authority: false`.

With vinext, Waku, or another framework of React Server Components on Vite, the package's Vite
plugin (`./vite`) compiles it, listed before the framework's:

```ts
// vite.config.ts
import { reactiveState } from '@arkorlab/reactive-state/vite';
import vinext from 'vinext';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [reactiveState(), vinext()] });
```

```ts
// waku.config.ts: Waku has no App Router, and Vite resolves the configuration's paths as the
// compile does.
import { reactiveState } from '@arkorlab/reactive-state/vite';
import { defineConfig } from 'waku/config';

export default defineConfig({
  vite: { plugins: [reactiveState({ app: false })], resolve: { tsconfigPaths: true } },
});
```

It compiles as each of Vite's environments starts its build — the first compiles, the others are
the digest's — and refuses the build where the compile refuses, by the compile's message; in
`vite dev`, as the server starts, and again on each change Vite's watcher reports of a file the
last compile read, of a place a refusal's repair may write — outside Vite's root too, which its
watcher is told of — of a file added to the sources or taken from them, of sources outside Vite's
root too (a monorepo's package of components, `src: '../shared/components'`), whose directory its
watcher is told of whole, or of any file while a compile runs, which queues one after it. What the compile writes, Vite reloads as it reloads any
module; `vite build --watch` builds again on a change of each file the compile read; a refusal is the error of each import of a component's source, and the overlay's — the
browser updates nothing meanwhile, which would take the overlay away — until the change that
repairs it reloads the page. An import of a component's source is answered with its
root's, as the loader answers it — of the application's own, as the loader's rule takes them, and
not of a query by which Vite answers otherwise (`?raw`, `?url`, a worker), which is the source's. Its options are the compile's — `src`, `out`, `tsconfigPath`, and
`app`, the App Router's `app` from Vite's root, found as Next.js finds it unless named, or `false`
of a framework of none — and Vite's own output is left out of what it reads, by the directory each
environment writes under, but the output's own where that directory holds the sources or a place of
the App Router's `app`, named or found (`app/dist` leaves `app`'s middleware to the build's refusal). vinext's React Compiler (`vinext({ react: { compiler: true } })`) runs on
the clients the compile writes, as on the application's own: `'use no memo'` keeps one as it is.
Vite loads the plugin's TypeScript as Node does (`vite build --configLoader native`), or in its
module runner (`--configLoader runner`, and Waku's reading of `waku.config.ts`), which closes once
the configuration is read: the compile is Node's own, whatever loaded the plugin, as it reads the
compiler when it first compiles (`src/vite/compile.ts`).

With rshono, or another framework on Rspack, the package's Rspack rule (`./rspack`) compiles it: the
function rshono's `rspack` hook takes, which adds a rule of the package's loader for each
`*.reactive.tsx` after the configuration's own (`reactiveState()(config)` of a configuration of
Rspack's own):

```ts
// rshono.config.ts
import { reactiveState } from '@arkorlab/reactive-state/rspack';
import { defineConfig } from '@rshono/core';

export default defineConfig({
  deploy: 'node',
  rspack: reactiveState({ skip: ['.rshono', 'dist'] }),
});
```

No other step of Rspack's compiles the application, so the rule tells the loader to compile it
before it answers, of a build as of `rshono dev` (`devProjectDir`), as `next dev`'s does: the first
import compiles, the others share it, and in a watch the loader tells Rspack each file the compile
read, and each place a refusal's repair may write, whose change runs it again. A refusal is the
loader's error. Of the application's own sources alone, as Next.js's rule takes them — none in
`node_modules` — and of no App Router unless named (`app`; the loader's `devApp`), as a framework
of Rspack's has none. Rspack's output is left out of what it reads (`devSkip`), by the directory
each compiler writes under — `dist` of rshono's build and of a configuration that names none,
`.rshono` of its `dev` — so its two compilers compile alike, and so are the directories `skip`
names beside it: a compiler told of all its framework writes compiles as each other does, as
rshono's `dev` and `build` at once do of `['.rshono', 'dist']`.

Vite's plugin gives the server's bundle the build of the roots (`__REACTIVE_STATE_PROPERTY_BUILD__`)
where it watched the build load what the compile read as it read it: no reading of Vite's plugins
can tell, as the adapter tells of Next.js's config, that
none changes what the compile read, so the plugin watches the build do it, of a production build
alone. Each other plugin's `load` and `transform` is wrapped, of every environment, and of a file
the compile read — a load that answers other code than the compile read of it (its digest,
`properties.digests`), and a file the bundler reads itself that holds other code once the
environment is built — a change by any but those that keep what its clients read — TypeScript's and
JSX's (`vite:oxc`, of Oxc's options that keep what a module reads, of `oxc` and of Rolldown's
`transform` alike: no `jsxInject`, `inject`, `dropLabels` or Oxc plugin, no define that reads a
module, no import's extension rewritten; `vite:react-compiler`, the React Compiler's too), a client
module or a server function made a reference to it (`rsc:use-client`, `rsc:use-server`), of
Waku's a client module of the server's environment made its exports alone, which `rsc:use-client`
then makes a reference to (`waku:vite-plugins:allow-server`, of a server's environment alone), and
the defines (`vite:define`) —
hands every root's props whole, as does a Babel plugin's
(`vite:react-babel`), as Next.js's adapter refuses a `.babelrc`. So does a hook a plugin sets once
it was wrapped, and a plugin Rolldown runs that the environment has not: each environment's build
checks, as it starts, what Vite hands Rolldown. A plugin's `options` is wrapped too: one that
changes the plugins Rolldown runs, or its transform but the defines, or defines what reads a
module (each define Vite's own adds of the configuration is checked so), hands props whole. A
module another plugin loads before the compile answered which files it read (`this.load` of a
`buildStart`) is told of once it has. Of each environment its
last build alone counts — a scan of plugin-rsc's (`build.write: false`) is forgotten once the
environment is built again — and a last build that writes nothing hands props whole. A hook another
plugin calls as a function of its own is watched too, and its change, of no environment, hands
props whole. Each environment resolves each
import the compile followed (`resolutions`) of what it loaded, and each request of the runtime,
which must answer the file the compile read, and the runtime's own package, of this copy's own
sources — another installed copy's modules go unchecked — a resolution that throws answering
neither; and every define must
read nothing a module holds — JSON, `undefined`, a member of `globalThis`, or an object of members
each of those, as Vite defines `import.meta.env` of the configuration's `import.meta.env.*`. The runtime's
reading of the build is written a stand-in of a build's length that no build is
(`b_@reactive-state:pend`), and once every environment's last build wrote its bundle — of none that failed, and after any built beside it — as
plugin-rsc's last ends, the server's before the client's, and before a framework's own steps
after it render of the server's bundle, as Waku renders its static pages, which so hand what their
clients read — or else once every environment is built, the server's bundle is given the build's
id in its place, of the same length, so its source maps hold, in each file of code a server's environment wrote, wherever its
output wrote it, where every environment was built before the plugin's hook — one a later hook
builds would go unwatched — and an environment built once the build was checked takes the id back
from each place it was written at, and from no root of the same file, which reads it too: a build
fails where such a file changed since, as the place is no longer known. A file a compressed copy of
is beside keeps the stand-in. A configuration resolved once a build started is another build's,
which selects of its own and leaves the files of the last as they are — but a server's, a
preview's or a dev server's, which builds nothing of the build's (Waku's build of Workers renders
its static pages through a preview of the same plugins): the build keeps its selection — a dev
server's own environments, which build nothing of the bundle, neither take the id back nor are
watched, and its compiles tell the build nothing — and an environment built after takes the id back, though not from a page a framework rendered of the
server's bundle before it; a hook of an inline plugin
it hands again is wrapped once, and tells the build that watches it now alone. The plugin is one of the
whole build (`sharedDuringBuild`): of a builder that shares neither its configuration nor its
plugins, Vite's default, it watches the plugins each environment's own configuration makes anew,
and so does a plugin an environment answers inside a list or a promise of one. Where
anything refused it, the stand-in stays, each root hands its props whole, and the build says why
in one line. A build of Vite's builder alone selects, which builds every environment the
application runs in: a build of one environment (`vite build` of no `builder`) leaves the
browser's bundle unwatched, and selects nothing. `vite dev` and `vite build --watch` select nothing,
as Next.js's adapter defines nothing in development; a step of the bundle's chunks (`renderChunk`, `generateBundle`: its
minification, its assets' URLs) is not watched, as the adapter reads no minification.

Rspack's rule gives the server's bundle the build of the roots of rshono's production build alone,
where it watched the build load what the compile read as it
read it, as Vite's plugin does: rshono's `rspack` hook says of each configuration which compiler it
is of (`isServer`) and that it builds (`isDev: false`), and the rule gives both compilers one plugin
of the selection (`src/rspack/property-build.ts`), and keeps the runtime in the server's bundle — a
rule of `externals` ahead of the configuration's own answers `false` of `./no-authority` and
`./no-authority/client`, so rshono's Node preset, which keeps the server's packages out of it,
bundles it, of the React rshono renders with. A configuration of Rspack's own, of no such hook,
`rshono dev`, a build that watches and a build of two browser's compilers select nothing. Each
compiler compiles as its loader does, and checks, once its modules are built: Rspack's own plugins,
of the configuration or of another plugin's `apply` — a define that reads what a module holds (a
function, an expression; JSON, `undefined`, a member of `globalThis`, or an object of those reads
nothing), another value of the runtime's global, `ProvidePlugin`, `NormalModuleReplacementPlugin`
and `ContextReplacementPlugin` hand every root's props whole — a store of virtual modules
(`VirtualModulesPlugin`), a file system of plugins' (`experiments.useInputFileSystem`), a reader of
modules' files of a plugin's (`readResource`), a child compiler of a plugin's, which builds modules
apart, made or run, and a rule whose loaders' options Rspack keeps of one module or one loader
alone, by their ident — a `use` of a function, or an ident two loaders give; and, of each module of
a file the compile read and of the runtime's own, a module of JavaScript, matched as no other
resource, whose imports Rspack parses (`module.noParse`, of its whole request, its loaders too, as
Rspack reads it), of no loader but those that keep what its clients read — the package's own;
Rspack's SWC loader, of the options that keep what a module reads (TypeScript's, JSX's, the syntax's
lowering, the kind of module it writes, React's Server Components; no plugin of SWC's, optimizer,
`baseUrl` or `paths`, import rewritten — by `module.resolveFully` or `outFileExtension` too — or
React Refresh); rshono's `env-shadow-loader`, of the prelude rshono writes; and its
`page-entry-loader` — and each import the compile followed resolved to the file it read, and each
request of the runtime to its own package, of this copy's own sources, in the bundle: an alias to
another module, an import a plugin ignores, a runtime kept external, or a package made external as
another (`react` as `preact/compat`) hands props whole. A module's file is read of its path as
Rspack writes it, a `#` of it too. Once each compiler is done, it must have loaded a file the
compile read, each file it loaded must hold what the compile read (`properties.digests`), and the
record still name the build. The runtime's reading of the build is defined the stand-in, and once
both compilers are done — whichever ends last, before rshono imports the server's bundle to render
its static pages — the server's bundle is given the build's id in its place, where each of its files
holds what the build wrote: of a file the build did not write (`shouldEmit`, another file system),
the one on disk is an earlier build's. Where anything refused it, the stand-in stays, each root
hands its props whole, and the build says why in one line (Rspack's infrastructure logger, of
`reactive-state`). A JSX runtime of another package (`jsxImportSource`, Oxc's `jsx.importSource`,
SWC's `importSource`), of Vite's plugin too, is taken to hand each element the props its JSX gives
it, as React's does, which the compile reads. The React Compiler, which Rspack runs by
`babel-loader` or a plugin of SWC's, hands props whole there, where Vite's plugin takes it; a step
of the bundle's chunks (its minification) is not watched, as of Vite's.

Both are verified on Node and in workerd, by the fixtures `fixtures/vinext-reactive-state` (`vinext start`, and
`vite preview` through Cloudflare's Vite plugin) and `fixtures/rshono-reactive-state`
(`rshono start`, and `wrangler dev` of its build for Cloudflare): `test/bundlers/`.

What only the authority runs is refused where it stands:

- the authority's options — `database`, `session`, `sessionChange`, `prepareOperation`, `prefetch`
  and `prefetchCache` — by `withReactiveState`, and by the compile (`--database` to
  `--prefetch-cache`);
- a dynamic site: a reactive component the JSX renders of the page's own states, which the
  authority renders of them each time they change;
- a runtime import of `useReactiveState` in a component or a module it loads. Use React's
  `useState` instead and pass a value as the initial state. Field bindings require an authority;
- a server part's import of `@arkorlab/reactive-state/server`, whose reads — `requireUser()`,
  `currentUser()` — the authority alone answers. A module of the application's that reads one is
  imported as it is: what it reads throws where it is called, saying so. The framework's own
  functions read the request (Next.js's `cookies()` and `headers()`);
- a route middleware (`middleware.ts`) in the `app` directory, which would run nowhere and leave its
  routes unguarded: check the request in the page, or in Next.js's Proxy (`proxy.ts`);
- the route a build of the authority wrote into `app/` (`api/reactive-state/[...path]/route.ts`),
  which Next.js would build of outputs this build does not write: delete it, and any directory it
  leaves empty.

## Routes and shared views

A page that renders a reactive root of its route's params alone — `const { projectId } = await
params; return <PublicBoard projectId={projectId} />;` — and reads nothing of the request is one
document for every visitor. Nobody declares it so: the compile finds it, the authority renders it
once with no session and keeps it current, and the platform's edge answers every request of it
from what the authority made, after asking the authority whether it still may.

### What a compile registers

The compile reads the application's pages and registers each that renders a root of its route's
params as a route (`.reactive/routes.ts`, `routes` in `manifest.json`): the route as Next.js names
it (route groups left out, including complete groups beginning with interception markers such as
`(.)` and `(.)foo)`; a folder `%5F` escapes, `%5Fadmin`, as the `_admin` Next.js serves it at;
a dynamic segment of one param by any name Next.js gives it, `[$project]` and `[project-id]` among
them), the page, the root, which param each of the root's props is, the
route middleware around it, outermost first, whether the page blocks — runs an `await` before it
returns, its own or one of a function it renders outside any `<Suspense>` (below), with no
`loading` file along the route — and whether its document is shared. The
page is read where it renders the root itself or through one function of its own file; a prop of
`searchParams`, of a literal, or given only on some branch registers the route as the request's,
never shared, and so does anything else the page renders of its params; a page that renders the
root on some of its paths alone — under `&&`, in one branch of a `?:`, in a callback, past an early
`return` — registers none.

A tag is the imported root, a function of the file or `react`'s `Suspense` only where nothing
around it declares the name again: after `const Root = Other`, `<Root slug={slug} />` is no element
of the root, and the page registers none — nor after `const { Root } = await params`, nor with
`{ params: Root }` the page's parameter, and nor is `<root />` of a default import named `root`, a
tag that begins with a lower-case letter being an element of the browser's. Around the root, and around the function that renders it,
the reading passes through what always renders its children — an element of the browser's (`<main>`,
`<stamp-shell>`, `<svg:g>`), `<>…</>`, and `Fragment` and `Suspense` of `react` — and through no
other component, which may leave them out: `<Gate><Root slug={slug} /></Gate>` registers none, as
`<UI.Gate>` does and a `Fragment` imported of another module, while a component beside the root,
`<main><Banner /><Root slug={slug} /></main>`, takes nothing away. The parameter of the page, and
of that function, is its props whole (`props`) or a pattern of the names it is given, each written
plainly (`{ params }`, `{ params: routeParams }`): a rest (`{ ...params }`, `...props`), a default
(`{ params = fallback }`, the function's `props: Props = fallback`) or a computed key
(`{ ['params']: params }`) registers none. Props held whole are read by a name written as text —
`props.params`, `props['params']`, a template of no substitution — and a key the code computes,
`await props[key]`, or the props handed to a function, `readQuery(props)`, registers none. A page
is registered through parentheses, `as`, `satisfies` and `!` around the awaited params, around a
name that holds them and around what the function is handed: `const { slug } = (await params)`,
`<Inner params={(params) as Promise<{ slug: string[] }>} />`.

The `await` that blocks is any the page, or a function it renders outside a `<Suspense>`, runs
before it returns, whatever it awaits and wherever it stands — `const banner = await loadBanner()`,
`const q = (await searchParams).q`, `<main data-slug={(await params).slug}>`, a `<Suspense>`'s own
`fallback={<p>{(await searchParams).q}</p>}` — and none in the body of a function the page only
holds, `const load = async () => await Promise.resolve('x')`. A name a pattern binds of
`await searchParams` is a value of the search params where its default and its computed key read
constants and such values alone — `const { q = 'all' } = await searchParams`,
`const { raw, q = raw?.trim() ?? 'all' } = await searchParams` — and none where either reads a
param, what a module's function answers or a name the pattern binds after it
(`{ q = slug.toUpperCase() }`, `{ [slug]: q }`, `{ q = fallbackQuery() }`, `{ a = q, q = slug }`):
a root given it registers none, and a page that renders it elsewhere, `<main data-q={q}>`, is
registered. And a param the root is given is the route's own as the root renders: a page that may
change it, or that hands it to a function which may, registers none — a catch-all's `slug.pop()`,
`slug[0] = 'x'`, `Object.assign(slug, ['x'])`, `mutate(slug)`, under another name
(`const alias = slug`, then `alias.shift()`), in an attribute of an element around the root
(`<main title={slug.pop()}>`), and in a function written above the constant that binds it and
called below (`const mutate = () => slug.pop()`) — while a read keeps it: `slug[0]`, `slug.length`,
`slug.join('/')`, `encodeURIComponent(id)` in a template.

A page that cannot be registered but may render a root under a middleware
with a guard is refused, as is a guard that reads a param the page does not hand the root: a guard
is run of the root's props, through the mapping. Later JSX attributes and spreads replace earlier
prop mappings in source order; a later explicit route param or unconditional literal spread of that
param restores its mapping. Unknown spreads
remain outside the guarded page grammar.
A guarded page that reaches a reactive root through ordinary local components, barrels or literal
module loads is refused when that root cannot be associated with the route and its param mapping.
The check follows value-bearing render paths to reactive component boundaries. A static import
binding with no runtime read adds no root association; erased type-position reads and reads of a
lexically shadowing name do not use that import. Runtime module effects retain their existing
admission checks. Literal unshadowed CommonJS `require` loads are followed beside dynamic imports;
a function, parameter or other local binding named `require` is not that module loader. A specifier
is literal written bare or within parentheses, `as`, `satisfies`, `!` or an assertion in angle
brackets (`import(('./Panel.reactive'))`), as the module kinds and the reach read it; one the code
computes names no module.
Page association skips literal module loads in browser-only effects and native event callbacks,
including helpers used only there. Loads in render, mixed callbacks, memo initializers and
application component props retain their server association.
Used external import assignments (`import Root = require('…')`) follow the same lexical runtime
binding checks. A value re-export retains a conservative association to its source module,
including a helper beside the page's own default component; a type-only re-export does not.
External import assignments themselves add no beside-render code: their runtime targets are
judged through the ordinary module graph. Internal namespace member aliases remain evaluated code.
A bare binding value provably discarded by `void`, an expression statement or a comma contributes
no root association; transparent parentheses and erased assertions preserve that proof. A call
such as `void Root()` still executes the root. Calls, assigned values and values handed to code
retain conservative association without inferring arbitrary callee or render-result effects. An indirect
render of a root already registered under the same middleware chain remains accepted.
Literal unshadowed CommonJS `require()` calls participate in the same root discovery as literal dynamic imports. A default destructure, namespace read, named barrel or constant component alias does not add a registered page shape: if its reactive root has no route under the same middleware chain, the guarded page is refused. A lexical application function named `require` is not that native module load. Ordinary nonreactive CommonJS components, pages without guards and roots already registered under the same chain keep their existing behavior.

The same literal CommonJS dependencies are followed through ordinary imported wrappers, named barrels, local rendering functions and further local wrappers. These positive source edges retain the existing value-bearing, cycle and reactive-component boundaries; type-only bindings and lexical loader shadows do not add a rendered root. Module discovery does not register a new page shape or exempt any runtime work from the existing untracked-input checks.

A guarded page's value-bearing ES module re-exports enter the same root-association check as its value imports and literal module loads. Named and default re-exports, namespace and star re-exports follow the existing runtime dependency names through ordinary local wrappers and barrels, retaining cycle and reactive-component boundaries. Whole and per-specifier type-only exports and empty export clauses add no value edge. Native TypeScript external import assignments (`import Root = require('./root')`) use the same already-admitted literal-module predicate at the page and through imported wrappers; their type-only form adds no value edge. A root that cannot be mapped to the guarded page's existing route shape is refused; this does not register a new page grammar or change the untracked-input policy.

Every root a guarded page reaches is checked independently, including an additional root reached through an ordinary local component beside the page’s registered main root. Registering one root does not associate its siblings with the middleware. An additional root without its own registered route under that same chain is refused; an already associated root, an unguarded page and a type-only import keep their existing behavior.
A value import written `import { default as Root }` registers the same root as an ordinary default
import. A runtime namespace import of a root remains subject to the guarded unmappable-page refusal;
a type-only namespace import associates no runtime root.
So is every page and route handler under a segment `[__proto__]`, a param Next.js hands none of:
it matches a path's params into an object by assignment, which makes the name the object's
prototype. A route's params and its root's props are each map's own wherever the authority and the
delivery route make one, `constructor` among them.

A validated JSX `key` on the page’s reactive root stays React element metadata and contributes no registered root prop. Its identifier must still name a destructured route param before it is excluded. The same rule applies inside the supported Suspense helper shape; literal or computed key values, unrelated identifiers, spreads and duplicate attributes do not gain a new page shape. The generated route registries therefore match the props React actually gives the root, including parameter lookup and guard evaluation.

Request-private wrapper and search-parameter pages also exclude React's reserved `key` from both route-param mappings and ordinary given-prop lists. The existing value and spread checks still validate each original key expression before excluding it; unsupported values do not gain a new registered page. This keeps authorized and denied guard evaluation tied to the real props React hands the root, without extending the exact shared-page grammar.

Named parallel-slot `default` files (`@panel/default.tsx`, including the existing ts, jsx and js extensions) enter the same source walk as slot pages. They register no served or reactive route. A guarded root without a matching registered owner is refused by the existing middleware association check; every remaining default under route middleware is refused by the existing unsupported-slot rule, including plain defaults and a root already registered under the same chain. Defaults without middleware, private folders and nonconvention files keep their previous behavior. This closes fallback rendering on a full page load without adding parallel-slot route registration.

The same middleware-chain checks inspect the layouts, templates, loading files and not-found boundaries applicable to each served page, including roots reached through ordinary local wrappers. A wrapper's additional root must already have a registered page under that same chain; otherwise the compile refuses it where the wrapper imports it, since its later renders would carry no route guard. Wrappers under no guard, type-only imports, private folders and roots already registered under the same chain retain their existing behavior. An application with no route middleware has no chain around any page, so none of these refusals can arise, and the compile skips reading each page's imports for them, which cost an application of a few hundred pages a quarter of an hour.

The server `forbidden` and `unauthorized` boundaries follow the same root-to-middleware-chain checks, including applicable ancestor files and indirect reactive roots. Next uses these boundaries when `experimental.authInterrupts` is enabled. The compiler does not execute Next configuration and checks these source conventions conservatively even when that runtime option is disabled; such a refusal is a static association restriction, not evidence that the disabled boundary ran. Matching-chain registrations, boundaries without guards, type-only imports, private folders, sibling files and nonconvention filenames retain their existing behavior. The existing tsx, ts, jsx and js convention extensions apply.

A segment's not-found boundary, including an ancestor boundary, can replace a guarded page after `notFound()`. Every reactive root it renders must have its own registered page under that same middleware chain; otherwise the compile refuses the boundary before an unassociated root can render or replay writes without the guard. Same-chain registrations, unguarded boundaries, type-only imports, private folders and sibling boundaries keep their existing treatment. A global not-found file for unmatched URLs is not a segment wrapper.

Registering one root of a guarded page does not exempt additional roots reached through its other
rendered components. The same checks include the page's applicable server `not-found`, `forbidden`
and `unauthorized` fallbacks. Each such root must already have a registered page under the same
middleware chain; otherwise compilation refuses it because its later renders would omit the guard.
Unguarded and orphan fallbacks retain their existing behavior. The routing-level `global-not-found`
document is outside that page tree.
Under a route guard, a dynamic import or unshadowed CommonJS load whose specifier is not a string
or no-substitution template literal, and a load of the modules a pattern matches
(`import.meta.glob`), is refused in the page and its already-followed value-bearing
local modules: a root behind the unresolved load could lack the guard association. So is any read of
CommonJS's `require` there that is no call of it, as it may load any module — another name of it,
`const load = require`, `require.call(…)`, `require.context(…)` — but what loads nothing, a test of
what it is, `typeof require`, or `require.main === module`, the path `require.resolve('x')` answers, and
its type: load the module by `require('./x')` or an `import`. Existing
browser-only pruning, lexical require shadows, literal loads, component boundaries and unguarded
pages keep their handling; the compile does not evaluate computed specifiers.

A route is shared where nothing of its tree — its root and every component the root renders — nor
the guards of the route middleware around it, nor its page and what renders around it in its
document (its layouts, templates and loading states, and the access fallbacks Next.js puts in its
Flight tree), can make its document differ between requests. It is not where:

- what any of them reaches reads the session's identity (`requireUser()`, `currentUser()`);
- what any of them reaches reads an input nothing tracks (below), imports a module of the
  platform's — a built-in of Node's, bare or prefixed, as Node's own list has it, `node:crypto`,
  `os`, a literal `require('node:os')`, or `cloudflare:workers` — or loads one by a name it
  computes, `require(name)`, `import(name)`, or the modules a pattern matches,
  `import.meta.glob('./widgets/*.tsx')` (webpack's `import.meta.webpackContext` too), which the
  compile cannot classify: import each, or load each by a literal;
- it imports a package — any but React, Next.js and the framework: `format` of `date-fns`, a data
  client — but what the list of known exports takes ([What an application may import of a
  package](#what-an-application-may-import-of-a-package)), a class helper of `clsx`, an icon of
  `lucide-react`, and, of what the authority evaluates, Drizzle's builders, where nothing the
  modules it reaches, nor the database's module and what it reaches, run as they load can read the
  database or make a query builder (below). The compile reads no package's code, and the reason says
  what is read of which, and the module of the application's that imports it where that is another
  than the one named: "`app/layout.tsx` reads `format` of `date-fns` (in
  `lib/utils.ts`), a library whose code the compile does not read" — or the default export, the
  whole of a namespace import, "(exported again by `lib/utils.ts`)" of a module that exports it
  again, "loads `x` by `import()`", "imports `x` for its effect alone". Of a
  `'use client'` module it says what to do where only the browser runs the read: "load it by
  `import()` in the handler or the effect", which no render loads. An import of types alone, inline,
  `import { type Locale } from 'date-fns'`, loads the module all the same, and is said so, with
  `import type { Locale }` to write instead — and a re-export of types alone,
  `export { type Locale } from 'date-fns'`, with `export type { Locale }` — of any package the list
  below does not name, Drizzle's builders among them, as an import for its effect alone is. A
  builder of Drizzle's whose names Next.js renders is said as one ("… one of Drizzle's builders, as
  Next.js renders it, which holds no database: read it in a reactive component's server part, which
  the authority runs"); and a relative path that resolves to no file, which is no package, as a
  module the compile cannot read ("reaches `../content/docs/a.mdx?collection=docs` …, a module the
  compile resolves to no file, and so cannot read"). A closed list of the exports the compiler's
  authors have read (`known-exports.ts`) takes a read of a module it names where each name read is
  listed, by its name — a namespace's import, `export *` and a load read the module whole, and are
  refused — an import or a re-export of types alone, inline, which reads no name and at most loads
  the module, whose code as it loads was read with the entry, and an import for its effect alone,
  where the entry says the module is inert; and where what is installed is the entry's package, of a
  patch of the minor read, at or above it, of no pre-release, in each place the code may load it
  from. A component, a guard and a module of custom hooks are loaded from `.reactive`, where the
  compile writes them,
  and any other module from its own place: the package must be installed there, and where it is
  installed in the other of the two — the source's own directory, or `.reactive`'s — it must be one
  the list takes too, as with `src: '../shared/components'` of a package of its own. An entry names
  each package its code loads besides, but React, with the version it was read with (`dependencies`,
  `clsx` 2.1.1 of `class-variance-authority`, whose own range is `^2.1.1`), and the one installed
  must be so too, looked up from the listed package's real directory, as its code finds it. Each
  `package.json` so found is among what the compile read, and where it was found, or that none was,
  and where a link leads to it, among what a cached build checks: so another version is another
  build, and a cached build compiles again as the package its code loads, or one that one loads, is
  upgraded, removed, installed or replaced by a linked one of the same `package.json`. Any other
  read of a listed module stays a library read and says why: "reads `cx` of `clsx`, an export the
  compile has no reading of", "reads `clsx` of `clsx` 2.2.0, a version the compile has not read
  (2.1.1 to 2.1.x)" — "… 3.0.0 where the compile's output loads it, …" of the copy `.reactive` loads
  —, "reads `cva` of `class-variance-authority`, which loads `clsx` 2.2.0, a version the compile has
  not read (2.1.1 to 2.1.x)", "… by which the package `other` is installed, …" of an alias
  (`npm:other@2.1.1`), "… a package linked from `../workspace/clsx`, …" of a workspace's or of `npm
  link`'s, whose code its version does not tell, or "… a library whose installed version the compile
  cannot read"; of `export *`, "write `export { clsx } from 'clsx'`"; and of types alone at a
  version not read, "imports types alone of `clsx` 2.2.0 by `import { type … }`, which loads it all
  the same, a version the compile has not read (2.1.1 to 2.1.x): write
  `import type { ClassValue }`". It is said before what a module keeps (below), as what a listed
  maker answered is state only where the list does not take its read. Known limits: a package
  changed where it is installed that keeps its version — `patch-package`, `pnpm patch`, one
  installed from Git — and a bundler's alias of a listed module (`turbopack.resolveAlias`, webpack's
  `resolve.alias`), which the compile does not read;
- a module it reaches keeps what may change between calls, or holds what another module writes
  (below);
- a component of the tree binds a field or shows a dynamic site ([Dynamic sites](#dynamic-sites)),
  holds a state the page writes, or renders of a page's state;
- the page, or a layout, template or loading state above it, reads the request — `next/headers`,
  `connection()`, `searchParams` as an identifier, a property selector or a binding key, known by
  Next.js's public files and its own re-exports alike — or uses the database: a call of it,
  `orm.select()`, or the handle or a table of it held by another name, `const todos = db.todos`,
  handed on, read off its module imported whole, exported again or loaded. Only the authority's
  evaluation answers the database, and Next.js's render of the page throws of it; a read in a type
  alone, `type Schema = typeof db`, uses it nowhere;
- what Next.js renders reads the request's query as a part renders: `useSearchParams`, which a
  Client Component reads as the server renders it too;
- the page or what renders around it renders a reactive component beside the root, one the
  authority renders for a session alone, which a document rendered for none would hold empty — a
  component they render is judged as the root's are;
- the application has a proxy — a file `proxy.ts`, or `middleware.ts` by its older name, beside the
  app directory, where Next.js reads one — which runs ahead of every request and may change any
  response, in the edge's gate and the delivery route's alike.

Where any is so, `shared` is `false` and `private` says why, naming what and where, and what to
change where a reason has a change to name; the route's root renders for each request's session,
as any root, and a production build says so ([What a build says of the routes it renders for each
request](#what-a-build-says-of-the-routes-it-renders-for-each-request)). A route's name means
nothing: the board moved from `/boards/[projectId]` to `/published/[projectId]`
(`variants/zc-renamed-route`) is registered and shared there.

The closed list of exports above (`known-exports.ts`) is kept true by tests, as nothing checks at
run time what a listed export does. They read each package as this repository installs it
(`test/known-exports-installed.test.tsx`): the version is the entry's; the file each layer loads —
Next.js's Server Components, its server's render and the browser, and the authority in Node and in a
Durable Object — is the one written, and every other its `exports` names is read beside it; every
module those reach, in the packages it depends on too, is of the digest it was read by hand at —
each icon of `lucide-react`, of the one shape they are all written in — and the closed rules find in
it what is written, and no more (`test/support/known-readings.ts`, which says what each does past
that); and each export but an icon, called of arguments frozen whole, does what its kind says, and
one icon, rendered, stands for the rest, as one function makes each. An upgrade fails them, and the
package is read again. Each entry names every package its modules reach but React, by the version
installed, and the suite holds that it does: `clsx` 2.1.1 of `class-variance-authority`, and
`@radix-ui/react-compose-refs` 1.1.7 and `@radix-ui/utils` 0.0.5 of `@radix-ui/react-slot`. What the
list makes of an application is pinned a form a row (`test/compiler-library-reads.test.ts`), with
what must stay refused whatever it names, and of shadcn/ui's two styles, the project fixture's
variant `shadcn` and its overlay `shadcn-v4` (`test/compiler-variant-shadcn.test.ts`). One package
was read and held back, `radix-ui` 1.8.4 for its `Slot` (`test/support/known-held-back.ts`): the
namespace of `@radix-ui/react-slot`, each member of which bears out a component's claim, but whose
import loads every primitive of Radix's, and with them, in Node, which the authority runs in,
`tslib.js`, which writes its thirty-two helpers into the global object as it loads. They are
functions that hold nothing, the same at each load, and no bundle of Next.js's or of a Durable
Object's writes them; `test/known-exports-held-back.test.tsx` pins both, and the list's second batch
judges it.

Four of those questions are answered by closed rules (`closed-sharing.ts`): what nothing tracks;
what a module keeps between calls; what one
module writes of what another holds; and, of a shell's judgement, what a module holds a value by.
Each is a list of the forms it takes, and refuses or declines the rest. It follows no call of the
application's, and a name no further than the function it stands in — but two, as far as the file:
a function of a module's top level that the module exports none of, by the reads of its name; and
what a constant the code writes whole holds, by each name the file gives it. A module a party
reaches is read whole, each of its functions whichever is called. The database and the operations a
module may call are read as the paragraphs after the rules say, by closed rules too, and so is what a
module runs as it loads beside Drizzle's builders. The authority's render checks some of the rest as it runs (below); what a module, or the isolate, keeps between
calls, and what Next.js renders around a root, nothing checks at run time, and a form the rules do
not know keeps the route the request's.

**What nothing tracks** (`closed-untracked.ts`), read off each node where it stands:

- A global, by its name — one no declaration around the read gives — but the language's own and
  those the platforms hold alike (`BUILT_INS`, `PLATFORM_ALIKE`), which the forms below read:
  `fetch`, `crypto`, `performance`, `setTimeout`, `window`, `document`, `localStorage`,
  `globalThis`, a global of the application's own, wherever read, called or held; `process`, but
  `process.env`; and those of the lists that answer of the host, `Atomics`, `eval`, `Function`,
  `SharedArrayBuffer`, `WeakRef`, `FinalizationRegistry`, `WebAssembly`. A name only declarations
  that bind nothing that runs give, `declare global`, a namespace of types alone, is the global's
  (`closed-untracked-names.ts`).
- The clock: `Date.now()`, `Date()`, `new Date()` of no argument or of a spread, `Date` held or
  handed on, `Temporal.Now`, the `timeStamp` of an event made there, `new Event('x').timeStamp`,
  and a `File` made of no `lastModified` written as a number, in options of no spread.
- The time zone: a date made of parts, `new Date(2020, 0, 1)`, or of what may be text of local time,
  `new Date('2020-01-01T00:00')`, `new Date(when)`, and `Date.parse` of anything but ISO's text of
  an instant written there — not a date of a number written, of ISO's text of a date alone or of a
  date-time of an offset, or of `Date.UTC(…)`; a date's methods of local time, by their names on any
  value, `getHours`, `getDay`, `getTimezoneOffset`, `setDate`, `toDateString`, `toTimeString` — not
  `getUTCHours`, `getTime`, `toISOString`; and a date made there written as text,
  `new Date(0).toString()`, `String(new Date(0))`, `` `${new Date(0)}` ``, an operand of `+`.
- The locale, by a method's name on any value, whatever it is given: `toLocaleString`,
  `toLocaleDateString`, `toLocaleTimeString`, `toLocaleUpperCase`, `toLocaleLowerCase`,
  `localeCompare`.
- `Intl`, by each member read of it — but a class of it made there of a locale the code writes that
  the language knows, `new Intl.NumberFormat('ja-JP')`, `new Intl.PluralRules(['ja-JP', 'en-US'])`,
  which answers everyone alike; of a date's
  format, `Intl.DateTimeFormat`, only where a time zone is written too, `{ timeZone: 'Asia/Tokyo' }`
  of no spread after it, and no method is taken off it where it is made:
  `const { format } = new Intl.DateTimeFormat(…)` writes the present wherever it is later given no
  date. Of no locale, of one the code computes or the language does not know, and of
  `new Intl.Locale('ja-JP')` and `supportedLocalesOf`, it reads the host's.
- The present, of a date's format given no date: `format()` and `formatToParts()` called of
  nothing, of `undefined` written or of a spread, on any value; `day.format(row.createdAt)` reads
  none.
- Chance: `Math.random`, read or taken off, `const { random } = Math`; `URL.createObjectURL`, and
  `URL` held whole.
- What any pattern of the isolate matched last, which may be another visitor's text: `RegExp.$1`,
  `RegExp.lastMatch`, `RegExp['$&']`, a member by a key the code computes, `const { $1 } = RegExp` —
  not `RegExp.escape`, `RegExp.prototype`, nor a pattern made, `new RegExp('a', 'u')`; and a member
  `$1` to `$9` read off anything, as `RegExp` is reached by more than its name, `/a/.constructor.$1`
  (`lastMatch` and the other names so read are a known limit).

A test of what a value is reads none, `value instanceof Date`, `typeof Intl`; nor does a function a
column builder of Drizzle's runs on a write alone, `$defaultFn(() => crypto.randomUUID())` (the
schema, below).

**What runs in the browser alone** (`closed-browser.ts`). Of a reactive component's browser part —
the constants after its states, and what it returns — and of a module of Client Components the
server renders, what nothing tracks is read outside the code of the browser alone:

- a function written in place where React hands it to the browser and never calls it as it renders:
  the value of an event's attribute (`on` then a capital, `onClick`), of `ref`, `action` or
  `formAction`, of any element or component, and the first argument of an effect of React's —
  `useEffect`, `useLayoutEffect`, `useInsertionEffect` — imported of `react` by name or as its
  namespace;
- a function a `const` holds, written in place, or a function's declaration, where each read of its
  name in the function it stands in stands in such code — `const onSave = () => fetch('/a')` of
  `<button onClick={onSave}>`, or within such a function, `onClick={() => save()}` — and what
  React's `useCallback` is handed, read as the function of the `const` that holds what it hands
  back. A hook's list of what its callback depends on, `[onSave]`, is no read;
- a function of a module's top level whose every read in the module stands so, where the module
  exports none of it: `async function signOut() { await fetch('/api/session') }` beside
  `<button onClick={() => void signOut()}>` (without it, one component of the root layout whose
  handler calls a function declared beside it would stop every route and shell under that layout
  from being shared).

A name read anywhere else — called as the part renders, handed to a render prop or a list's method,
spread into props, returned — runs as the part renders, and its function is read; so is an effect
or a callback of another module's hook, `useEffect` of `./hooks`. What React runs as the part
renders is read where it stands: `useState(() => Date.now())`, `useMemo(() => Math.random(), [])`,
`<List render={() => Date.now()} />`.

A function that opens with `'use server'` and is handed so, `<form action={save}>`, is a Server
Function: a person's action runs it on the server, and no render does; so the server runs a
function of `'use cache'` as the browser calls it by its reference. Each is skipped, with what it
alone calls, where what nothing tracks is read; but not where what a module keeps between calls is
(`runsOffServer`): what one request of it writes, another's render may read. The browser's own code
writes nothing a module keeps.

**What a module keeps between calls** (`closed-kept-declared.ts`) is judged by the declaration, and
else by a closed list of the uses
that only read. Nothing checks it at run time, and what one visitor's request leaves in a module a
shared document shows to every other: a form the rule does not know keeps what it holds.

- **The declaration.** A name a module's top level holds state by keeps it, whatever the code does
  with it: a `let` or a `var`, an instance of a class, what a call answers, a `WeakMap`, a
  `TextDecoder`, a class of static fields, a namespace, the global object or the environment whole
  (`const env = process.env`), the rest a pattern takes — "keeps `store`, an instance
  (`const store = new Store()`), which code may change between calls: make it in the function that
  reads it"; of a module the part reaches, the reason names it, "reaches `store` of `lib/store.ts`,
  an instance (…), …", as it names the module of each code it quotes. Not so:
  - a constant the code writes whole (`closed-whole.ts`, `closed-immutable.ts`): a primitive, a
    pattern, a function written in place that says no `this`, an element of React's, a format of
    `Intl`'s; what the language makes that holds nothing of the application's — what its functions
    and methods answer of text and numbers, `Number(process.env.PAGE_SIZE ?? '20')`,
    `Object.keys(LABELS)`, `NAME.toLowerCase()`, and a date, a URL, a pattern or an encoder,
    whatever made of (`closed-made.ts`); an object, a list, a `Map` or a `Set` written of such
    values, `Object.freeze` of one among them, of no accessor, no prototype given and no method that
    says `this`; either of two such; a name, or a member of one, whose value is told where it is
    declared; and what a library's **maker** makes of such values, which holds no data of the
    application's (`closed-makers.ts`) — a font of `next/font`, a component of `next/dynamic`,
    React's `memo`, `lazy`, `forwardRef`, `cache` and `createContext` (`MAKERS`,
    `closed-kept-lists.ts`), and an export the closed list above gives as one, `cva` of
    `class-variance-authority`, called by the name it is imported by, through each module of the
    application's that exports it again by one: not a member of its module's whole,
    `variants.cva(…)`, nor one of a package or a version that is none the list read, nor of a name
    an alias of the application's leads to a module of its own;
  - what a segment's file — a layout's, a page's, a not-found, forbidden or unauthorized page's, an
    icon's or an image's — exports for Next.js alone to read, `metadata`, `viewport`,
    `preferredRegion`, `instant`, where no code of the module reads the name or exports it by
    another; and what `generateMetadata`, `generateViewport`, `generateStaticParams` and
    `generateImageMetadata` answer (`closed-segments.ts`);
  - what a builder of Drizzle's made, and the database's handle or a table of it (below).
- **The uses.** Of a constant the code writes whole that holds an object or a list, each use any
  module of the application makes is followed from the read outwards — through members,
  conditions, the calls the rule knows and the names the file gives what it holds — to one of a
  closed list that only reads (`closed-part-uses.ts`; its names, `closed-kept-lists.ts`): a member
  read that holds a primitive, a function or an element; a comparison, a count, a `switch`, text of
  it; a search, `includes`, `indexOf`, `has`, `get`; a loop or a reduction that reads; a copy read,
  `[...ITEMS].sort(…)`, or one whose objects and lists are given anew, `structuredClone`, JSON's; a
  list mapped, filtered or grouped by a function written there or one the file declares,
  `PLANS.map(toOption)`; an element's props, children and style; `console`, `JSON.stringify`, the
  options of `fetch`, of a `Response` or of a format, `Response.json`, `NextResponse.json`; a maker
  (above), and an export the closed list gives as one that only reads what it is handed,
  `clsx(STYLES)`, `twMerge(...STYLES)`, of a call of the export itself — `cn(STYLES)` of the
  application's hands it on, as the rule follows no call — in any module the application runs, each
  read by the version it loads; and what React's hooks hand back of it, read: `useState(DEFAULTS)`,
  `useContext` of `createContext(DEFAULTS)`, the state of `useReducer` and `useActionState`, the
  snapshot of `useSyncExternalStore`. Any other use keeps it, at the node that makes it:
  - a write in place each time a function is called — an assignment of a member, `delete`, `++`, a
    changing method (`push`, `sort`, `splice`, `set`, `add`), `Object.assign`,
    `Object.defineProperty`, `Object.freeze` or `Reflect.set` into it, a changing method borrowed,
    `Array.prototype.push.call(NAMES, name)`, or called as a template's tag, `` NAMES.push`${name}` ``,
    a pattern of the flag `g` or `y` tested: "keeps what a
    function of its writes between calls, `LAST` (`LAST.value = name`): keep what changes in the
    database or in a state";
  - a hand-out, each time a function is called or as the module loads, of what holds an object or a
    list: returned, yielded or thrown, handed to a call the rule does not read — a function of the
    application's, a package's, a custom hook, a timer — given to a member of another value or to a
    class's field, held by a proxy: "hands `PLANS` on (`return PLANS[0]`), so that other code may
    write it between calls: declare it `as const`, or make it in the function that reads it".

  A literal declared immutable — written `as const`, which TypeScript reads each literal within by,
  or handed to `Object.freeze`, which freezes that one alone — may be handed on, and is kept by a
  write alone. What a module writes into its own constant as it loads is what it holds,
  `SEEN.push({ id: 'b' })` at its top level. A commit through the application's database writes
  nothing a module keeps, `await db.delete(todos)`, `orm.insert(todos).values(START)`; a value a
  builder made, or the database, is kept by a write of a member, or by a method of a builder's that
  changes it, `COUNTED.mapWith(Number)` in a function, alone (`DRIZZLE_CHANGING`).

- **What else a module holds** — a function, a class, a component a library's function made, an
  import — shows no state by its declaration, and no use of it is followed. It is kept by what its
  top level gives a member of it, `viewerName.cache = new Map()` — "keeps a member of `viewerName`
  that code may change (`viewerName.cache = new Map()`): make it in the function that reads it" —
  but a primitive, a function, a component, an element, or a literal declared immutable of those —
  `Button.displayName = 'Button'`,
  `Card.Title = Title`, `Button.sizes = Object.freeze({ sm: 'h-8' })` (`closed-kept-given.ts`); of a
  class, by a static method that writes a member of `this`, `this.instance ??= new Cart()`, or gives
  `this` another name, `const self = this`, and by any code of its members that writes a member of a
  `constructor`; by its hand-out as the module loads to a function of the application's, which may
  give it a member, `withCache(viewerName)`, `attach(Theme)` of what a maker answered,
  `const Theme = createContext(null)`, `attach(inter.style)` of a font's, but not of its names,
  `inter.variable`, or to any call beside one, `FNS.forEach(withCache)`,
  and to a promise's `then`, `catch` or `finally`, to `forEach` or to a timer; by its read within a
  function written in place that the language calls as the module loads, which may hand it
  anywhere, `FNS.forEach((fn) => withCache(fn))` (`closed-kept-handed.ts`; of the modules the judged
  code reaches: what another route's module hands out as it loads is not read, a known limit); and by
  a write in place
  each time a function is called, `recent.last = name`, or as the module loads within a loop,
  `for (const fn of FNS) fn.cache = new Map()` (`closed-kept.ts`). What the code shows holds nothing
  of the application's is handed as nothing, `withCache(String(viewerName))`, and what a function of
  a library's, React's or the language's alone is handed is no state, `memo(Card)`,
  `console.info(Card)`.

Ordinary forms, as the rule reads them, each a row of `test/closed-kept.test.ts` or
`test/closed-untracked.test.ts`:

| What the code writes                                                                     | Shared                            | What to write in its place                                           |
| ---------------------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------- |
| `const NAV = [{ href: '/', label: 'Home' }]`, rendered `NAV.map(({ href, label }) => …)` | yes                               |                                                                      |
| `LIMITS[plan].seats` of `const LIMITS = { free: { seats: 1 } }`                          | yes                               |                                                                      |
| `ITEMS.map(toOption)` in a function, of a `toOption` the file declares                   | yes                               |                                                                      |
| `return PLANS[0]` of `const PLANS = [{ id: 'free' }]`                                    | no: hands `PLANS` on              | `const PLANS = [{ id: 'free' }] as const`, or the list made there    |
| `return { ...DEFAULTS, ...given }` of `const DEFAULTS = { filters: ['open'] }`           | no: hands its list on             | `{ ...DEFAULTS, filters: [...DEFAULTS.filters, tag] }`               |
| `NAMES.sort()` in a function, of `const NAMES = ['b', 'a']`                              | no: sorts the module's list       | `[...NAMES].sort()`, `NAMES.toSorted()`                              |
| `const cache = new Map()`, `cache.set(id, row)` in a function                            | no: a function of its writes it   | the `Map` made in the function, or React's `cache(…)`                |
| `viewerName.cache = new Map()` at the top level                                          | no: a member that code may change | the `Map` made in the function that reads it                         |
| `export let count = 0`, whatever reads it                                                | no: a `let`                       | a `const`; what changes, in the database or in a state               |
| `const store = new Store()`                                                              | no: an instance                   | the instance made in the function that reads it                      |
| `const LINKS = Object.keys(ROUTES).map((id) => ({ id }))`                                | no: what a call answers           | the list written out, or made in the function that reads it          |
| `const WORD = /[a-z]+/g`, `WORD.test(text)`                                              | no: the pattern keeps its place   | a pattern of no `g` to test; `text.replace(WORD, '')` starts it anew |
| `const SIZE = Number(process.env.PAGE_SIZE ?? '20')`                                     | yes                               |                                                                      |
| `Inter({ subsets: ['latin'] })`, `memo(Row)`, `createContext(DEFAULTS)`                  | yes                               |                                                                      |
| `useState(DEFAULTS)`, `useContext(Options)`, read                                        | yes                               |                                                                      |
| `structuredClone(TABLE)`, then written                                                   | yes                               |                                                                      |
| `Button.displayName = 'Button'`, `Card.Title = Title`                                    | yes                               |                                                                      |
| `export const metadata = { title: 'Boards' }` of a layout                                | yes                               |                                                                      |
| `new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' })`                 | yes                               |                                                                      |
| `new Intl.DateTimeFormat('ja-JP')`                                                       | no: the time zone where it runs   | `{ timeZone: 'Asia/Tokyo' }` written beside the locale               |
| `day.toLocaleDateString('ja-JP')`                                                        | no: the locale where it runs      | `format` of such an `Intl.DateTimeFormat`                            |
| `new Date().getFullYear()`                                                               | no: the clock                     | the year written, or read in the browser                             |
| `await fetch(url)` as a part renders                                                     | no: nothing tracks it             | a table the authority follows, or an effect                          |

**What one module writes of what another holds** (`closed-writes.ts`). A route is not shared where
what its tree, page, layouts, access fallbacks or guards reach holds a value another module the
application runs writes: another route's code, a route handler, a Server Function or a module of
operations, an error page, a Pages Router page, the instrumentation, the database's module, and
what each imports or loads. A write is a write in place, as above, of a name the writer imports of
a module of the application's, through what modules export again (`closed-writes-holders.ts`), of a
name its top level gives one or a part of one, `const items = data.items`, of a namespace's member,
`ns.X`, or of a global: `console.log = …`, `globalThis.KEY`, `process.env.MODE`; one of the global
object by a key the code does not write, or of a prototype of the language's,
`Array.prototype.x = …`, writes every global (`closed-writes-globals.ts`). So is each use the rule
above keeps another module's constant written whole by, or a JSON document's object, a hand-out
among them. A commit to the application's database writes none, nor does a write of a local, nor
the browser's code; a Server Function's does. Each time a function is called it writes between
calls: "reads `limits` of `limits.ts`, which `actions/save.ts` writes between calls: what one
request leaves there, another's reads"; of a hand-out, "reads `PLANS` of `config/plans.ts`, which
`app/api/x/route.ts` hands on (`return PLANS`), so that other code may write it between calls:
declare it `as const`, or make it in the function that reads it", and of a document "…: read it in
place, or load it by `import()`". At a module's top level it writes as the module loads, a reason
only where the route's own imports do not reach the writer, as Next.js's server loads a route's
modules with its first request: "reads `services` of `state/services.ts`, which `boot.ts`, a module
this route does not import, writes as it loads: write the value where `services` is declared, or
import that module where it is read" (of a module of operations, "…, a module of server operations
this route does not run, …"; of a JSON document, "write the value in the document itself"). It is
said last, after every other reason.

A module is loaded as the code runs by `import('./x')` and by a call of CommonJS's `require` where it
stands, `require('./x')`, past what wraps it and as a member of the global object. A module the
application runs whose code reads `require` otherwise — another name of it, `const load = require`,
`require.call(…)`, `require.context(…)`, `require.cache`, or handed on — may load any module, one
that writes what a third holds among them. So no document of the application is shared, nor a child:
"runs beside `app/api/x/route.ts`, which reads `require` otherwise than to call it (`const load =
require`), so it may load any module and write what any of them holds between calls: load the module by
`require('./x')` or an `import`". A test of what `require` is, `typeof require`, or of whether the
module is the program's first, `require.main === module`, the path `require.resolve('x')` answers, its type, the code of the browser alone, and a
`require` the code declares itself are none of it.

Nor does the compile read a module the code loads and does not name: by a name it computes,
``import(`@/handlers/${kind}`)``, `require(name)`, or by a pattern, `import.meta.glob('./handlers/*.ts')`.
What it loads may write, as it is called of a person's request, an object another module holds and a
shared document shows. So beside one in the server's code, whichever route runs it, no document of the
application is shared, nor a child: "runs beside
`app/api/events/route.ts`, which loads a module it does not name (``const { default: handle } = await
import(`@/handlers/${kind}`)``), so it may load any module and write what any of them holds between calls:
import each, or load each by a literal, `{ a: () => import('./a') }`". A name that ends in a
document's extension, or a pattern of such, loads what holds no code, and is none:
``import(`../messages/${locale}.json`)`` (`.css`, `.csv`, `.md`, `.txt`, `.yaml`, `.yml` and a picture's
too). An `.mdx` holds code, which the compile does not read, and is one, ``import(`@/content/${slug}.mdx`)``:
a blog of such posts shares no document until it loads each by a literal. So is any other ending,
`` `./handlers/${kind}.handler` ``, as the extension of the script it loads is left out. No application of
this repository writes one of either kind.

**A shared child** — a component the authority renders once for every viewer and every root that
renders it — is judged by the same rules of what nothing tracks and what a module keeps, and by
what another module writes between calls, not as it loads: the authority alone renders a child, and
loads every module as it starts. Besides, a module's state it reaches keeps it from being one,
judged by the declaration alone as before (`module-state.ts`), an object or a list `as const` among
it: "reaches `NAV` of `nav.ts`, a module's state that what runs for another viewer may change". Not
so a constant of what a maker answers (above), nor one the module exports by default, where what the
maker is handed is no state either (`isMade`, `closed-makers.ts`): a function written there or a
primitive; a name of the module's top level, which its own declaration judges, or a member of one;
another maker's answer, `memo(forwardRef(…))`; and, of any maker but React's, which give it on to
whoever reads their answer, an object or a list written there of such, a configuration of `cva`, a
font's options. So `const Button = React.forwardRef(…)`, `export const load = cache(async (id) =>
…)`, `createContext(null)` and `const buttonVariants = cva('…', { … })` are none, and
`createContext({ dark: false })`, whose object whoever reads it under no provider is given, and
`cache(createCounter())` are. `lazy` and `next/dynamic` keep what their function answered first for
whoever renders them next: no state of one that calls nothing but `import()` and its `then`, and
reads no name around it,
`lazy(() => import('./chart'))`, and state of any other.
**A shell's judgement** asks that too, and besides what a module holds a value by though it is no
state as it stands (`closed-held.ts`): the first name of a module's top level — a function, declared
or a constant of one written in place, a class, an enum, an import, what a maker answered but by
the `displayName` React's tools name a component by, `Button.displayName = 'Button'` — whose value
the module's own code writes a member of anywhere in it, `fn.cache = …`, `delete fn.cache`,
`Object.assign(fn, …)`, `fn.list.push(…)`, or a variable whose annotation or assertion is called and
gives it members besides, `viewer: { (): string; last?: string }`. It follows no call: what a
function a name is handed to writes of it is not read. The application's database holds none. [A
shell](#a-shell) says the rest of its judgement.

**Known limits of the rules** (the package's notes, "Known limits"):

- A component that writes into a value it is handed — `plan.seen = true` of
  `<Row plan={PLANS[0]} />`, what `useContext` answers of `createContext(OPTIONS)`, a reducer's
  state — and a function that writes into an object declared `as const` it is handed,
  `rename(PLAN, label)`: both are accepted outright.
- Messages loaded as the code runs, `import('./en.json').then((module) => module.default)`, and a
  module of a name the code computes, are kept by a write in place where they are loaded alone, not
  by whatever they are handed on to.
- A primitive a function or a class holds by a member, given another value by whoever it is handed
  to, `mark(load, id)` of a `mark` that writes `load.last`, `mark(this, id)` of a static method; a
  member a function of the application's gives one it is handed each time a function is called,
  `withCache(viewerName)` in a function's body; and a hand-out through a library's call,
  `each([viewerName], (fn) => …)`, `flow([withCache])(viewerName)`, through the comma,
  `(0, withCache)(viewerName)`, or by a getter of what is handed.
- A method of a reader's name, `includes`, called of what the code does not show — a parameter, a
  `let` given its value later, what `Object.create`, a `Map`'s `get`, `Object.values` or a list's
  own method answers of the module's, a list another module or `Object.defineProperty` gives a
  method of its own, what `fetch` answers given another value on `globalThis` — is read as the
  language's, and keeps nothing it is handed.
- An object given a list's changing method by a list, `{ length: 0, push: NAMES.push }`; a list given
  a method of its own after it is written, by a name of the language's,
  `LINKS.search = function (text) { this.last = text; }`; a changing method borrowed through `bind`
  or `Function.prototype.call.call`; a function of a package's that says `this`, put into a constant
  and called of it; a pattern compiled anew, `WORD.compile(text)`; a module loaded by what
  `createRequire` answers, or by `const { require: load } = module`; and a loop's own variable that holds the
  state itself, `for (const cache of [new Map()])`.
- Where the modules the application runs are not known, a write of a place of a list another module
  moves names that place alone: only a compile of `share: false` gives no roots, and it shares
  nothing.
- A date's format handed a date that is `undefined` as it runs — an optional prop, `row.seenAt` of a
  row of none — or a method taken off a name that holds the format and called of nothing later,
  writes the present unseen: a shared document then shows the instant it was made, the clock as of
  one render, and no visitor's data.
- Where the rule does not follow a form it takes it for kept, and so refuses more than the analyses
  did (`OVER_REFUSALS`, `test/closed-kept.test.ts`): a method of a reader's name, or a list's or a
  promise's method handed a function, of `this`, of a static member or of what a call of the
  application's answers, `this.value.replace(SPACES, ' ')`, `fetchUser().catch(() => GUEST)`; what
  the module hands the application's call as it loads, `register(PLANS.map(toOption))`; a constant
  handed to `Promise.resolve`; a name a pattern of a variable takes, read as owning any method,
  `const { filters } = DEFAULTS; filters.includes(ITEM)`; and a name two modules a module exports
  everything of again both show, read as the first's, where the language shows none.
- What a module writes as it loads, of another module's value, in a form the rule does not read:
  through a typed array's view of its buffer, `const view = new Uint8Array(bytes.buffer); view[0] = 1;`;
  by a method of the application's that writes `this`, `counter.bump()`; and through what a function
  answers, `getContainer().orm = orm`. The rule counts a write in
  place alone, and follows no call. A module's top-level code is given no request, so no visitor's data
  passes this way; what a shared document shows may depend on which modules loaded first.
- A member of a function or a class, and what a builder of Drizzle's made, written through a module the
  code loads as it runs, `(await import('./names')).viewerName.last = user`, by a call of `require`
  alike: of such a module the rule follows the objects and lists the code writes whole.
- What an `.mdx` the code names writes, `import Post from './post.mdx'`, or what it imports that no other
  module does: the compile reads no `.mdx`. A route that draws it is judged by the module it cannot read;
  another is told nothing.
- A script the application gives a document's name, loaded by a name the code computes: by a package's
  `exports`, `"./*.json": "./dist/*.mjs"`, by a link, or by a loader that makes code of a document. The
  name alone tells a document.
- Code made of text that writes, `eval("box.viewer = 'private'")`: no application writes it (the same
  decisions).
- A function in an `on`-prop of the application's own component, which the component calls as it
  renders, `<Control onValue={() => import(name)} />`: such a prop is the browser's.

**What else closed rules answer.** What makes a `shared` module answer otherwise, and whether an
import of one is written, a closed rule answers too ([What a `shared` module may
do](#what-a-shared-module-may-do)), and what a state the authority starts may be of, and a dynamic
site's element be given, another ([What a state may start from, and a site be
given](#what-a-state-may-start-from-and-a-site-be-given)), and what both parts of a route middleware
bind, a third ([What both parts of a route middleware may
bind](#what-both-parts-of-a-route-middleware-may-bind)). What a component's client boundary reads that
nothing tracks, the rule of sharing's own inputs answers (`closed-untracked.ts`). The analyses that
answered any of it before are deleted.

A `'use server'` module a module may call as it renders, as a route's judgement reads it:

- **A call, and a handing on.** An action handed to a form runs when a person's action calls it, for
  that person's session, and brings nothing of its module to a render: the judgement reads past no
  import of a `'use server'` module that only hands its operations on. A module that may call one
  as it runs is read past it (`closed-operations.ts`): a helper of a component's server part, a layout
  or a page, a guard, and a component that hands the operation to a call, `await invoke(track, id)`,
  which the refusal of a component's own call does not see. An operation is handed on where a read
  of it stands in a JSX attribute's expression — as it is, `action={track}`; bound, once or more,
  `track.bind(null, id)`; in parentheses, `as`, `satisfies` or `!`; either answer of a condition, an
  operand of `&&`, `||` or `??`; in an object or an array written there, `actions={{ save: track }}`
  — or where React's own `useActionState` is handed it as its action, as it is or bound,
  `useActionState(save, 0)`: the hook keeps it for the action it answers, and calls it when a form's
  action runs, never as the component renders (a function of that name of another module's is a
  call as any is) — or in the code of the browser alone, a handler of an element of the platform's,
  an effect's callback; or in an export of a module of no directive,
  `export { track } from './track'`, `export { track }`, `export default track` (past parentheses
  and casts, in angle brackets too, `export default track as Action`),
  `export default actions.track` of a module imported whole, `export * from './track'`: an
  importer's read of that export
  is then read as a read of the operation itself, through such modules in turn, eight at most. A
  read is an export's handing on only where an importer's read is followed to it: a default of any
  other value — bound, `export default track.bind(null)`, an answer of a condition, a list, a member
  of a name another module exports a module whole under — is a call where the export is written,
  and so is `export = track`, which no read of a default is followed through. An
  export of such a module's own stands before what a module it exports whole has of the name, as
  the language has it: of a module that writes `export * from './track'` and a function `track` of
  its own, an importer's `track` is that function, and reads no operation. Of a module imported
  whole, `actions.track` is the operation, and `actions` held any other way a call of the module
  whole — of a name another module exports a module whole under too,
  `export * as actions from './track'`, a member of which is that module's export of the name,
  whether it is an operations module or one that exports operations again. Every other read is a
  call, and in doubt it is one: a callee, an
  argument, `action={logged(track)}`, a constant or an object that holds it first,
  `const bound = track.bind(null, id)`, a function written in the attribute (but one that opens
  with `'use server'`, below), a child of an element,
  a spread, `import('…')` and `require('…')` of the module, and, in a `'use server'` module
  itself, an export of another module's operation, which its own callers run: by the name it has
  there, `export { track } from './track'`, and all of a module exported whole. An import nothing
  reads, or read in types alone, is none, and so is a type exported again,
  `export { type Tracked } from './track'`, or of what the module imports, `export { type track }`,
  and the name an export gives what it exports, `track` of `export { plain as track }`. A module
  exported whole gives no `default`, as the language has it.
  What the modules a module exports whole export is read once of each, so that many operations
  read through one module that exports many modules whole ask each of them once. What a module that
  may export by CommonJS exports — one whose code reads the global `module` or `exports`,
  `module.exports = track` — is not read: whatever an importer calls of it may be any operation of
  each module it imports or loads, and the reason says a server operation of that module.
- **A function that opens with `'use server'`.** A function of a module's own whose body opens
  with the `'use server'` directive is a Server Function of its own: a person's action runs it, and
  no render. Its body is not read for calls where the function itself is only handed on
  (`operation-handing.ts`): written in a JSX attribute's expression,
  `action={async (form) => { 'use server'; await track(form) }}`, as an operation is handed on; or
  held by one name — a function declaration's, or a `const`'s — that nothing exports and every read
  of which is handed on so, `async function submit(form) { 'use server'; … }` then
  `<form action={submit}>`. Where a read of the name is anything else — a call as the module
  renders, an object or a constant that holds it, an argument, an export — or the name is a `let`'s
  or a `var`'s, or the directive is not what the body opens with, its body is read as any code is:
  in doubt, a call. A `require('…')` of an operations module is read of the same code as a read of
  an import is: none in a function that is only handed on, nor in one a browser part holds.
- **What of a component's own code is read for calls.** A reactive component's own calls are read
  as the rest of it is (`componentFacts`): of its parameters, its server part and its states'
  statements whole, and of its browser part — the constants after its states, and what it returns —
  outside the functions it holds. `<LikeButton onPress={() => { void track(id) }} />`, and
  `const like = () => { void track(id) }` handed on, call nothing as the component renders: the
  function runs in the browser, where a call of an operation is a request of its own, as of a
  `'use client'` module (below). What the browser part plainly runs as it renders stays a call —
  `<p>{String(track(id))}</p>`, `const bound = track.bind(null, id)`, a function an array's method
  or `useMemo` runs as it is given, by a list of the names of such calls (`closed-rendered.ts`): a
  callback of an empty list counts, as nothing is computed — and so does `await invoke(track, id)` of
  the server part. A
  component without client hooks is its server part whole. The reading of what another module writes between
  calls still reads the component's file whole: a function of its browser part that calls an
  operation which writes another module's `Map` keeps the route the request's ("reads `limits` of
  `limits.ts`, which `actions/save.ts` writes between calls"), on the safe side.
- **A `'use client'` module and a module of custom hooks call none.** As the server renders a
  Client Component, React refuses a Server Function called during the initial render, and in the
  browser a call is a request of its own, which the authority runs as an operation:
  `useActionState(save, 0)`, and `<Button onPress={() => save(form)} />` of a component of its
  own, bring nothing of `save`'s module to the document. A module of no directive whose helper the
  browser's code calls is read as any module is: the syntax does not tell whose code runs it.
- **What is read past a call.** What the operation's module holds, and every module it reaches as
  the authority runs it, through the operations those may call in turn — what it keeps between
  calls, an input nothing tracks, the session's identity, a library, the request — is said of whose
  code calls it, last of what is said: "`components/public-board` may call the server operation
  `track` of `actions/track.ts` as it renders, which keeps what a function of its writes between
  calls, `seen`: hand the operation to a form, and move what a render reads into a module of its
  own"; of the module held whole, "a server operation of `actions/track.ts`"; of a guard, "the
  guard of `app/boards/[projectId]/middleware.ts` may call the server operation `track` of
  `actions/track.ts` as the authority runs it, which …: move what the guard reads into a module of
  its own" — and what the registration says of the guard's identity (`identity`) stays of its own
  imports. A guard's own calls are read of the guard's statements alone: what the middleware's
  other statements call, the host runs for each request, and brings nothing to what the authority
  runs. An operation's import cannot be read there — a statement before `next` that reads one, or
  an import of a module of no directive that reaches one, is the guard's by that read, and one
  after `next` is refused — but an operations module the envelope loads by `require` can be, and
  that is the host's call. The reading of what another module writes between calls still reads the
  middleware's file whole.
  The rest is said as it already is: a name another module writes between calls that the
  operation's module holds or reads ("reads `hits` of `state/hits.ts`, which `app/api/hit/route.ts`
  writes between calls"); the database, which a layout or a page may not use
  ("`app/boards/layout.tsx` uses the database (`orm.select`) …"); and, beside Drizzle's
  builders, what the operation's module runs as it loads (below): a statement it prepares or rows
  it reads, which a function the render calls, or a value it exports, hands the render.
  Where a module the party's imports reach makes the call, that is read of the party's own reach,
  and said as it is of any module ("`components/public-board` is evaluated after code that runs as
  its module loads, beside Drizzle's builders — `actions/find.ts` runs `orm.select()` …"). Where the
  party's own code makes it — a guard's statement, `await find(params.projectId)`; a component that
  hands the operation to a call, `await invoke(find, id)` — the operations module is none its
  imports reach, and it is read where the call is (`operation-past.ts`): of each module past the
  call, once, and of the database's module and what it reaches — beside a builder alone, one the
  party reaches, one a module past this call or past an earlier call of the party's imports, or one
  the database's module reaches. Which of a party's calls comes first changes nothing: where a
  builder is first reached past a later call, what was read before it — the party's own reach, and
  what is past its earlier calls — is asked beside it then, and said of the call whose module runs
  it. The call is said to bring it: "the guard of
  `app/boards/[projectId]/middleware.ts` may
  call the server operation `find` of `actions/find.ts` as the authority runs it, and so is
  evaluated after code that runs as that module loads, beside Drizzle's builders — `actions/find.ts`
  runs `orm.select()` — which may make a query builder or read rows that every request would share:
  run it inside the function that reads, or make the value of literals alone". So is it read where
  the builder itself is reached past the call alone, of a helper's call too: an application that
  names no database, whose helper calls an operation of a module that holds
  `new QueryBuilder().select().from(projects).$dynamic()` made as it loaded. A shared child is
  judged alike, after what it reaches of a module's state by the call, and a shell by the same
  facts: past a call, as of its own reach (below), a builder is no library to a shell's judgement,
  and what the modules there run as they load is read beside one. A hub whose contents call, through
  a helper, an operation of a module that reads through Drizzle in its operation alone is a shell;
  one whose contents hand `find` of a module that prepares its statement as it loads to a helper,
  `await invoke(find, projectId)`, is none, and the call is said to bring what that module runs:
  "`components/board-contents` may call the server operation `find` of `actions/find.ts` as it
  renders, and so is evaluated after code that runs as that module loads, beside Drizzle's builders
  — …". An operations module the route calls nothing of — given to a form, or registered by
  its name, `*.operations.ts` — is not read, whatever it runs as it loads: no render runs or reads
  it. But what it writes as it loads into what another module holds, which the route reads, is: the
  route does not import it, and is the request's for that (above).
- **Known limits.** A component of the application's own that is handed an operation as a prop and
  calls it as it renders — `<Panel action={track} />` of a `Panel` that awaits `action()` — is read
  as a handing on, and so is a function that opens with `'use server'` handed to one. A module's
  facts count whole, whichever of its exports is called. An operation exported again through more
  than eight modules (`BARRELS`) is read as none. And a member of a module whole that is itself a
  module whole — `api.actions.stamp` of `import * as api from './public'`, where `public.ts` writes
  `export * as actions from './clock'` — is read as a call of that module, however it is held.
- **A known limit: a `'use client'` module that a helper calls** (the package's notes, "Scope of the
  checks"). The authority loads the application's
  modules as they are, a directive meaning nothing to it, so a helper of no directive that a server
  part or a guard reaches may call a function of a `'use client'` module, and what that module
  reads, keeps or made as it loaded is the render's. The judgement reads no such module from a
  helper. Measured of the board of `fixtures/next-project-todo`, each is judged shared, where the
  same module of no directive keeps the route the request's: `publication.ts` calling `stampNow()`
  of a `'use client'` `stamping.ts` that returns `Date.now()`; calling `mark(id)` of one that writes
  a `Map` it keeps; and, beside Drizzle's builders, refining `base` of a `'use client'`
  `queries.ts` that holds `new QueryBuilder().select().from(projects).$dynamic()` made as it
  loaded. Such a call is no form a React application writes: React refuses server code's call of a
  function of a `'use client'` module, which can only be rendered as a component or handed to one
  as a prop. A module of custom hooks, whose ordinary functions React lets a helper call, is no
  such limit: the authority cannot load one ([Custom hooks](#custom-hooks)), and the compile
  refuses an import that would load one — a component's server part's, so that the two cases of such
  a module measured here, `stampNow()` and `base` of a module that imports
  `@arkorlab/reactive-state`, are refused, not judged shared; a guard's, and a `'use server'` module's,
  alike.

Drizzle's builders and the application's database, as a route's judgement reads them:

- **The builders.** Three modules of Drizzle's, each by that one specifier, are no package to what
  the authority evaluates — a component's server part, a guard, and the modules of the application's
  they reach — provided those modules run nothing as they load that can read the database or make a
  query builder (below): `drizzle-orm`, `drizzle-orm/sqlite-core` and `drizzle-orm/pg-core`, which
  build queries and declare a schema. What they build reads nothing until the database runs it, and
  the authority tracks what the database answers it. To what Next.js renders — a page, a layout, a
  component's browser part — they are packages, as any is: a layout that imports a value of a
  schema's module, `todos` of `@/schema`, "reads `sql` of `drizzle-orm` (in `schema.ts`), one of
  Drizzle's builders, as Next.js renders it, which holds no database". A shell's
  judgement reads them as the authority's other evaluations do: a hub whose contents read through
  Drizzle is a shell, and a component that reads a schema's table a shared child, as what a builder
  made is no state its module holds (below). Every other
  module of `drizzle-orm` is a package wherever it is imported: a driver (`drizzle-orm/d1`,
  `/node-postgres`, `/pglite`), a path inside one of the three — `drizzle-orm/relations` among them,
  though the root exports the same `relations`, which is no package of `drizzle-orm`. As
  `drizzle-orm` 0.45.4 ships the three, with what they import, none reads the clock or `fetch` as it
  runs, and chance is read by `withReplicas` alone, of replicas a driver makes; they are read again
  whenever the dependency is upgraded (`builders.ts`).
- **What a module runs as it loads.** A route is evaluated after code that runs as its module loads,
  beside Drizzle's builders, where a module the authority's evaluation reaches — an operation's
  too, where its importer may call it (above) — or the database's module, or one it reaches, which
  the authority loads to evaluate any route — runs, as it loads, code that can read the database or
  make a query builder. A query builder changes itself as it is refined — `where` sets its condition
  and answers the same builder — so one a module holds between requests would carry one request's
  refinements into another's, and rows a module reads as it loads are read once, outside any render,
  and tracked by none: so beside a builder, such a route is the request's. It is read where a builder
  is reached, by the route — past a call of an operation too (above) — or by the database's module or
  a module that one reaches — so of every route of an application of `reactiveDb`, whose database's
  module imports its schema. Nothing checks it at run time.

  A closed rule tells it (`closed-at-load.ts`), by one walk of the code that runs as the module loads:
  its code outside its functions, its classes' fields, static blocks, decorators and computed names
  among it. Each call, `new`, tagged template, decorator, `await` and assignment there is read by what
  the name it is reached from is declared as, and by nothing else.

  **What passes**, as none can do either of itself:

  - the language's and the platform's: `new Map(ROLES.map((role, at) => [role, at]))`,
    `Object.freeze([…])`, `process.env.HOSTS?.split(',')`, `setInterval(() => { … }, 1000)`;
  - a package's, and what its calls answer: `z.object({ id: z.string().min(1) })`, `cva(…)`,
    `cache(async (id) => orm.select()…)`, `React.memo(Row)`, `new Pool({ … })`; and the framework's,
    `followDrizzle(schema)`, `follow.client(pool)`, `await reactiveDb(schema)`;
  - **an apart module's**: one of the application's that reaches neither the database's module nor a
    builder, by the values it imports, at any depth, a named `import()` or `require` among them. What
    it runs itself is not read: a logger's module, a module of roles, of small helpers. `@/schema`,
    which imports a builder, is not apart, nor is a module that imports `@/db`;
  - a builder's, and what one made, another module's too: `sqliteTable('todos', { … })`,
    `createTable('todos', { … })` of a maker another module holds, `pgEnum(…)`, `relations(…)`,
    `index('i').on(table.id)`, ``sql`count(*)`.mapWith(Number)``, `new Set(todos.status.enumValues)`.
    A function handed to a builder is not read here (`$defaultFn(() => makeId())`), but where it is
    handed to a list's method, `getTableConfig(todos).columns.map(…)`;
  - a function of the module's own, `role('admin')` of `const role = (name) => name.toUpperCase()`, or
    one written in place that such a call is handed, `ROLES.map((role) => [role, label(role)])`, by what
    its body runs, read as the module's own code is, and by what it answers.

  **What counts** is the rest, whatever it does:

  - a call of the code of a module of the application's that is not apart, `orm.select()`,
    `withRole('admin')` of an `@/auth` that imports `@/db`, and of a class, a `let` or an object of
    functions of the module's own: `new Repo()`, `queries.list()`;
  - such a value handed to a call that passes, or a function handed by its name: `new Set(STATUSES)` of
    `@/schema`, `register(orm)`, `ROLES.map(toEntry)`. And a function written in place that answers one,
    `register(() => orm)`. A package's call may be handed any, as it may keep it for later; but a call
    of what it answered counts then, `getRows()` of `const getRows = cache(() => orm.select()…)`. And
    what `cache` of React's or of Next.js's answered is handed none, as it hands it on: `rowsOf(orm)`;
  - such a value written where other code may read it, `services.orm = orm`, into an object or a list of
    the module's own too, `queries.list = () => …`. Not a name of its own given one, `held = orm`, nor a
    member of a function or a class of its own, `Card.Title = Title`;
  - a builder's class made anew, `new QueryBuilder()`, and a name of the database handed to a builder's
    call, `aliasedTable(orm, 'x')`, `` sql`${orm}` ``;
  - an `await` of anything but a call of the framework's, a `for await`, and a decorator of any but a
    package's.

  | Instead of                                                              | Write                                                                                      |
  | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
  | `export const open = orm.select().from(todos).$dynamic();`              | `export const open = () => orm.select().from(todos).$dynamic();`                           |
  | `export const repo = new Repo(orm);`                                    | the functions of `Repo` as the module's own, or `new Repo(orm)` in the function that reads |
  | `const STATUSES = new Set(TODO_STATUSES)` of a list `@/schema` declares | the list in a module of its own, which the schema imports                                  |
  | `id: id()` of a helper in `@/columns`, within a table                   | a constant of columns in that module, spread into each table: `{ ...keys, title: text() }` |
  | `const queries = {}; queries.list = () => …;`                           | `const queries = { list: () => … };`                                                       |

  The reason names the module and what it runs, hands on or writes, with the module it is of where that
  is not apart, and says what to do: "`components/public-board` is evaluated after code that runs as its
  module loads, beside Drizzle's builders — `publication.ts` runs `orm.select(…)` — which may make a
  query builder or read rows that every request would share: run it inside the function that reads, or
  make the value of literals alone"; "… hands `STATUSES`, of `@/schema`, a module that reaches a builder,
  to `new Set(…)` — …"; "… writes `orm` into `services.orm` — …". What a module keeps between calls is
  said before it, as a library is, by the rule of what a module keeps (above): most of what counts here
  is given to a constant, which that rule keeps first.

  Known limits. Not seen: what a builder or a package runs of a function it is handed as the module
  loads, `sqliteView('v').as((qb) => …)`, a table's indexes, `describe('…', () => { … })`; a getter, an
  iterator or a coercion the language runs (`const { rows } = source`); a loop that writes a member
  (`for (TABLE.x of [orm])`); a name of the database that reaches a builder's call within what a
  function answers; a column's own default reached through a list or a pattern
  (`columns.map((column) => column.defaultFn())`); and what a package other than React and Next.js does
  of what it is handed: a function of a module that reaches a builder alone, `memoize(makeBase)()`, or
  the database handed by a method, `store.use(orm); store.list()`. And the request's where it
  could be shared: a value of a module that is not apart, harmless or not, as in the table above; a
  constant a block of the top level declares; a function of the module's own handed by its name,
  `ROLES.map(toEntry)`; a function of a builder's, a driver's or React's within an object, `Object.keys({ asc, desc })`; a decorator
  of the module's own; and a value read more than 32 names or functions deep.

  What a module that neither the route nor the database's module reaches runs as it loads is not
  read here. What it writes as it loads into what the route reads is, whatever the value, by the
  reading of what a module the route does not import writes so ("What one module writes of what
  another holds", above): a builder or rows
  that a `*.operations.ts` nothing imports, or a module only another route imports, puts in another
  module's object — `queries.published = orm.select().from(projects).$dynamic()`, the same of
  `new QueryBuilder()`, `queries.rows = await orm.select().from(projects)` — which a helper of the
  route's refines or answers, make the route the request's: "reads `queries` of
  `state/queries.ts`, which `actions/boot.operations.ts`, a module of server operations this route
  does not run, writes as it loads: write the value where `queries` is declared". What the
  database's module writes so is read here first, as code it runs as it loads. A builder such a
  module makes and holds for its own functions, which nothing a route reads is handed, leaves the
  route shared, and one a module the route imports puts in the holder is read here, of the route's
  reach. What such a module writes between calls is read as any module's, a module of operations
  registered by its name among them (above, `registered-roots.ts`), and what a `'use server'` module
  a helper calls as it renders holds is the render's ("What is read past a call", above,
  `closed-operations.ts`). So of the gaps the first reading of what a module keeps had when the builders
  were first read, none is open: a kept value handed to a helper that writes its parameter, a write
  through a cast, a `Map` a server operation writes and a root reads, a method of an exported object
  that writes through `this`, called from another module, and a `'use server'` module a helper calls
  while rendering are each read.

  And a method a module calls of a member of another module's object, `services.counter?.bump()`,
  whatever a third module installed there as it loaded (`services.counter = new Counter()`), is a
  use no list says only reads: it hands `services` on, and a route that reads
  `services.counter.count` is the request's, whatever the method does.

- **The database.** It is the export `--database` names and, where that export is declared as
  `reactiveDb`'s answer taken apart — `export const { db, orm } = await reactiveDb(schema)`, or
  `export const { db: database, orm: client } = …` of `--database @/db#database` — the names the
  same exported `const` declaration binds of `db` and `orm`. `reactiveDb` is imported from
  `@arkorlab/reactive-state/db` by a named import, under its name or another, and called by that
  name; its answer is awaited or not, the call and the `await` each in parentheses, `as`,
  `satisfies` or `!` or not. Nothing else is. Where that declaration binds anything beside `db` and
  `orm`, each to a name — a rest element (`{ db, orm, ...rest }`), a default, a pattern within it,
  a key computed or written as text, another property — or is a `let`, or is exported by another
  statement, or where another statement takes the answer apart later, a declaration binds `orm` but
  not the `--database` export, `reactiveDb` is called of the module imported whole
  (`ns.reactiveDb(…)`) or of a module of the application's that exports it again, or a helper calls
  it, the `--database` export alone is the database. No other export of the module is:
  `export const hits = new Map()` beside `orm` keeps what a function writes into it, as a `Map` of
  any module does. Of a module that exports the database again (`--database @/store#db`,
  `store/index.ts` holding `export { db, orm } from './client'`), the `--database` export alone is,
  and a write through `orm` of it keeps what it writes. Of `followedDb(follow)`, it is `db` alone:
  the `orm` beside it is made of a driver its module imports, and a route that reaches the module
  is private by that import.
- **Writing through it.** A call of a method of the application's Drizzle of the database —
  `orm.delete(todos)`, `orm['delete'](todos)` — by a name its module declares it by, a module
  imports it by, under any name, or a `const` of its top level holds it by, and by no name a scope
  around the call declares again, is a commit the authority tracks, and keeps nothing between calls.
  A function handed `orm` as a request runs keeps nothing by it either, whatever it calls of it —
  `database.delete(table)` of `drop(orm, todos, id)`, `tx.delete(todos)` of
  `orm.transaction(async (tx) => …)`: what a function is handed is no value a module holds. Of a
  name that is none, the rule of what a module keeps reads `delete` as it reads a `Map`'s, a method
  that changes what it is called on (`CHANGING`, `closed-kept-lists.ts`), and keeps what the module
  holds by that name: `orm.delete(todos)` of `orm` of another module that exports it again,
  `store.orm.delete(…)` of the module imported whole, a `Map` the module names `orm` that a function
  changes by `orm.delete(id)`; the others, `store.orm.update(todos).set(…)`, keep nothing. And `orm`
  of `export let { db, orm } = await reactiveDb(schema)` is a `let`, kept whatever is called of it.
  A write into it, `Object.assign(orm, …)`, keeps what it writes: the route is the request's. A
  method of a member of a member, `db.todos.tags.set(…)`, is read as the database's, which only a
  write of a member or a method of a builder's that changes it keeps (below): it keeps nothing, a
  known limit. A read through it in what the authority evaluates makes nothing private, as the
  authority tracks it; what Next.js renders may use none of its names (above).
- **What a call hands a builder.** The rule of what a module keeps (above) reads what a call does
  with what it is handed by the name of what it calls, and takes a call of anything it does not
  list for one that may write it (`closed-part-calls.ts`). Of Drizzle, it reads three things
  otherwise.
  - **A builder's call writes nothing it is handed.** A call or a tag reached from a name the module
    imports of one of the three builders, from a name it holds the application's Drizzle of the
    database by, from the client a transaction hands its function — the first parameter of a
    function written as what such a name's `transaction` is handed, `tx` of
    `orm.transaction(async (tx) => …)`, and of a transaction within one, `inner` of
    `tx.transaction(async (inner) => …)` (`closed-transactions.ts`) — or from a constant of such a
    call, `query` of `const query = orm.select().from(projects)`, builds a query the database runs,
    and only reads what it is handed (`isDrizzleCall`, `drizzle-values.ts`):
    `inArray(projects.id, FEATURED)` of a list the module holds, `orm.select(FIELDS)` and
    `tx.select(FIELDS)` of the columns it holds, `orm.insert(todos).values(START)`,
    `tx.update(todos).set(PATCH)`, `` sql`…${FEATURED}` `` keep the route shared. A shared child and a
    shell that reach `FIELDS` still reach a module's state, an object it holds (`module-state.ts`,
    below). Not so, as the rule follows no call and knows the application's Drizzle by those names
    alone: a function of the application's that hands what it is handed to such calls alone,
    `among(FEATURED)` of `function among(ids) { return inArray(projects.id, ids); }`; a formal a call
    hands the client, `database.select(FIELDS)` of `drop(orm, todos, id)`, or a function handed to
    `transaction` by its name, `orm.transaction(run)`; a transaction's function's second parameter,
    and its first where the function gives it another value or a default; and a `new` of a
    builder's class and `sql.fromList(…)`, which keep the list they are handed for `append` to push
    into, however they are reached, `new SQL(CHUNKS)`,
    `Reflect.apply(sql.fromList, undefined, [CHUNKS])`. Each keeps the constant it is handed: "…
    hands `FEATURED` on (`… among(FEATURED)`), so that other code may write it between calls".
  - **What a builder made is no state.** A constant of a module's top level made by a call or a tag
    of a builder's — a table, a column, an enum, a fragment of SQL — where it
    is declared or imported of the module of the application's that declares it, is no state its
    module holds to the judgement of a shared child and of a shell (`module-state.ts`): a component
    that imports `projects` of `@/schema` reaches no state by it, where a `let` of one, or an object
    or an array of such values, is state as before. So is a constant of a chain that reads on of
    what a builder's call answers, or calls another method of it, ``sql`…`.queryChunks.slice()``,
    `pgEnum(…).enumValues.map(…)`, ``sql`…`.toQuery(…)``: what it answers may be a list or an object
    of the language's, the module's own to write. A constant of one call or one tag of the builder's
    is no state, and neither is one of a chain of the builder's own methods on one, each of which
    answers a builder's value (`drizzle-chains.ts`, of `drizzle-orm` 0.45.4): a column's builder's
    modifiers, `integer('created_at').notNull()` (`$type`, `notNull`, `default`, `$defaultFn`,
    `$default`, `$onUpdateFn`, `$onUpdate`, `primaryKey`, `references`, `unique`,
    `generatedAlwaysAs`, `defaultNow`, `defaultRandom`, `generatedAlwaysAsIdentity`,
    `generatedByDefaultAsIdentity`, `array`); a fragment's `mapWith`, `inlineParams`, `append` and
    `as`, ``sql<number>`count(*)`.mapWith(Number)``; a view's builder's `as` and `existing`,
    `sqliteView('open_todos').as((qb) => …)`, `sqliteView('open_todos', { … }).existing()`; and
    PostgreSQL's `with`, `using`, `tablespace` and `withNoData` of a view's builder,
    `pgView('audit_view').with({ securityBarrier: true }).as(…)` — `with` only where another step is
    called on what it answers, as a list's `with` answers a list of its own. `getSQL` and `if` are
    not among them: no module holds what they answer. Neither is a constant of a name that holds
    what a builder made, `const listed = todos`, or of a chain of those methods on one,
    `COUNTED.mapWith(Number)`, nor a name a constant's pattern takes of a member of the whole of a
    module, by its key, `const { projects, todos } = schema` of `import * as schema from '@/schema'`
    — the rest it takes, `...others`, is an object made anew, the module's state. A write through
    a constant that names a table is read as a write of that constant, not of the table:
    `(listed as …).last = id` of an operation keeps a route that reads `listed` the request's, and
    leaves one that reads the table by its own name shared (a known limit, below). An object or a
    list of builders' values stays the module's state to a shared child and a shell —
    `const timestamps = { createdAt: integer('created_at').notNull() }` spread into tables,
    `const STATUSES = ['open', 'done'] as const` of `text({ enum: STATUSES })`,
    `const TABLES = { todos }`, and what a pattern takes of what `getTableColumns` answers,
    `const { secret, ...rest } = getTableColumns(todos)`: the module may write it, and telling that
    it never does needs a reading of every write, which the reading of a module's state does not
    make (a known limit). The way around one is a function that makes it anew at each call,
    `const timestamps = () => ({ createdAt: integer('created_at') })` spread as `...timestamps()`, or
    a list written in place, `text({ enum: ['open', 'done'] })`: each keeps sharing. To a route's
    judgement such an object or list is no state where the
    code writes it of what a builder made alone, each value at a place of its own: an object or a
    list of builders' calls and tags written there, `timestamps` above,
    `[asc(todos.title), desc(todos.id)]`, ``{ total: sql<number>`count(*)` }`` — a call or a tag
    whose name is itself an import of a builder's, past the builder's own methods — or of names of
    what a builder made alone, which the route took for none before, `{ id: todos.id }`, read by
    its members or spread, into a table, a query's `orderBy(...ORDER)` or `select(…)`; and so is a
    pattern of keys alone of what `getTableColumns` answers, each name a column and the rest an
    object of columns (`closed-whole.ts`). The rule of what a module keeps reads each write of it
    where the code makes it instead: a member written, `timestamps.createdAt = …`, and a builder's
    changing method of a member, `timestamps.createdAt.notNull()`, each time a function is called;
    the object or the rest handed to a function of the application's, `mark(timestamps)`,
    `mark(rest)`, as the module loads too; and a builder's value the object holds, or a member read
    off it, handed so, written or answered by an exported function — `mark(timestamps.createdAt)`,
    `mark(timestamps.createdAt.config)`, `listingChunks()` that answers
    `QUERIES.listing.queryChunks` of ``const QUERIES = { listing: sql`…` }`` — keeps the object,
    as such a value holds itself at any place, where the same value by a name of its own would keep
    nothing (a column a pattern of `getTableColumns` takes, `mark(secret)`, keeps nothing: a known
    limit, below). One that holds anything beside — a `Map`, text, a method, a spread,
    `{ ...getTableColumns(todos) }` — stays state by its declaration, as a pattern of what another
    call answers does, or of a default no builder made, or a pattern within a pattern of what
    `getTableColumns` answers, `const { status: { enumValues } } = getTableColumns(todos)`; and so
    does a call reached through a constant, which may read on of what a builder made and call the
    language's method of it: `{ status: todos.status.enumValues.map(…) }`,
    `{ columns: CONFIG.columns.map(…) }` of `const CONFIG = getTableConfig(todos)`,
    `{ all: COUNTED.queryChunks.slice() }` each make a list of the module's own. So, over-refusals
    the rule keeps (known limits): an object or a list of builders' calls beside names of what a
    builder made, `{ id: todos.id, total: count() }`, or beside another object of builders' values
    spread into it, `{ ...timestamps, deletedAt: integer('deleted_at') }`, a call of a table's
    maker in it, and a pattern of what a view's `getViewSelectedFields` answers: write each value in
    place, or name each with a constant of its own. And an object or a list of builders' values the
    schema exports is handed whole to the framework by the database's module, `reactiveDb(schema)`,
    as everything the schema exports is, and so keeps every route that reads the schema the
    request's ("… `ORDER` of `schema.ts`, which `db.ts` hands on"): keep it unexported, or in a
    module of its own that the schema does not export again. `as const` does not help here: the
    builders' values it holds change by their own methods, which no assertion stops. A record of a table's configuration, `export const CONFIG = getTableConfig(projects)`,
    and an alias of a table, `export const parent = alias(projects, 'parent')`, are what a builder
    made too, a module other than the table's exporting them: no state, and a write of a member of
    one keeps it (below). What a builder made by another name is no state either
    (`drizzle-built.ts`): a table a table's maker made, `createTable('projects', { … })` of
    ``const createTable = sqliteTableCreator((name) => `app_${name}`)`` — create-t3-app's shape,
    `pgTableCreator`'s too — and one a schema made, `app.table('audit', { … })` of
    `const app = pgSchema('app')`: a call of a name that is itself what a builder made, or of one
    of its methods that make a schema's objects — `table`, `view`, `materializedView`, `enum`,
    `sequence` (`SCHEMA_MAKERS`, of `drizzle-orm` 0.45.4's schemas) — and not of another method of
    it, which may answer what is none: `COUNTED.toQuery(…)` of a fragment answers a plain object of
    the query's text and its parameters, and `TODOS_NAME.split('_')` of
    `const TODOS_NAME = getTableName(todos)` a list, each the module's state; a table imported of a
    module of the application's that exports it again, `export { projects } from './tables'`,
    `export * from './tables'`; and a member read off the whole of a module, `schema.todos`,
    `schema['todos']` or `(schema).todos` of `import * as schema from '@/schema'`, which is what
    the module exports by that name — not of a whole another module exports by a name,
    `export * as tables from './tables'`. Each by the name its module binds at its top level: a
    name a function declares again over it, `const schema = CACHE`, is none. So
    `relations(tables.todos, ({ one }) => ({ project: one(tables.projects, { … }) }))` is no state
    either, as of tables imported by their names, over a table's maker's tables or tables exported
    again too, whatever function a table was made with — `sqliteTable('todos', { … }, (table) =>
    […])`, as a table of an index or a check is, or one a maker made of
    `sqliteTableCreator((name) => …)`: the rule of what a module keeps (`closed-kept-handed.ts`)
    takes what a builder made to hold no function of the application's, and a call of a builder's —
    `relations(…)`, `sqliteTable(…)`, a method of what it answers, `createTable(…)` of a maker as it
    makes a table, and a builder's own method that changes what it is called on, called on a name
    of what a builder made, `REMAINING_SQL.mapWith((value) => Number(value))`,
    `base.$defaultFn(() => …)` — to call none of what it is handed with another, so that what it is
    handed is no hand-out. Of what Drizzle's builders write of what they are handed
    (`drizzle-values.ts`), a table's declaration names the column builders it is handed, Drizzle's
    own, as its module loads, which no later request reads otherwise; `applyMixins`, which writes
    the class it is handed, is read as a builder's call too. The rule does not read what a builder
    keeps of what it was given: a function a builder was given by name, given a member by what the
    table is then handed to, `instrument(notes)` of `text().$defaultFn(newId)`, and a function a
    table's maker or a custom type was given, called with what a later call hands it,
    `createTable(viewerName, …)` of `sqliteTableCreator(withCache)`, each leave the route shared (a
    known limit). So the route, the shared child and the shell that reach the schema's own
    `relations(…)`, or relations in a module of their own, stay shared. The whole of a module, read
    otherwise, is none — `visit(schema)`,
    of a function a function is handed, hands it each export of the module —, nor is a constant of a
    chain that reads on of what a builder made, `todos.status.enumValues.map(…)`, which stays the
    module's state. A maker a module of the application's other than the schema's exports is no
    code the schema's module runs as it loads either (`closed-at-load.ts`; "What a module runs as it
    loads", above): a split schema, each table in a module of its own made by `createTable(…)` of
    `import { createTable } from './maker'` and `schema.ts` exporting them again, keeps all three
    judgements, and so does `relations(…)` over its tables, in a module of their own too (above).
    Handed to a call — the application's among them, `mark(projects)`, as the module loads too, of a
    table made with a function or with none — what a builder made keeps nothing: the rule cannot
    tell code that reads what it is handed from code that writes it, and reading every such call as
    a write would take sharing from each (a known limit, below).
    What a set operator answers is none of it — `union(left, right)`, `unionAll`, `intersect`,
    `intersectAll`, `except`, `exceptAll`, by a call that borrows one too — as it answers `left`,
    the query it wrote the others into: a constant of one is a query builder its module holds.
  - **A table a function makes.** A constant of what a call of the application's answers is the
    module's state, whatever the function makes, as the rule follows no call: a table a function of
    the application's makes, `export const notes = auditable('notes', { … })` of
    `function auditable(name, columns) { return sqliteTable(name, { ...columns, … }); }`, and an
    object a function makes of a table, `export const todoRepo = repository(todos)`, keep the route,
    the shared child and the shell that reach them the request's ("… `notes` of `schema.ts`, what a
    call answers …"). Call the builder where the table is declared, and let a function answer the
    columns, spread in place — `...auditColumns()` in `sqliteTable('notes', { … })`, of
    `function auditColumns() { return { createdAt: integer('created_at') }; }` — which keeps all
    three shared, as a table's maker of Drizzle's, `sqliteTableCreator(…)`, does (above). Of a
    repository, write functions that take the table where they are called, `allOf(todos)` of
    `function allOf(table) { return orm.select().from(table); }`, or that read it by its own name.
  - **What changes what a builder made.** A builder's values change themselves: `mapWith` sets a
    fragment's decoder, `append` pushes into its chunks, a column's builder takes each option it is
    given. So what a builder made, or the database, is kept by a write of a member of it,
    `todos.extra = 1`, or by a method of a builder's that changes the value it is called on —
    `mapWith`, `append`, `inlineParams`, `setName`, and a column's builder's modifiers, `notNull`,
    `default`, `$defaultFn` and their kin (`DRIZZLE_CHANGING`, `closed-kept-lists.ts`) — called each
    time a function is called: `COUNTED.mapWith(Number)` of `` const COUNTED = sql`count(*)` ``
    keeps `COUNTED`, and so does the same call on a constant of the function's that names it,
    `const fragment = COUNTED`, on either answer of a condition,
    `(flag ? COUNTED : fresh).mapWith(…)`, on a loop's name over a list written there,
    `for (const fragment of [COUNTED])`, and on an import of it in another module, by its name or as
    a member of the whole of its module, `fragments.COUNTED.mapWith(Number)` of
    `import * as fragments`; and on a member of an object or a list a module writes whole that holds
    it by either, `groups.COUNTED.append(…)` of `const groups = { COUNTED }`, which keeps `groups`.
    So does a write
    through what a method of a list hands its function,
    `[projects].forEach((each) => { each.seen = id; })`,
    `STATUS.enumValues.forEach((value, index, values) => { values[index] = … })`. A method of no
    such name changes nothing to the rule, `COUNTED.as('n')`, `COUNTED.getSQL()`; nor does one
    called as the module loads of a fragment of the module's own, which runs once,
    `const TOTAL = COUNTED.mapWith(Number)` — of a fragment another module holds, such a call as a
    module loads is the readings' of what a module runs and writes as it loads (above), which
    refuse it.
  - **Known limits, each shared where it changes what a module holds**, as the rule follows no call:
    a function of the application's handed what a builder made that writes a member of it,
    `mark(projects)` of `function mark(table) { table.last = id; }`, a column a pattern takes of
    what `getTableColumns` answers among it, `mark(secret)` of
    `const { secret, ...rest } = getTableColumns(todos)`, and a member of either read off it,
    `mark(projects.id.config)`, `mark(secret.config)` — but of a builder's value an object or a list
    written whole holds, which holds itself (above) —, or calls such a method of it,
    `eachColumn(todos)` of one that calls `table.id.mapWith(String)`; such a method called on what a
    function, a static method or a generator answers of what a module holds, `counted().mapWith(…)`,
    `through(COUNTED).mapWith(…)`, `Helpers.counted().mapWith(…)`,
    `steps().next().value.mapWith(…)`, on a member of a whole another module exports again by a
    name, `fragments.COUNTED.mapWith(…)` of `export * as fragments from …`, of
    `import * as fragments from …; export { fragments }` or of `export const frag = fragments`, or
    borrowed, `COUNTED.mapWith.call(COUNTED, Number)`; a write
    through another name of a table, `(listed as …).last = id` of `const listed = projects` in
    another module, which leaves a route that reads `projects` by its own name shared, and so does
    such a method called through an object another module holds, `groups.COUNTED.append(…)`, which
    keeps `groups` and leaves a route that reads `COUNTED` by its own name shared; and a write
    into the record of columns `getTableColumns` answers, the table's own and not a copy, where no
    constant of a module's top level holds it — `Object.assign(getTableColumns(projects), { … })`,
    `delete columns.secret` of `const columns = getTableColumns(projects)` in a function, and the
    same of a function handed `getTableColumns`. Each changes what a builder made for every request
    after, unseen: make the fragment in the function that changes it, and spread the record first,
    `{ ...getTableColumns(projects) }`, to change what a query selects. And the list of a fragment
    another value is made of, `new SQL(COUNTED.queryChunks)`, is kept by no one, so an `append` to
    what it makes pushes into `COUNTED` unseen.

  As `drizzle-orm` 0.45.4 ships the three, their functions and the methods of what they answer
  write none of what they are handed, but a table's declaration, which names the column builders it
  is handed as its module loads (`sqliteTable('t', { ...timestamps })`); `applyMixins`, a helper of
  Drizzle's own classes that no application calls; `append` of an `SQL`, which pushes into the
  list the `SQL` was made of, as above; and the set operators as functions, which push into the
  first query they are handed and answer it. And two answer what they are handed keeps, itself:
  `getTableColumns` and `getViewSelectedFields` (a known limit, above). They are read again
  whenever the dependency is upgraded. A call of a set operator as a request runs, of a query a
  module holds — `union(BOTH, more)` — is not read as a write of it: such a query is kept by its
  declaration, as what a call answers.

- **The schema.** Its module is read whole, as any of the application's, but for what a column
  builder runs on a write alone (`column-defaults.ts`): a function written in place, past casts
  too, as what a column builder of `drizzle-orm/sqlite-core` or `drizzle-orm/pg-core` is handed by
  `$defaultFn`, `$default`, `$onUpdate` or `$onUpdateFn` — by a method's name or by text in
  brackets, of the builder by whatever name the module imports it, the whole of the module or a
  constant that holds one, `TOKEN.$defaultFn(…)` of `const TOKEN = text().notNull()` — is kept by
  the builder and run as Drizzle builds an insert or an update of the table, never as a page
  renders, which writes nothing. The check of what is untracked does not read it: a column of
  `$defaultFn(() => crypto.randomUUID())`, `$onUpdate(() => Date.now())` or
  `$default(() => Math.random())` leaves a route that reads its table shared, and a shell and a
  shared child that read it. What such a function writes outside its own locals is a write between
  calls still, which the rule of what a module keeps reads: a `Map` of the module's it sets keeps
  the route the request's ("… reaches `issued` of `schema.ts`, which a function of its writes
  between calls (`issued.set(…)`) …"), as a `let` of the module's it counts in does by its
  declaration, and neither grants a shell. The rest of the module is read as before:
  what the builder is made of (``text(`t_${Date.now()}`)``), its top level, a function of its
  own that such a function calls or that is handed by its name (above), and a method of that name
  of anything else, a class or an object of the application's. What Next.js renders reads such a
  function as any of the module's code, as before — a layout that imports a table of the schema
  reads `crypto` — and the builder is a library there (above). A known limit, shared where it
  could be the request's: a render that runs such a function itself — calls a column's own,
  `todos.id.defaultFn?.()`, or builds an insert it does not run,
  `orm.insert(todos).values(…).toSQL()` — reads unseen what the function reads. The compile reads
  no SQL text — `random()` or `unixepoch()` in a `sql` template, a view that reads one — but the
  client tells a statement that reads the database's clock or chance as it runs (Drizzle tables in
  PostgreSQL and in D1: "The database's clock and chance"), which makes a render every visitor
  shares the request's; a column's default of one is evaluated by no read.

Where the compile cannot tell, the authority's render can: a shared render that reads
the session's identity, or one of the globals among those inputs — even through a library — is the
request's from then on (`watchUntracked`), whatever the code made of what it was answered; and so is
one that takes from the memo a component's rendering such a read made, of that component or of one
it renders (`MemoEntry.requestBound`). The framework's own reads of the clock are none of the
render's (`ownNow`): those by which its SQLite client tells when it asks D1 for a plan again, after
D1 answered no `EXPLAIN` or failed a plan's batch, how long it keeps a plan that reads every
followed table meanwhile, and when it asks a stream's candidates again after their batch failed;
nor is what the database client reads as the framework's client runs a render's statement — the
clock PGlite's backend reads of each, the chance a `pg.Pool` reads signing a connection in, the
`fetch` a D1 binding's transport calls of each — which runs in an async context of its own, apart
from the render's code ([Drizzle tables in PostgreSQL](#drizzle-tables-in-postgresql): What the
client reads as it runs; [Drizzle tables in D1](#drizzle-tables-in-d1): What the binding reads as
it runs). A
render over a D1 that answers no plan reads every followed table whole, and is every visitor's
still where its statements' words say they read followed tables alone; of any other it is the
request's ([Drizzle tables in D1](#drizzle-tables-in-d1): A D1 that answers no `EXPLAIN`).

A session's render notes the same reads, and besides a date of no argument — `new Date()`, `Date()`
— by the first read's name, on the view the authority assembles of it, a memo's rendering of such a
read included (`View.untracked`, `MemoEntry.untracked`): the render is timed, as no commit tells
when it shows otherwise, and is counted so (`timed` of the authority's `follow` stats). It binds
nothing to the request; what the authority keeps of a user's view reads it, and keeps no timed
view ([Personal views](#personal-views)). The framework's own clock — the
engine's, given or the platform's, by which a session's expiry is judged as `requireUser()` or
`currentUser()` reads the user — is none of the render's (`ownTime`): of what such a clock runs,
the watches of the clock alone are excused — `Date.now()`, `performance.now()`, a date of no
argument — and whatever else it reads is noted as ever. Neither form of `Date` binds a shared render
to the request, as before; a shared child that reads one times the session's view that embeds
it. A date of a value — `new Date(0)`, of text, of parts, `Date.parse`, `Date.UTC` — reads no
clock. To see `new Date()`, the authority puts a `Date` of its own in the
global's place, once per isolate. A date made of it costs a check of how many arguments it was
given; a date of a subclass of it about two to three times what one of the platform's subclass
does (measured on Node 26 at about 150 ns against 60 to 90 ns, on a loaded machine), as it is made
the platform's and then given the subclass's prototype. Its dates, their `constructor`, a
subclass, a clone and its statics are as they were; reflection alone tells it apart: its statics
are the platform's `Date`'s, its prototype, not its own keys, and its text is
`function () { [native code] }`, not `function Date() { [native code] }`.

What the watch does not see of the clock: a date of a class that extended the platform's `Date`
before the authority loaded, or of a `Date` captured then; and, of a test, anything of a fake clock
installed after the watch (`vi.useFakeTimers()`), whose `new Date()`, `Date.now()` and `Date()`
read no watched function. A global `Date` a fake clock put in place before the authority loaded is
left as it is. The hosts the framework writes load the engine before the application's modules —
the object the compile writes imports the authority's entry first, and the CLI's process imports
the application after the engine — and a host of the application's own must do the same. A
subclass that calls `super()` of no argument and sets its time after is timed, though it was given
one.

The authority installs its existing untracked-global wrappers when its engine module is loaded,
before the established Node and Durable Object bootstraps load application programs. A library
that then captures Date.now or Math.random retains the watched function, so its shared evaluation
remains request-bound. Installation still runs once per isolate and adds no authority call, I/O or
application-facing API. JavaScript cannot retroactively wrap a function captured before the
authority module itself loads; the supported startup order loads the authority before application
modules. This runtime guarantee does not claim new compiler or Next.js bundle admission coverage.

A nonce-enabled gate request asks for identity encoding, including a payload request that may receive terminal HTML, so a fresh nonce is applied to an uncompressed response. Document requests also drop Range and If-Range together with the existing saved-representation validators. Nonce opt-out keeps its existing negotiation; visitor headers used after a gate passes retain their original range and encoding behavior.

### A shared view

A route's view is its root for one set of params, of one build. The authority evaluates it with no
session: the route middleware's guards first, then the root, in one call, every read of the database
noted as the view's dependencies, the guards' among them. A guard or the root that calls
`forbidden()` denies the view — a project not published and one that is not there alike — before
anything under it is evaluated. A view that renders is a generation: its tree, which the route's
page renders, and its artifacts, which the authority makes by asking its site for the page, as a
visitor would, with the generation's signed token (`x-reactive-generation`): the document and the
router's payload, each as Next.js and React made it, kept with the headers that are the page's own,
as Next.js 16.4.2 writes them on a document or a payload — its media type, its `Vary` (merged with
the gate's), the preloads React hints at as it renders (`Link`), what the browser's router reads of
what it is answered (`x-nextjs-deployment-id`, `x-nextjs-stale-time`, `x-nextjs-postponed`,
`x-nextjs-prerender`) and `X-Powered-By` — and nothing else. Not what a routing rule laid on the
authority's own request — `next.config`'s `headers()`, its policies, CORS, a rewrite's — whose
conditions held for that request and may not for a visitor's: the edge lays the rules a visitor's
request matches on a gated answer, and the Function's runtime on a delivered one. Nor a cookie, the
lifetime and validators the gate answers for itself, what belonged to the one transmission (its
framing, encoding, timing and hops), the platform's, or Next.js's cache's of the one request
(`x-nextjs-cache`). A page whose artifact would be past 1 MiB, body and headers, is read no further
and makes none: well under the 2 MB a row of a Durable Object's SQLite holds, it would otherwise
leave its view pending, every visitor answered `503`, for good. So is one that answers with a
redirect, or with what its code answers in the page's place — a layout's `redirect()`,
`notFound()`, `unauthorized()` or `forbidden()` (a 401, 403 or 404) — rather than the document or
the payload: asked for again, it would answer the same. Either's view is the request's from then on — rendered for each request, the
gate letting it through, for the page to answer as it does — and revoked where it was published. A
page's answer is an artifact of the profile asked for by its media type, as HTTP reads one — in any
case, its parameters aside (`Text/HTML; charset=utf-8` is a document's) — and never by a type that
only begins as one does (`text/html-extra`). It is asked for in no coding (`Accept-Encoding:
identity`), and an answer still coded as the platform's `fetch` reads it — workerd's undoes `gzip`
or `br` alone, as written (`GZip` it reads as it came), Node's those in any case, `deflate` and
`zstd`, one over another, and a coding neither knows is read as it came — is none, and is asked for
again as any failure is: its bytes are no text, and an artifact keeps no `Content-Encoding` that
would say what they are. The delivery route reads a page's answer by the same rule
(`content-coding.ts`). A view withdrawn — refused, answered by a guard in its place, made the
request's, or revoked after a commit and an evaluation that faulted — keeps none of its artifacts:
they are let go of in the transaction that keeps the view so. The gate lets the token
through to the page — its own view's, while the authority's request of that artifact is under way,
never one replayed after it, read off a log, or of another view, which would take a request past its
route's middleware — the page hands it back to the authority, and the authority renders the
generation it is making — and refuses a token that names no generation it is making, for which the
page answers 404. The page is asked for where the site serves it: under the build's `basePath`, in
its `trailingSlash` form — what Next.js compiled into the build: under `trailingSlash: true`, a slash
after a path whose last segment holds no dot and none after one that names a file (`/rss.xml`,
`/files/a.txt`), as Next.js's own redirects decide — as whoever knows it tells the
authority: the application's server with each gate's question it asks and each page's render, and
the host that tells the authority its site (`authority.site(origin, { basePath, trailingSlash })`,
which a local stack reads off the build's bundle), for the edge's questions, which say nothing of
it. The authority keeps it for the build, across a restart, and the gate reads a request's path the
same way, from the first request on. Deployments a site serves at once, as one replaces another,
may each say otherwise, by the `next.config` each was built with: a question that says how its site
serves its routes is read as it says, whatever another said meanwhile; the edge's, which says
nothing of it, as its deployment's questions said, the build's otherwise; and a view's artifacts are
asked for where the site of the question that last asked for the view serves its page, as the job
that makes them starts. A path is read as Next.js reads it — a base path or a route's folder a URL
encodes (`/caf%C3%A9/…` of `/café/[id]`) as Next.js decodes it, a malformed encoding not of the
route — and each param as Next.js hands it to the route's page: decoded and encoded again
(`caf%C3%A9` of `/boards/caf%c3%a9` and of `/boards/café`, `a%2Fb` of `/boards/a%2Fb`), one view
of every spelling, the one the page's render asks for. Its artifacts are made of the page at the
path as the site spells it (below), and answer a request of that spelling alone: another the site
serves of it — the other slash form, where the site makes no trailing-slash redirect, or another
escape (`/boards/caf%c3%a9`) — is let through, for the page to render of the view as the path is
spelled, which what reads the path (`usePathname()`) renders of; the delivery route asks for the
page in the slash form the visitor asked for. A segment that decodes to nothing, `.` or `..` is no param — the URL parser reads
it as a step of the path, and Next.js answers another page (`/boards/%2E%2E` is `/`) — and a page's
render of one is of no view (below). The view's page is asked for at its route's path, each
folder's name as a path spells it (`foo#bar` is `foo%23bar`, never a path cut short at the `#`) and
each param as it is. Before anything said it, the site is read as serving each route at its own
path, and a request of any other path is let through, for its page to render and say.

A page renders a route's root of props of any JSON, 32768 characters of it at most — past them, it
renders the root as any root, a round trip more. Its render is of the route's view where it renders
the root with the props the view renders it with — each param as Next.js hands it to the route's
page, by the prop the route gives it as — and nothing besides, as the page the route was registered
of does. Another page may render the root, under the same route middleware, with props of its own
— a search param's values, a constant, a list or a number — and is answered in the same round trip
with the root rendered for the request's session, as a route of the request's is: never the view of
the params alone, which renders the root without what that page gave it, and no view of its own.
Its route's guards run first, of the params the props give; where they give none — a prop the route
reads a param of that is no text, no such prop, or two props of one param that differ — a route
whose middleware has a guard refuses the root, as its guard's refusal does, never rendering it past
the guard, and a route of none renders it. For a route eligible for shared generations, such a
render that carries a generation's token is refused as one of no generation is: the authority asks
for no page of its props.

A generated root entry marks a registered route the compile proved unshared with
`sharedRoute: false`. Its direct page render ignores `x-reactive-generation`, just as delivery
removes that header for a non-shared route, and executes the ordinary session and root guards.
The hint changes no guard decision and sends no additional request. A refused root evaluates and
references no shared child, even when another viewer already warmed that child. Shared routes
and entries with no explicit false hint retain the original generation-token validation and 404
refusal. The SDK's refusal of a failed resume stream remains unchanged.
When an explicitly unshared root's existing request answers `503 AUTHORITY_UNAVAILABLE`, it
renders no root, including after a shared child was warmed. It returns `null` rather than the
generic-render fallback's `undefined`, so it requests no second rendering and reuses no cached
root or child. The surrounding static page may still render. A root rendered inside a private cache
(`prefetch`) throws for that answer instead, as for any refusal of the authority's, since the
browser would keep the empty root for `stale`. Other failure codes or statuses,
shared routes and entries without the false hint retain their existing error-boundary behavior.

An artifact is of the deployment of the site whose page answered it, as the answer names it — a
payload's `x-nextjs-deployment-id`, a document's `<html data-dpl-id>` — and answers a request of
that deployment alone: never of another, whatever the two share, the build of the views among it,
nor after a restart. Each gate's question names the deployment its request is of: the delivery
route's by `NEXT_DEPLOYMENT_ID`, as Next.js compiled it into the build, which the clients name it by
(`bindingClient`, `httpClient`); the edge's in `x-upwind-gate-deployment`, from its manifest's
`deployment.dplId`. A question of another deployment has the page made again — of the site as it
serves now, which no header or query points at another deployment on the host — and waits for
it, let through to its own page where that fails or takes too long, or where the page made again is
still of another. Once a deployment's artifact is made, it holds its place for a minute
(`DEPLOYMENT_HOLD_MS`), a question of another meanwhile let through — a clock gone back since
counting as the minute gone by: two deployments asked of at once, as after one goes live, would
otherwise each have it made again for the other's every request.
A question that names no deployment — an edge older than this — is answered by no artifact a
deployment made, only by one of a site of none, whose questions name none either. The store keeps
one deployment's artifact of each profile at a time, and its `ETag` names the deployment; schema 4's
artifacts, which name none, are let go of as the database is brought up to this schema
([The authority](#the-authority)).

A commit marks every view whose dependencies it changed dirty, in the commit's own transaction,
before the write is acknowledged: no request after the acknowledgement is answered from what the
commit changed. A dirty view is evaluated again behind the commit, coalesced with the commits of the
next 10 ms. Output equality keeps the observable enumeration order of every rendered prop, nested
records included: an ordinary component can read that order with `Object.keys` or `JSON.stringify`.
Reordering those keys therefore makes a new generation, rebuilds its artifacts, and tells its
followers. Arrays remain distinct from records; JSON's omitted object values and carried sparse
slots stay equivalent. The canonical ordering of request props and protocol identities is unchanged.
One whose output is the same keeps its generation — renders nothing, makes nothing — and takes the
new dependencies, unless a page's own render was handed a later one, a candidate a commit
then outran; one that changed, or that was, is a new generation, published once its artifacts are
made and no commit outran it meanwhile. A generation is numbered past whatever a page holds of the
view, published or not — kept across a restart — so that every page takes it for newer, and no
token or ETag is ever reused. One denied now begins a new access epoch wherever a page may
show it: published, handed to a page's own render before it was, or kept before the authority
started. A restarted authority evaluates each view it kept again as it is next asked for or
followed, never all of them as it starts, and answers nothing of one before; a commit that
changes what one read meanwhile marks it as any view, evaluated again behind it. A view a commit
changed whose evaluation then faults is undecided, and revoked as a denied one is — its pages told,
nothing it published answered again — while one no commit changed since it was decided, kept
before the authority started say, stays as it was; a view a page follows is tried again behind a
backoff, a second doubling to a minute, and republished once the fault passes. A view observed
in the last day is kept current whether or not anybody follows it, and one a page follows for as
long as it does, a thousand at most: the least recently observed of those neither being made nor
followed is let go first — a view let go of is marked by no commit, and its streams would hear
nothing, a withdrawal included — and while every one is being made or followed, no other is taken in
(`503`, `TOO_MANY_VIEWS`). A view past that day, neither being made nor followed, is let go of
before a matching commit starts another evaluation; the commit's invalidation remains transactional.
One asked for again past that day is let go of first and taken in anew, whether or not the views
were looked through a moment before: over tables the authority follows it kept no log read since
([A database of follows](#a-database-of-follows)), so it answers nothing as it stood.
When a view was last asked for is kept with it, once a minute at most, for
a restarted authority to let go of none still asked for. Nothing enumerates every project.

Shared event followers have an authority-wide budget of 999, including multiple streams for one view and followings not yet listened to. A valid signed token and registered route are checked first; at capacity, opening another following returns `503`, `TOO_MANY_SHARED_STREAMS`, before observing or admitting its view. Stopping a following releases its slot once. Token-only HEAD checks use no follower slot. The budget leaves at least one of the 1000 view slots outside follower retention, so followers alone cannot pin the entire view cache; views still being made can temporarily use that remaining capacity under the existing `TOO_MANY_VIEWS` rule. Existing followed views continue to receive generation and withdrawal events and are not evicted. This global resource bound adds no caller identity or per-caller fairness guarantee.

The current text artifact store caches an RSC payload only when its bytes roundtrip through UTF-8 without replacement or stripping a byte-order mark. A raw binary Flight chunk with invalid UTF-8 makes the generation request-private through the existing unsupported-artifact path; no corrupt cached payload is published or retried. Valid UTF-8 payload bytes, including binary rows whose bytes are valid UTF-8, retain their exact gate response. The unfinished body is cancelled on a decoder failure. Document decoding, size limits, transient stream errors, authentication, generation access epochs, headers and the existing private-delivery behavior remain unchanged. This is a private fallback for unsupported binary payloads, not general binary artifact storage.

### The gate

A request of a shared route is the gate's to answer, before anything else serves it:

- a `GET` or a `HEAD` of the document or the router's payload: the current generation's artifact,
  `private, no-cache`, with an `ETag` of the view, the generation, the epoch, the build and the
  representation — or `304` for the one the browser holds;
- a view denied: a generic `403`, the same for a project withdrawn and for none at all;
- a view still settling: held until it settles, 10 s at most, then `503` — never the earlier artifact;
  `503` at once where an artifact is to be made and the authority knows no site to make it of, and
  where the view's guards or root fault, its site answers no artifact in three attempts, or keeping
  its artifacts fails — tried once for the request, again only by a later request or a commit — and
  where the authority closes, which lets go of what it asks its site for (the request, its deadline,
  the wait before the next attempt) and publishes nothing of a generation it did not make whole;
- a prefetch: let through (`x-upwind-gate: pass`) once the view is known to be shown, refused once
  it is denied; a request with a generation's token, and every request of a route that is the
  request's, let through.

The gate matches registered static segments with the rewrite's case semantics while preserving
each dynamic param's original spelling. Canonical segments keep the existing fast path.
Every spelling the site serves of a route and its params keeps the same denial, guard response
or evaluation failure. A different escape or an alternate slash form served under
`skipTrailingSlashRedirect` passes only after the view is known to be allowed. Its cold or dirty
view is evaluated in the existing authority queue first; a failed evaluation answers `503`.
An allowed view passes without reading, making or waiting for the canonical path's artifact,
which could render a different `usePathname()`. An artifact generation's own failure does not
hold that alternate spelling, whose page renders its own response.

On a deployment whose edge binds the gate, the edge asks it (`GET /internal/gate` on the Node
authority, the visitor's request with its URL in `x-upwind-gate-url`, the route in
`x-upwind-gate-route` and the deployment in `x-upwind-gate-deployment`) and a gate that does not
answer is a `503`; under route middleware, the delivery route asks it ([Route
middleware](#route-middleware)). Answered from an artifact, a request reads nothing of the
application's, evaluates nothing and renders nothing: a hundred requests of a ready board are a
hundred gate lookups and a hundred artifact reads (V4-06).
A terminal gate answer applies the response transport and platform-header boundary before and
after configured rules, so a rule cannot restore a hop header or a field named by `Connection`.
It records one gate-status metric with the gate wait and attempted dispatch count; a pass records
only the downstream request's metric, whose dispatch count includes the completed gate once. The
count belongs to that request, including after deferred policy preparation, and never changes the
host's shared observer.
Terminal, unmatched, ungated and validated requests retain their existing counts.

An opted-in terminal gate HTML body is decoded before its fresh nonce is written. Gzip, deflate
and Brotli content codings, including stacked codings, are removed in reverse order as the body
streams; the delivered representation no longer advertises the saved encoding. A bodyless nonce
answer also drops that representation header. Unsupported or malformed coding on a body that
needs a nonce releases the gate body and answers `503`, with no downstream dispatch. Nonce opt-out,
non-HTML and answers without a script policy keep their bytes and coding unchanged. Decoding adds
no gate request, authority call or storage read.

### Following a shared view

The page renders a shared view's tree inside `SharedRoot` (a Client Component that `renderRoot` of
`./next` renders it in; no subpath exports it), which follows the view's event stream
(`GET /api/reactive-state/events?view=<token>`, the token signed of the route, the params, the
build and the epoch): its current ready generation when one exists and any denial it
missed as it opens, then `ready` with each generation and
epoch, and `denied` with the epoch a denial began — nothing of the view's content; to a client that
has yet to take what was sent, only what it acts on — the newest denial, then the newest `ready` of
no epoch a denial ended — once it has, and no heartbeat meanwhile. A stream that opens while its
view is evaluated again — kept dirty across a restart, say — has no current ready generation to be
told of; where the view then settles as the generation it showed, the stream is told that one's
`ready` once if its token names an older one, and nothing if it names that one. A newer `ready`
refreshes the route (`router.refresh()`, coalesced, asked again after 10 s with no answer), which
the gate answers
with the generation's payload — no Server Function, and nothing rendered for the page; a notice
older than what is shown, or of an epoch a denial ended, is let go of; `denied` hides the board at
once, whatever its refresh does, and refreshes the route as a `ready` does — coalesced, asked again
after 10 s with no answer — until the route is rendered for the denial, for its gate to refuse. A
stream dropped opens again with the newest token. A shared root binds no field and shows the page's
own store nowhere.
A final revocation cancels any pending generation or denial refresh retry and its wanted moment,
including when a build mismatch requests a reload. A late unchanged payload cannot restart that
retry. After a final revocation, the mounted root allows two consecutive recovery refreshes. A valid
nonstale `ready` from a replacement stream resets that budget, including the current-generation
notice sent when an otherwise silent healthy stream opens. Token changes, transport opening and
rejected or stale events do not reset it. The initial current-generation notice uses the existing
authenticated exchange and event format, without another authority call or storage read.
The authority verifies a shared stream token before its route or params select any middleware
before or after effect. A rejected token runs no claimed envelope. A `GET` uses its existing
stream-opening exchange for this verification. A `HEAD` makes one authenticated exchange without
observing, evaluating or following a view, and returns headers with no body; no heartbeat or
artifact job is started. An opened stream is cancelled if an envelope throws or the chain cannot
hand it on.
Shared view tokens use the same 4096-character limit as bindings and subscriptions. The shared
request's 32,768-character JSON-props ceiling does not relax the root's token-size limit. A root
whose props exceed that limit is outside the supported render bounds; switching it to a session
render does not generally make its subscription fit.

### A shell

A route that is no one document for every visitor — what it renders reads the session — may still
be one _shell_: the document prerendered once for every visitor, the parts of each visitor's own
left to come, which the gate decides of before a byte of it is sent and each visitor's resume
completes. Nobody declares it: the compile registers a route a shell (`shell`, the child and its
props by the route's params) where

- its root decides the visitor and answers one element of its props: its statements — its guards,
  reading what they will — and then `return <Child … />` as its one `return`, a reactive component
  given the root's props alone, each as it is — nothing of the root writes it, nor runs code made of
  text that could (a direct `eval`) — no `key`, no children;
- what the child renders reads nothing a shared view may not (the session's identity, an input
  nothing tracks, a library, the request, what a function keeps between calls, a state the page
  writes or a site of one), nor a module's state, as a shared child may not, nor a name a module
  holds a value by though it is no state — a function, declared or a constant of one written in
  place, a class, an enum, an import, what a maker answered but by its `displayName` — that the
  module's own code writes a member of anywhere, in a block or a function as at its top level
  (`viewer.last = ''`, `[viewer.last] = values`,
  `Object.assign(viewer, …)`; `closed-held.ts`), that another module writes so between calls, as a
  root does by `[viewer].forEach((each) => { each.last = id; })` or
  `({ held: viewer }).held.last = id`, or that a module hands on as it loads to a function of the
  application's, `assign(viewer, …)` of an `assign` imported of
  `export const assign = Object.assign`; nor a class whose static method writes a member of `this`,
  whatever calls it, `for (const each of [Viewer]) each.remember(id)` — but not the database's
  handle, nor a name only it gives a value, `const todos = db.todos`, which the authority tracks;
  the rule follows no call, so a function the name is handed to that writes a member of it —
  `put(viewer, id)` of the root, `const held = viewer; put(held, id)`, `new Local(viewer, id)` and
  `Local.put(viewer, id)` of a class of the application's, a helper a module calls at its top level,
  `put(viewer, '')` of a module the route does not import — is not read, and the route stays a shell
  (a known limit) — or that its types give members
  besides a call (a namespace of values declared of its name, `viewer: { (): string; last?: string }`
  and the same asserted, an index signature, a mapped type, an interface's bases, a type the module
  does not declare), which any code
  it is handed to may write — what runs for one visitor, its root among it, may change either for
  the next — but
  in the components directly inside a `<Suspense>` that are no shared
  child: the shell's holes, each visitor's own — directly inside, through fragments, a
  condition's branch, an operand of `&&`, `||` and `??` (`{open && <Part />}`), an element of an
  array's literal (`{[<Part key="p" />]}`) or what the build erases (`{(<Part /> as ReactNode)}`,
  `satisfies`, `!`), as the authority defers them. The `<Suspense>` is React's as the component reads it — a component that declares
  the name again in a scope of its own is refused, as every name of its top level is — and one of
  its server part: a browser part's slots the authority renders where they stand, a `<Suspense>`
  around them or none. A component is a hole only where no element of it anywhere — in a list's
  callback, in a browser part — stands outside every `<Suspense>` of a server part;
- it leaves one hole at least, and the page and what renders around it read nothing either — nor
  they or the shell's tree what another module writes between calls, nor what a module the route
  does not import writes as it loads, as of a shared view (above);
- no route middleware is around it: the delivery route answers each request of a route under one,
  and asks no gate of it for a shell.

Where it is not, the route is the request's as before, and the registration says why (`unshelled`).
The hubs of `fixtures/next-project-todo` are shells: `/hubs/[projectId]` and
`/teams/[projectId]/hub`, their board every visitor's and the workspace each visitor's.

The closed rules, which answer since the switch of sharing, read a shell's code as a shared view's,
and ask of it besides what a module holds a value by (`closed-held.ts`, "What a compile registers"
above).

The authority keeps a shell route's view as it keeps a shared view, under a key of its own: evaluated
with no session — the root's place answering the child's element alone, its guards left to each
visitor — each hole a placeholder; dirtied by a commit in the commit's transaction, evaluated again
and made again behind it, with nobody asking; the same output keeps its generation. Its one artifact
is the shell: the authority asks its site for the page with the generation's token, the gate lets
that request through to be captured (`x-upwind-gate-capture: 1`), the edge hands it to the route's
Function as a capture (`x-arkor-capture: 1`), and the Function prerenders the page — the root's
render asking the authority for the generation inside the compile's cached component
(`shell-outer.tsx`, `'use cache'`, kept under the build, the view, its epoch, the generation, the
capture's own name, the route and the props — a name the authority gives each capture it asks
for, so that no rendering kept of another answers it: of a candidate a commit outran, whose number
the next one takes, of an attempt whose answer was lost, of a view let go of and taken in again),
each hole reading the session, which a prerender never knows — and answers the document and the
state that resumes it (`application/vnd.upwind.capture+json`), keeping nothing. The authority
renders a shell's generation for its capture alone, while it is under way, and a shell route's root
takes no generation from a request's header: the shell is every visitor's whom the route's guards
admit, and its token, replayed or read off a log, takes nobody past them. A page captured
whole, of no document, or of a status but 200 — the only one the edge serves a shell of — is no
shell: the view is the request's. So is a view whose evaluation
leaves no part to come, or more than 64 — a hole the child renders of some params or some data
alone, or one of each of many — but of what it read: a commit that changes it has it evaluated
again, and its shell made once it is one.

The gate of a shell route decides each visitor of a browser's navigation — a document's `GET` its
host says takes a shell (`x-upwind-gate-accept: shell`), which the edge says of a request with a
navigation's fetch metadata alone — at the revision the queue holds, by the route's guards and its
root's own code as a render runs them, its reads counted apart (`authReads`), the middleware's guards'
as well as the root's — a shell's evaluation asking it of a visitor of none counts its reads as a
render's — but a navigation of
a view that is no shell (`private`) goes on to the page at once, with no guard run nor any wait in
the queue — the view evaluated again behind a navigation five minutes after one first found it so
(behind the first, of a view a restarted authority took in so, since when it was so not known),
twice as long each time it is found so again since it was last a shell, a day at most — a while the
authority keeps in its memory alone, so that one restarting between navigations, a Durable Object
idle a minute or two, evaluates such a view again, and captures it, once in each of its lives — its
shell made where it is one then: a capture its Function refused, which a moment's fault may have
made it, holds it from a shell no longer — as one whose guards fault does, decided by the page as
the fault lets it; and one whose guards run past the allowance — of what its host still waits for
at most — is answered the 503 of a decision not made in
time, at once, rather than have the page run them past it again, said in the authority's log and
counted (`shellTimeouts`), as is one whose visitor left as it waited its turn — where its host
tells: the Node authority's HTTP host does; a Durable Object's RPC is handed no word of it — or that
waited in the queue past the 20 seconds its host waits for an answer, decided not at all. What a
navigation leaves behind it — the view evaluated, its shell made, or made again for the
navigation's deployment, once however many navigations ask — waits for a page of the view to
render, the first any visitor's request asks for, and is done once that page's answer is out, two
seconds at most (`pageWaitMs`): it takes no turn of the authority's one queue ahead of that page's,
nor of the parts the page defers, nor any time of its answer — though a page of the view asked a
moment after waits for it, as it would for a commit's evaluation. The shell of a generation whose
making was given up after its attempts — a Function that faults — is not asked for again, behind a
navigation nor of a commit that left the generation as it was, for a second, twice as long after
each given up in a row, a minute at most, a clock gone back counting as the while gone by: nothing
asks for it again on its own but the retry of a view a page follows — of a ready view's shell made
again for another deployment as much, which the retry makes again itself — which it arms again for
the rest of the while where it fired inside it, and the next navigation or commit past the while
makes it; a
generation evaluated otherwise since — a commit's, or a navigation's — has its shell made at once:

- a visitor they refuse is let through to the page, which renders the refusal as it always did —
  nothing of the shell is read for it, nor is the view taken in;
- a visitor they admit is answered the shell (`x-upwind-gate: shell`, a pack the edge reads whole —
  the edge asks the gate for it with no `Range` or `If-Range`, which the navigation keeps where the
  gate lets it through — the document, the state, the headers, the route and a token of the
  visitor's own) where the view
  is current and its shell of the request's deployment, and is let through to the page otherwise,
  the shell made behind it: nothing waits for a shell. A visitor whose token would be longer than
  the authority reads back — a shell of many parts, of long params — is let through as well, and so
  is a visitor of no session where the shell's parts refuse one (`requireUser()`, 401), as they
  refuse the whole page for one: the shell's evaluation asks the route's guards and its root's own
  code of a visitor of none and, where they let one past, completes its parts for one to know — what
  either read held to the shell, so that a commit that changes it has the shell evaluated again.
  Where they let none past then, the parts are asked nothing of one, and a visitor of none they let
  past since — by what no commit announces: the clock, chance, what a module keeps — is let through
  as well, and the view evaluated again behind it — its shell answered to the rest meanwhile, and
  made again behind it where the evaluation finds it otherwise — once a minute at most, however
  often the gate's answer flips, a clock gone back since counting as the minute gone by. The
  shell's evaluation, the guards' answer for a visitor of none and its parts for one share one
  allowance (`timeoutMs`) — where it cuts the guards or the parts short, they say nothing of a
  visitor of none, and the parts are asked again behind one as above — as a resume's admission, the
  evaluation of a view a commit made dirty it makes first, and its parts share another — of what
  its host still waits for at most, as a gate's guards do — past which
  it answers `moved` and the page renders the root for the visitor. An evaluation a resume's
  allowance cuts short, or faults, leaves the view as it was, dirty, for the evaluation behind the
  commit with an allowance of its own: one visitor's time decides nothing every visitor shares. A
  resume of a shell its view moved past — another epoch, generation or deployment — answers `moved`
  before it evaluates anything, as does one whose visitor left — where its host tells, as above —
  or that waited its turn past the 15 seconds its host waits. A shell made again of a view that has one — for another deployment, or in
  place of one the store lacks — that its page refuses fails that attempt alone, and is not asked
  for again for a minute, a clock gone back counting as the minute gone by: every deployment's shell
  the view has stays;
- a `HEAD`, the router's payload, a prefetch, another spelling of the route and any request its host
  takes no shell for go to the page, which decides them for the request itself, as the fifth
  version's did. Each pass says the gate decides nothing else of its route
  (`x-upwind-gate-scope: documents`), and the edge, which remembers it in the isolate, lets the
  route's requests that are no browser's navigation — a `HEAD`, the router's payload, a prefetch, a
  crawler's or any client's that says nothing of itself — go on unasked from then on: no round trip
  to the gate the fifth version never made for them. The authority's own request for a shell says
  it is to be captured (`x-upwind-gate-capture: 1`), and is asked of the gate still — as a request
  that says so with a credential of the application's beside it, a cookie or an `Authorization`,
  which the edge asks the gate of alone: so the request says its generation's token once more, as
  one (`Authorization: Bearer …`), which the gate reads nothing of. A request that says it is to
  be captured with neither goes on unasked as any other, and the page answers it a document.

The edge serves the shell as a generation of the route: the document first, then the Function's
resume of the state, with the visitor's token beside it (`x-arkor-gate-resume`). The resume renders
the same cached component, which the prerender's state answers as it was captured — nothing of the
shell rendered again — and each hole asks the authority once for the visitor's parts
(`POST /api/shell/resume`): the token checked for the session, the route and the params, the
visitor admitted again, and the parts rendered at the revision the queue holds — the generation still
the one the shell is of, evaluated again first where a commit made it dirty — in the frame of the
visitor's session (`Frame.shell`), which completes the shell's: whether or not the page shows a
hole — one a tab not shown holds, whose part never mounts — as a root's own parts complete it, for
the same answer completes the frame beside the tree as well, in a `<Suspense>` of its own outside
every hole, rendering nothing, or has the root rendered again or hidden as a hole would. What the page holds of its own of
the shell — a draft, an open section — is the visitor's whose part completed it: another session's
— its part, after a sign-in or of another account, or the route's render of the root for it, a
refresh after a sign-out — has the root rendered anew, as a root of a session's own is for another
session, while the first part to complete it, and the same visitor's again, a part or a render,
keep it — what a part holds of its own too: a part stands in the place a shell's hole does
(`ShellHole`) whether the root is a shell or rendered for the visitor. A shell no part completes —
its resume answered `moved`, or nothing in time — is the session's the route renders the root for
next, as a first part's would be: what the page holds of it is kept for that session. Until a part
completes it,
a shell's frame names no session, and the page leaves the writes it holds of a session as they
are; and a shell its part completes at a revision older than one the page has shown since — the
page the browser kept of it, gone back to — is rendered again at once by the subscription the part
brings, as a root the router kept is before it shows. A shell no more current renders no
part (`moved`): the hole keeps its fallback — its boundary's first hole shows it — and the page
renders the root again; a visitor who may see the root no more (`denied`) has it hidden at once,
and the route rendered again — and again as the browser goes back to the page it kept of it, after
another root — which shows it again for whoever the browser is then: the shell is
every visitor's, and what one was refused says nothing of another. A visitor's session whose
stream ends hides the root as a root of the session's own is hidden, and so does the page the browser
kept of the shell with the visitor's part, gone back to after another root — the route rendered
again then, once for the frame, for whoever the browser is by then. A hole asks
only in the visitor's own request (`connection()`): Next.js 16.4 renders a resumed page of a route
it prefetches partially twice — the resume, and a runtime prerender it embeds in the payload for
its router, which knows the session — and the prerender leaves the part out rather than ask for it.

### Route middleware

`src/app/**/middleware.ts` — a file of this package's, not Next.js's `proxy.ts` — is found where the
application puts one, and is around every route under its directory. Its default export is a
`RouteMiddleware<Params>` (`./server`): `(context, next) => Promise<Response>`, `context.request`
the request and `context.params` the route's params as the server resolved them — each as Next.js
hands a page its params, the path's segment decoded and encoded again (`caf%C3%A9`, `a%2Fb`), in
the guard as around the response. The compile splits it at its `await next()`:

- **the guard**, what comes before: the application's own checks, which the authority runs in the
  same evaluation as what it guards — every render of a root registered under it, a page's or an
  event stream's, a shared view's evaluation, and a write's replay, in the queue the write commits
  in (a root's route is found by the server, never named by the client, and its params read of the
  props the root is rendered with: a root of props that give none, which no guard can be asked of,
  is refused, never rendered past the guard) — and whose reads are dependencies like the root's: a
  guard's refusal is the view's, and a change to what it read is checked again (V4-25, ZC-08,
  ZC-10, ZC-11, ZC-16). A guard reads the database and the session, and nothing of the request or
  of Next.js. A guard that answers a response itself
  (`return new Response(…)`) answers the route with it: a shared route's gate answers it to every
  visitor, and the delivery route a route of the request's ([Delivery](#delivery)) — each header as
  the guard set it, a `Set-Cookie` it repeats repeated, and kept by no one: `private, no-store` in
  place of any cache directive of its own;
- **the envelope**, what runs around the response of each real request — a request id, the
  response's headers — which the delivery route runs, parent before child before the response,
  child after before parent: each request gets a `Response` and headers of its own, and a shared
  view's body is never written to (ZC-07, ZC-09, ZC-17).

The middleware reads neither middleware-bound `this`, its own `arguments`, its own function name,
nor direct `eval`: the extracted functions are called with different receivers and arguments and run
with different lexical bindings. A nested arrow retains its surrounding receiver; nested ordinary
functions and classes keep their own receiver, while computed names, decorators and class heritage
still evaluate in their surrounding scope. An ordinary function nested within it keeps its own `arguments`; properties of that name, shadowed calls and indirect
`eval` calls retain their own behavior. A named function expression keeps its own name ahead of a
same-named import; a parameter default is outside the body’s local declarations. A context pattern
may not read `next`, whose parameter binding is absent from the extracted guard.

A type is asserted by `as`, never in angle brackets: `<T>value` is refused anywhere in the file, in
what the host runs too, as Node strips none of the guard's.

A response named `locals` remains valid when the after work does not read it; generated parameter
names do not shadow the response, after-local declarations or imports.
Generated envelope Request and Response annotations keep the existing routing contract's types
under private names where source bindings would capture them. Source imports retain their own
bindings and evaluation order.

A context pattern is kept only for names a part reads. A binding no part keeps may be omitted only
when it is a plain name with no default or computed key: unused defaults, computed keys and nested
object or array destructuring are refused, even in a middleware that answers `next()` alone. They
run before the original body, and can refuse or throw even when their names are unused. An array
binding kept by a part is copied whole, including the defaults of its unread elements.
A retained context destructuring pattern runs before `next`, even when only the after part reads
its names. Inside an enclosing guard, defaults, computed keys and nested bindings are refused where
the finite source proof below cannot establish that they neither throw nor have effects. Quiet
plain-property bindings remain accepted under that proof. Passing the whole context through,
omitting unused plain bindings, and patterns without an enclosing guard keep their existing handling.

Each import a part selects retains the source module's evaluation: an ordinary value import used
only in a type stays a value import, and `import { type T }` retains module evaluation while an
explicit `import type { T }` is erased. Selected modules evaluate in the order of their first
runtime import in the source, even when that declaration's names are not retained; an erased
`import type` does not move a later value import ahead of another module. An import whose
evaluation would load a module that the part does not run is refused; use an explicit `import type`
for types alone across that boundary. So is a guard's import whose module loads, at run time, a
module of custom hooks, which the authority cannot link ([Custom hooks](#custom-hooks)).
A runtime import whose module is not evaluated by any selected part is refused, even when its
named binding is unused: the source still evaluates it, and the compile cannot choose a side for
unknown initialization effects. Another retained runtime binding of the same resolved module keeps
that evaluation; erased `import type` declarations do not. Context type imports count only where
the generated part actually binds the context.
A runtime module read by both the guard and the envelope is refused: its imports are evaluated
independently in the authority and host, so aliases, namespace imports and different exports cannot
carry singleton state between the split parts. The check follows each selected import's runtime
dependencies transitively: source-known literal imports and reexports, `import x = require()`, a
literal `import()` and every call of `require`, so different helpers or barrels cannot hide a
common singleton. Each part uses the existing emitted runtime-evaluation selection: inline type and
retained context-type imports still evaluate, while whole `import type` declarations are erased.
Along the dependencies, empty clauses, side-effect imports and inline type-only names retain module
evaluation, while explicit `import type` and `export type` edges are erased. Canonical local paths
keep one module identity, and each identity is visited once per part, so dependency cycles
terminate. A call of `require` or `module.require` is a load whatever the file declares of the name
(`const require = createRequire(import.meta.url)` among them). A module either part reaches whose code
reads CommonJS's `require` otherwise than to call it, outside the browser's alone — `const load =
require`, `require.call(…)`, `require.cache` — may load any module, the other part's among them,
and is refused: "…`lib/access.ts` reads `require` otherwise than to call it, so it may load any module.
Load the module by `require('./x')` or an `import`." What the middleware's own statements load by
`require` outside the guard is the host's alone to run, and not read here: of a module the guard
reaches too, the host shows its own copy's. A module that is no file of the
application's — a package's, a built-in — has the files its specifier resolves to for its
identities, and the specifier: a package whose `exports` gives one file to two specifiers
(`state-package` and `state-package/state`), or a built-in as `process` and `node:process`, is one
module, and a module reached by two names is read once, whichever name reaches it first, with every
name recorded. A `#` import of the application's own package (`#helper`, of the `imports` of its
`package.json`) names the files it resolves to, and the check reads what each imports — but one
under `node_modules`, a package's — as it reads a file a path names, once, whether the `#` import
or a path (`./helper`, an alias of the `tsconfig.json`) reaches it first: a middleware whose guard
reaches a helper by `#helper` alone, and whose envelope imports the module the helper imports, is
refused. A specifier whose conditions give one file to Node and another to a worker, a package's
`"./mixed": { "node": "./common.mjs", "default": "./state.mjs" }`, names both, so a middleware
whose guard reaches it, and whose envelope imports the second file by a subpath of its own
(`state-package/state`), is refused. A module a file loads under a name it computes
(`import(name)`, `require(name)`), or by a pattern (`import.meta.glob`), is
one no walk can read, and stands for the same module wherever it is written, so two parts that each
reach one are refused. Runtime dependencies confined to one side, disjoint graphs and erased type
imports retain their existing behavior; arbitrary application loading and callee effects are not
inferred.

Whole route params objects are available as data, but are not proven primitive-conversion operands: a route can supply an own string named `toString`, so converting the whole object can throw before an enclosing guard runs. Arithmetic, relational/loose comparisons, template substitutions and computed keys retain that refusal. Primitive parameter bindings keep their existing conversions. `typeof`, Boolean negation, strict comparisons and conditional tests evaluate their operands without converting the whole params object; their primitive results may be used by later quiet operations. Logical and comma results retain their selected value rather than inventing a primitive. The existing context-rest refusal and request/default ordering rules remain unchanged. A whole params object is necessarily truthy: `&&` evaluates that left operand without conversion, then retains the right operand’s conversion requirement.

A middleware the split cannot keep whole is refused, saying where: a guard that reads the request,
what the envelope computes, or Next.js; a value both the guard and the envelope read that each would
compute anew where the middleware computes it once — a constant, or a default of the context's
pattern (`{ params: { tenant = crypto.randomUUID() } }`), of a call, a global or an import, which
each binds where each reads a name it holds, the same or another (`{ params: { absent: { guardNonce,
headerNonce } = makeNoncePair() } }`): only one of literals and the params alone is written into
both — the params read past an `await` too, as a page of Next.js reads its own, `const { id } =
await params`, `(await params).id`, `await context.params`, and
of anything else an `await`, `await params.id`, and the params awaited whole, `const all = await
params`, are what each part computes — and of those an object or an array, which each part makes anew,
as each is handed an object of its own of the context and of its `params`, only where neither part can
write it ([What both parts of a route middleware may
bind](#what-both-parts-of-a-route-middleware-may-bind)). An array's pattern in the
context is written whole into each part that reads a name of it, where an object's pattern keeps
the names a part reads alone: where the guard reads one name of it and the host another, a default
or a computed key within it is one both evaluate, and is refused unless both compute it alike —
`{ params: { tags: [first, second = makeTag()] = [] } }`, the guard reading `first` and the host
`second`, would call `makeTag` in each part where the source calls it once. A default of text in such
a pattern is taken where no default stands around it, `{ params: { slug: [first, second = 'none'] } }`,
and so is an array one part alone reads: a name both read of one that has a default, `[first] = []`, may
be what that default makes. What the host runs before `next` — a constant it reads, or one of the
request — that reads a name the guard declares below it, a function among them: the host does not have
it. An after part that reads the body or what
the guard computed, or does more than set the response's headers; `next()` called twice, in a
condition, handed on or never; a response of the guard's the compile cannot read whole; a `using` or
`await using` declaration before `next`, at the middleware body's scope, whose resource the source
disposes as the middleware returns, after the route has run, where the guard and the host's part
before `next` return ahead of it (declare it within a block that ends before `next`, or release it
where it is no longer needed); a name of the context that the middleware assigns — by `=`, an
operator's `=`, `++`, `--`, a pattern's target or a `for … in` or `for … of` head, not through a
member — in a statement of the guard that a part the host runs reads (the host's parts bind the
name as the context gave it, not as it was assigned), in a statement the host runs before `next`,
or after `next` (the host's part binds the name by a `const`, which the assignment throws at): give
the assigned value a constant of its own, and read that; a run-time `import(…)` or `import.meta`
anywhere in it, a default or a computed key of the context's pattern that the guard or the host
binds among them, where a relative path names another module (import the module beside the other
imports); and what
runs before `next` for each request where the source runs it after a guard — written after a guard
statement of its own middleware, or in a middleware inside one with a guard, a default of the
context's pattern that part binds too where it may throw or have an effect (`{ params: { missing =
JSON.parse('bad') } }`; not one of literals, a function, an import of a value — none of a type alone,
which binds nothing that runs — or a name bound before it, nor an
operation of literals other than a BigInt's and of names the context gives a value of its own — text,
the request — or such an operation defaults: one of a name a BigInt, an object, an import or a
pattern's default may give, `{ params: { missing = 1n, tenant = missing + 1 } }`, is refused, and
`undefined` is the global's only where nothing in the file binds that name: `{ params: { undefined
= 1n, header = +undefined } }` is refused too; a key the pattern computes is made a key as such an
operation's operand is made a primitive, so `{ params: { [KEY]: tenant } }` of an import is refused),
or a pattern within the context's `params` or `request` that takes apart what may be absent, or not
iterable (`{ params: { missing: { id } } }`, `{ params: { slug: [first] } }`), but one of a param
given a default written there of the pattern's kind, `{ params: { slug: [first] = [] } }` — an
object only of its own data, none whose `__proto__` member lends it what it reads, a getter of the
request's or an import's — which the host, running every
envelope's part before `next` ahead of the guards, would run ahead of it, for a request the guard
refuses too: it goes ahead of the guard, or after `await next()`. A guard's
response holds text or nothing: a body it computes — a name, a call — is told apart as the guard
runs — nothing is `null` or what `void 0` answers, whatever the middleware declares of the name
`undefined` (`const undefined = 'local'`) — and one that is neither (a `Blob`, bytes) is thrown
for, as `new Response` throws for text of a status that has no body. The body and the init are
evaluated in the order
`new Response(body, init)` evaluates them: the body, then the init's status and headers as it
writes them; the headers are then made as `Headers` makes them — a value of another type made text
(`'Retry-After': 5` is `'5'`), the whitespace around one trimmed — and a name or a value `Headers`
refuses throws, as it does there. The headers are an object literal of names and values, or a list
of pairs of two written elements; a pair that holds a spread, `[['x-test', ...parts]]`, makes as
many items as its array holds at run time, which `Headers` counts, and is refused with the other
headers the compile cannot list. A shorthand entry, `{ vary }`, names its header by what its
identifier is to JavaScript, an escape in it decoded: `{ \u0076ary }` is the header `vary`, of
the value of `vary`, as the source's `new Response` reads it.

#### What both parts of a route middleware may bind

The authority runs the guard, and the host what stands around each response, so what both read of the
middleware's own is written into each: of an object or a list, each holds a copy of its own, and what
one writes into it the other never sees. Nothing compares the two at run time. So both may read one only
where neither can write it, which the compile tells by how it is read, by a closed rule
(`closed-middleware.ts`). The rule
follows no call and no other name of a value, so it refuses some that nothing writes too.

Both parts may read:

- **a constant of text, of a number, a boolean or `null`**, of literals and the params alone (above);
- **`params`**, a member at a time: `params.id`, `params['id']`, `params[key]`, `const { id } = params`;
  past an `await` too, as a page of Next.js reads its own, `const { id } = await params`,
  `(await params).id`; and the context bound whole, for its `params` read so, `context.params.id`,
  `const { id } = context.params`, but not `const params = context.params`, and for its `request`
  where the host runs;
- **a constant of an object or a list of primitives alone**, as the literal writes it, or each answer of
  `?:`, `??`, `||` or `&&` of such literals, read a member at a time: `flags.beta`, `ROLES[params.section]`,
  `const { plan } = limits`. Its members are neither written nor called, but, of a list, a method of the
  language's that changes nothing and answers an element of it or none of it — `includes`, `indexOf`,
  `join`, `at`, `find`, `some`, `every`, `forEach` — given no function but an arrow written there, of the
  element and its index alone;
- **what a pattern takes of such a literal where it is written**, `const [first, second = first] = [tag]`;
- **a rest of the context's pattern**, a list of text each part makes anew, `tail` of
  `{ params: { slug: [first, ...tail] } }`, read as a list of primitives is. Where one part alone reads
  it, that part may write it.

| What the guard reads, and a header after `next`                                                            |         | Write instead                                                                       |
| ---------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------- |
| `tenant` of `const { tenant } = await params`                                                              | taken   |                                                                                     |
| `ROLES[params.section]` of `const ROLES = { board: 'editor', settings: 'admin' }`                          | taken   |                                                                                     |
| `allowed.includes(role)`, then `allowed.join(', ')`, of `const allowed = ['admin', 'editor']`              | taken   |                                                                                     |
| `policy.cache` of `const policy = params.draft ? { cache: 'no-store' } : { cache: 'max-age=60' }`          | taken   |                                                                                     |
| `underLimit(key, limits)`, `JSON.stringify(scope)`, `{ ...scope }`, `const all = scope`                    | refused | an object made there of its members, `{ max: limits.max, window: limits.window }`   |
| `plan === null`, `!plan` of `const plan = params.draft ? null : { name: 'pro' }`                           | refused | a member of it, `plan?.name === undefined`                                          |
| `requireAccess(params)`, `{ ...params }`, `const { tenant, ...rest } = params`                             | refused | `requireAccess({ tenant: params.tenant })`, `const { section, tenant } = params`    |
| `Object.keys(TITLES)`, `params.section in TITLES`, `'id' in params`                                        | refused | a list of the names, `SECTIONS.includes(params.section)`; `params.id !== undefined` |
| `config.cache.ttl` of `const config = { cache: { ttl: 60 } }`, or `{ board: ['admin', 'editor'] }`         | refused | an object of primitives, `{ cacheTtl: 60 }`; a constant of each list                |
| `label` of `const label = { draft: 'Draft' }[params.mode]`, a table written where it is read               | refused | `const LABELS = { draft: 'Draft' }`, read as `LABELS[params.mode]`                  |
| `for (const role of roles)`, `const [first] = roles`, `[...roles]`, `roles.map(…)`, `roles.forEach(check)` | refused | `roles.some((role) => …)`, `roles[0]`, or the list written in the part that loops   |
| `plan` of `const { plan } = state`, where the guard writes `state.granted`                                 | refused | a constant of each, `const plan = 'free'`                                           |
| `decision.allowed`, which the guard writes, read after `next`                                              | refused | nothing: the host does not have what the guard computes                             |
| `sections` of `({ params: { sections = ['board'] } }, next)`                                               | refused | a default of text, or the list in the body                                          |

A refusal says what the rule found, where, and what to write instead: "A constant both the guard and the
host read (`limits`) holds an object or a list, read otherwise than a member at a time (`await
underLimit(key, limits)`): each part holds a copy of its own, so what one writes into it the other does
not see. Read it a member at a time, declare a constant of each primitive it holds, or keep it in the
part that reads it." It stands at the statement that makes the object, or at the name of the context.

A statement is written whole into each part that reads a name it declares, so two constants of one
statement are held by both: `const state = { granted: false }, label = params.section`, where the guard
writes `state` and the host reads `label`, is refused of `state`. Declare each by a statement of its own.

Known limits:

- **The forms refused above that nothing writes.** An object handed to a function that only reads it or
  tested whole, a copy, a loop and a nested object are refused with those that write it.
- **What is done to a param's value is not read.** It is text, as no route of a catch-all, whose param
  is a list, is under route middleware ([Delivery](#delivery)): `params.slug.push('x')` throws in the
  middleware as it is written and in each part, and no write reaches the param.
- **Two names the context's pattern alone can make**, of which the compile asks nothing, so that a write by
  one part is lost to the other in silence: a second name of the params, `{ params, params: again }`, and a
  default read off an object written there, `{ params: { view = { in: { mode: 'x' } }.in } }`.
- **The language's own objects**, which a member may reach, `params.__proto__.x = 1`: each side writes its
  own. And so of a name kept on the global object, which is each side's own:
  `globalThis.hits = …` in the guard, read after `next`, answers in the host what the host last wrote there.

### Delivery

After every visitor envelope has finished, delivery enforces its private-cache boundary again:
`public`, `s-maxage` and CDN-specific cache fields set by an after part cannot make the response
shared. Browser cache directives, quoted directive values, cookies, status and the streamed body
remain as the envelopes left them. This applies to session pages, plain handlers, gate answers
and a guard response reached by an enclosing envelope. The authority's generation request still
bypasses visitor envelopes and retains the artifact's cache policy.
Shared-view event GET and finite HEAD responses apply the same final private-cache boundary after
their route envelopes. A shared view token does not make request-specific envelope headers or
cookies shareable; the existing event bytes, streaming lifetime and token-only HEAD behavior stay
unchanged.

A route with middleware around it is delivered by the compile's route: the adapter's rewrite sends
each of its requests — of any method, `OPTIONS`, `PUT` and `PATCH` among them, for which the route
has a handler as for every other, and under every spelling of its path the route is served at
(below) — to `/api/reactive-state/deliver/<route>/<params>…` (the route's
name in base64url, then each param a segment), where its envelopes run around the gate's answer for
a shared route, or around the page asked for again for any other — the request's method, headers
and body, a Server Action's among them; not the headers of the hop it came by (RFC 9110 §7.6.1:
`Connection` and each it names, `Keep-Alive`, `Proxy-Connection`, `TE`, `Trailer`,
`Transfer-Encoding`, `Upgrade`), nor `Expect`, `Host` or `Content-Length`, which the platform's
`fetch` makes of the request it sends — Node's refuses one of several of them outright. The page is asked for with `x-reactive-direct` set to the
build's delivery key, which the adapter makes for each build and Next.js compiles into the route
(`config.env`), and which the rewrite's `missing` condition matches whole: no request a visitor
sends reaches such a page past its envelopes. Next.js hands the page that header with the rest, so
the delivery route hands on no answer that holds the key — an application under route middleware
that reflects its request's headers gets a `500` rather than handing the key out: an answer whose
headers or status text hold it is refused before anything of it is sent, and a body is read for it
as it streams, ended at the first byte of it — found across the chunks it comes in — with nothing
of it sent, every other byte sent as it comes. The page is asked with the visitor's
`Accept-Encoding` as it came but for `zstd` — its code reads the header the visitor sent, as it
would asked directly, without the members that name `zstd` or any coding (`*`), and `identity`
where none is left: Node's `fetch` undoes that coding from Node 24.4 on, and an earlier one hands
the body on as it came, which would leave for the visitor still coded and named as of no coding. An
answer in a coding the platform's `fetch` does not undo as it reads is refused,
as no reading sees into it (on Cloudflare, a Worker is sent `gzip, br` whatever the visitor accepts). The key is base64url — letters, digits, `-` and `_` — which neither a URL,
JSON nor HTML escapes: the one spelling of it an application would write. An answer hands on its
headers' names lowercased, whatever case the page wrote them in, and the key has letters of both
cases: a header's name is read for the key lowercased — a header the page named `X-<key>` reaches
the route as `x-<key>` in lower case, and is found — and a header's value and the status text,
which keep their case, are read for the key as it was issued, the one spelling the rewrite's
condition matches: the key in another case is no key.

That reading is a backstop, not a guarantee, and the limit is a known one:
the page's own code sees the key, as it sees every header of its request, and a page or route
handler under route middleware that hands a visitor its request's headers in any other spelling —
encoded, hashed, cut in pieces — hands out a key that takes any delivered route of the build past
its middleware. Next.js's rewrite conditions compare a header with a fixed value, so a key good for
one request alone would take a proxy in front of each delivered route, a hop on every request. An
application under route middleware is to hand no visitor its request's headers, in any form. The
authority's own
request for a generation's
artifact is the one request delivered without them; the artifact is every visitor's, and each
visitor's request of it is delivered in its envelopes again. A request is the authority's only
where the page would be asked with the generation's token: one whose `Connection` names
`x-reactive-generation`, which the page is then asked without, is delivered as a visitor's, in its
envelopes and `private`, the gate asked nothing of the token. An application that puts no
middleware anywhere has no rewrite and no delivery route, and its shared routes are answered at the
edge.

Before it asks for the page of a route of the request's whose middleware has a guard (`guarded`),
the delivery route has the authority run the route's guards for the request's session
(`guardRoute(session, { route, url })`, the params read of the URL by the authority, as the gate
reads them) — for a read as for a write, as the source's guard runs before anything of the page: its
layouts, its metadata, whatever else the page's code does. A guard's refusal, the session's (401),
or a question the authority refuses is the generic `403` (`private, no-store`); a response a guard
answered itself is the answer, whatever the method — no page is asked for, and no Server Action
runs; an authority that cannot answer is a `503`; and only a pass asks for the page. Delivery carries
that successful decision to the page's initial session render, so a request-varying guard is not
asked twice for the same page. The authority signs a bounded decision of the build, its lifetime,
its successful commits, the actual route and params, and the session and user; it is valid for at
most the authority's existing call timeout, and never past the session's expiry. A stale, expired or
mismatched decision runs the guards normally. Direct renders, shared evaluations, later views,
subscriptions and writes always run their guards. Delivery replaces any incoming decision header;
the page accepts it only with the private delivery key, and the raw authority endpoints remain
internal. The decision is not a frame or a browser credential. That is one round trip to the
authority before the page of each such read — of a route whose
middleware has a guard and whose document is the request's, under middleware alone; a read of a
route every visitor shares is its gate's — but one its gate lets through, a prefetch, a view it
found the request's or an artifact of another deployment's, which asks the guards first all the
same — and a route whose middleware has no guard asks nothing.
On a local stack it costs X's project page for Alice 1.4 ms at the median (7.6 → 9.0 ms to the first
byte, 200 requests each, alternating) and more at the tail (10.2 → 21.4 ms at p90): the guards run
in the authority's one queue, behind what else it is doing.
Where a generated envelope's `before` binds its context, it and what is below the envelopes
are handed requests of their own: the body is read once, 4 MiB at most (`413` past it, before any
envelope runs; Next.js takes 1 MB of a Server Action's body by default), and each request is made
of it, so what one envelope reads of the body is whole for the next and for the page. Where every
`before` is argument-free or absent, the original request streams downstream unread, even past
that buffering bound; the argument-free parts still run and their locals reach their after parts. Its headers are its own as well, of a request
of a body or of none: what one envelope sets of them reaches no other, nor the page, which is asked
with the request as it came — as Next.js's own middleware forwards no change to its request.

A write — any request but a `GET` or a `HEAD`, a Server Action and a CORS preflight (`OPTIONS`)
among them — is asked of the route's guards before the page is, wherever the route's middleware
has a guard (`guarded`), shared route or not, as the root rendered refused after it could not undo
what it did: a guard's refusal, the session's (401), or a question the authority refuses is the
generic `403` (`private, no-store`), a response a guard answered itself is the answer, an authority
that cannot answer is a `503`, and only a pass asks for the page. A guard cannot see the method to
exempt one: a preflight to a route with a guard is asked of the guards like any request, and one
that carries no session is refused where the guard needs one. What the delivery route's question
answers is reached by the after parts the source's would reach: none for a refusal or an authority
that could not answer, which the source's guard throws past every `await next()`; for a response a
guard answered itself, those of the middleware around the one whose guard answered it
(`GuardAnswer.by`), whose `next` its `return` answers. So is a shared route's answer from its gate:
the view's evaluation keeps which guard refused it or answered in its place, and the gate says it
(`GateAnswer.by`, `refused`) — a view kept is evaluated again before it is answered with, so a
restart decides it anew — while a view its root refused is answered as a page's 403 is under
middleware, inside every after part. The edge, which runs no envelope, reads none of it.

A route under middleware that renders no reactive root — a page of none, a sign-in page say, or a
route handler (`route.ts`) — is registered all the same (`PlainRouteRegistration`), and delivered
as a route of the request's is: its envelopes run around every request of it, and, where its
middleware has a guard, every request of it, reads included, is asked of the guards first as a
write is, since no render runs them for it. A page asked for again for a visitor — of any route — is
answered `private`, a static page's `s-maxage` and a CDN's own headers dropped: its envelopes ran for
the request, and its guards for the session, so no shared cache may keep it for another visitor.
What the compile cannot deliver so is refused where middleware is around it, never served around
it: a catch-all, a parallel route's slot or an
intercepting route, which no rewrite places; members a page, a layout along it or a route handler
prerenders (`generateStaticParams`: an export of that name the module makes as it runs — a
declaration's, a name of a constant's pattern among them, a list's, or one of a module of the
application's it exports whole, `export const { generateStaticParams } = factory()` behind
`export * from './handlers'` — and no `export declare` of it, which TypeScript erases); and a
metadata file written as code under a guard
(`opengraph-image.tsx`, `icon.tsx`, `sitemap.ts`), including every numbered image form the
Turbopack build serves (`icon10.tsx`, `opengraph-image12.tsx`), which Next.js answers as a route of
its own at a path it names itself. What Next.js serves besides an application's pages and route
handlers is not delivered: its own paths (`/_next/…`), a URL no route matches (the root's not-found, of no route and
no params), and the metadata files — a file, or code under middleware with no guard — which no
envelope is around. An error or a not-found boundary a page renders is in the page's response, and
delivered with it.

The rewrites of routes of a dynamic segment run before Next.js matches its dynamic routes, and are
ordered as Next.js orders those (`getSortedRoutes`): of two delivered routes that match one path,
the more specific one's rewrite is matched first. None takes a path of the compile's own route
(`/api/reactive-state/…`): a rewrite whose pattern could match one is kept off it, its first dynamic
segment opening no such path. A delivered route whose rewrite would take the requests of a more
specific dynamic route with no middleware around it — `/[section]/[id]` under middleware, beside
`/admin/[id]` under none, or beside `pages/admin/[id].tsx` of the Pages Router, which no route
middleware is ever around, its API routes among them — is refused at build, naming both.
The overlap check compares literal static segments with the current SDK delivery matcher's
case-insensitive, non-Unicode semantics. It refuses a delivery rewrite that would take the ordinary
case-sensitive path of a more-specific dynamic route with no route middleware; literal
metacharacters and dynamic parameter spelling retain their meaning.

The page asked for again is given up
as the request is (its `signal`), where the visitor goes away or the authority gives up an artifact
past its deadline; on workerd a request given up ends what it was making anyway, and its `signal`
says so only under `enable_request_signal`.

Delivery rewrites keep the compile's internal namespace out of their matches. The current SDK's
delivery matcher remains case-insensitive when Next.js sets `experimental.caseSensitiveRoutes: true`,
so case-only distinctions do not exempt the compiler's collision guard. The adapter checks those collisions for both values of that option. An `API` prefix that can reach
the internal endpoint remains subject to that guard just as `api` is.

The adapter also checks the actual generated default delivery rewrite against case-distinct
native routes, including routes without middleware and pairs where both routes have middleware
and are delivered. It refuses a static rewrite before files or a dynamic rewrite before native
dynamic routes that would take such a native path. The rewrite's internal namespace exclusions
and filesystem precedence remain in force; static files still precede dynamic delivery rewrites.
Next.js's explicit case-sensitive setting keeps those native dynamic paths distinct, but does not
make the SDK's delivery matcher case-sensitive. Case-only separation of a guarded route from a
free route is unsupported; use paths that remain disjoint under that matcher. Ordinary same-case
route specificity keeps its existing rewrite order.

An application's own rewrite (`next.config`'s `rewrites`, in any phase) that may send a request to a
route under middleware refuses the build as it completes, naming the rewrite and the routes it may
reach: Next.js serves the page a rewrite names as soon as it matches (`check: true`), past the
rewrite that delivers the route, which runs first in its phase — so the page would answer past its
middleware. A destination is read as the router reads one — its dot segments resolved, its escapes
decoded as well, a page or a file the build serves by its name served so in place of a dynamic
route, a page's data (`.rsc`, `.segments/…`) as the page — and one the rule's captures are put in,
by what the rule's pattern lets each hold: a whole segment (`:slug`), whole segments (`:path*`), or
one class of the application's own that holds no `/`, `.`, `%` or `\` (`:id(\d+)`) leaves the path
written before it to rule routes out; a part of a segment (`:name.png`), which may be `..`, climbs a
level, as does a `..` written after it; a value a `has` condition captured, or any other pattern,
may make it any path at all. A redirect is never refused — the browser asks again, through the
delivery — and nor is a rewrite to another origin. The check reads the routing Next.js hands the
adapter (`onBuildComplete`), never the application's `rewrites()` run again. An application with no
route middleware is not checked — where it deploys nowhere, the adapter has no `onBuildComplete` for
Next.js to prepare a build's outputs for — and a development server, which completes no build,
checks nothing.

A rewrite matches the path as it came, while a build of Next.js looks a page — a route of no dynamic
segment — up decoded as well (`getItem`), as the host's runtime does after it (`escapedNameOf`): so
the rewrite of such a route matches each character of its path as written or escaped, a hex digit of
either case (`/%70rojects`, and `/caf%C3%A9`, which a browser sends for `/café`), each slash between
two segments escaped too (`/account%2Fsettings`), and one escaped after the last, which the host's
runtime takes off as both take off one written (`/projects%2F`). A route of a dynamic segment is
matched against the path as it came, by both, and its rewrite matches its static segments as
written: `/%62oards/p1` is no path of `/boards/[projectId]`, but `/[section]/[id]`'s, where the
application has that route. SDK delivery rewrites match regardless of case. Native Next.js may
honor `caseSensitiveRoutes` for dynamic-route rewrites, but that flag does not change the current SDK
matcher or establish end-to-end support for those case-only distinctions. Native page lookup keeps
its own case-sensitive behavior: `/PROJECTS` is delivered with `/projects`'s middleware.

Whatever spelling brought a request, the delivery route asks for the route's own page, and asks
its gate and its guards of the same path: the route's static segments as the route writes them,
each param as the visitor's path spelled it — or, where a rewrite of the application's own brought
the request from another path, as a browser spells one — under the site's base path and in its
trailing-slash form. Next.js looks a page up by its path's own spelling, so the visitor's path asked
for again could be another route's page, which would answer inside this route's middleware past its
own: `/PROJECTS` is `/[section]`'s, and a param spelled otherwise may be another route's static
segment — `/%62oards/p1` of `/[section]/[id]` is that route's page as written, while `/boards/p1`
is `/boards/[projectId]`'s. The page sees that path as its URL — a route handler's `request.url`,
and `usePathname()` as the server renders it — while `usePathname()` in the browser reads the
address bar: a page that renders its path, asked for as `/PROJECTS`, renders `/projects` on the
server and `/PROJECTS` in the browser, which React reports as a hydration mismatch. Its query is
the visitor's as the visitor wrote it — each component as it came, in its order — but the delivery
route's own param a platform writes into it (`nxtPpath`, `nxtIpath`, however escaped): none of it
decoded and written again, which would hand a page that checks a signature over its query
(`request.url`) another query than the one signed. A visitor asking for the delivery route by its own path
(`/api/reactive-state/deliver/…`) is answered 404 — such a request names any route and params it
likes, and their page may be another route's — as is a request of a param no path spells (`..`,
which the URL parser takes for a step of the path).

## The protocol

### Rendering a root

A page renders a root — `<Project projectId="p1" filter="all" />` — and the root entry asks the
authority to render it: `render(session, { component, props, build })`. A request of the wrong shape
is 400 `INVALID_ROOT`, a component the authority does not run 404 `UNKNOWN_COMPONENT`, and a root of
another build 409 `BUILD_MISMATCH`. Otherwise, in its one queue — one snapshot, and one round trip
however deep the tree — the authority evaluates the root's program and, in turn, every reactive
component its tree renders, each an instance of its program rendered with the JSON props and the
children it was given, and each dynamic site its parts show:

- a component that refuses the session (`forbidden()`, 403) renders as nothing in its place, and
  nothing it was handed is evaluated; the
  root's own refusal answers the status `forbidden`, with an empty tree;
- a refusal of the session itself (401), anywhere, answers `unauthenticated`, with an empty tree; so
  does a request of no session;
- anything else a component throws is a fault, and the render fails;
- more than 2000 components in one render, or components that render components more than 64 deep,
  is a fault.

A memoized or shared child retains its deepest descendant relative to itself. Reusing it at another
position checks that depth against the same limit as a cold render.

The answer is `{ status, tree, frame }`. The tree is data (`Rendered` in `./program`): elements,
module references, fragments under the key the element that rendered a component gave it, and, for a
component with state, its client part — the props its Client Component reads, each state's source,
and its slots, rendered, and, for a part with dynamic sites, its instance and each site it shows,
with the inputs it was rendered for and its content. A state's source is
`{ field, binding?, set? }` for a persistent state — the binding and the registered `set` where the
component has a setter for it — or `{ value }` for a local state the authority started.

A page renders a root again for what it shows of it: `view(session, { subscription, view })`. The
authority checks the session (401) and the subscription — signed by it, for this session (403
otherwise), for this build (409 `BUILD_MISMATCH`) — takes the root, its props, the build and the
view from it, and renders the root as above, for that view with the request's over it: each part
the request names shows the sites it names, the others as the subscription names them, or at first
([Dynamic sites](#dynamic-sites); 400 `INVALID_VIEW` for a site, inputs or kinds the part does not
take). An input a site's inputs leave out — a state the page still follows — is rendered of the
value the authority renders of that state now, and the frame's view holds that value; the
subscription leaves it out as the request did. A part the request names shows too each site it
names not whose conditions hold of the values of the states the page set — those it sends under
`$set` (an object of values, or 400 `INVALID_VIEW`; a value of what is no local state of the part
now, or of another kind than its first value, is taken for followed, and stands over a site's), and
those the sites it names carry — and of the authority's own values for the rest. A part the request names without `$set` —
a part no longer rendered, one holding a set value JSON carries not, a request past what it
carries, a view of before it — shows the sites it names alone. The answer is a render's, whose
subscription is one for that view, which the page follows from then.

A component's rendering is kept in the authority's memo, under its component, its props, the user
and the build, with what it and every component it rendered read: no field's value and no binding,
which are read and signed for each render, so one user's sessions share it. A render that meets a
memoized component evaluates neither it nor anything it renders. A commit lets go of every entry
whose reads it changed; a refusal is kept with what was read before it, and a fault never; the memo
keeps 10,000 renderings, letting the least recently used go first, and none longer than 30 s, as a
component may read what no commit says the change of — the clock, another service it asks — which it
reads again at least that often.

A render asked to defer leaves a component directly inside `<Suspense>` for the same call's
second step unless its session memo or the shared-child cache already holds a ready rendering.
A new or invalidated shared child, including the probe that may discover it is private, is not
evaluated before the initial answer and its fallback. A ready shared child remains immediate for
another session. Both steps keep the same queue turn and revision; the second step uses the
original authority call and adds no round trip.
Shared-child rendering digests retain the observable enumeration order of carried props, including
nested records. Their hashing reads normalized own data without inherited serialization or traversal
hooks. Canonical props, child, database and token identities keep their existing ordering.

What a render read is each statement's read of the application's tables, by its table and `where`
— the key columns it names (`k_<column>`), or none, the table whole — the row each state binds
among them. A commit, of what a store's log tells or of a bound write, carries each row it changed
as it was before and after: it changes what a render read where it changed a row a read's `where`
names before the commit or after it — one that leaves the answer, one that joins it, one that
changes in it — or a table a read read whole.

### The frame

| Field          | What                                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rootKey`      | A digest of the root's component and props, a keyed digest of the session, and the build.                                                                                      |
| `revision`     | The revision the render read.                                                                                                                                                  |
| `buildId`      | The build the authority runs.                                                                                                                                                  |
| `fields`       | Every bound column's value, by `table:id:field`; a missing row's column holds its default.                                                                                     |
| `operations`   | The session's newest writes to fields committed at or before `revision`, 256 at most.                                                                                          |
| `digest`       | A digest of the status, the tree and the values: what the page shows.                                                                                                          |
| `subscription` | The signed token the page's event stream follows the root by, a visitor of none's too; empty where the root renders unauthenticated, or a visitor of none's would be too long. |
| `view`         | The inputs of each site the render shows, by the part's instance and the site's id.                                                                                            |
| `deferred`     | Set where parts are still to come: a part's frame completes it.                                                                                                                |
| `shell`        | Of a shell (`A shell`): the view's key, which the frame of a visitor's session completes.                                                                                      |

A page adopts a frame whole, with the tree it came with: the tree and the values it was rendered
from are never shown apart.

### Bindings and subscriptions

A binding is a token the authority signs — HMAC-SHA-256, with a secret it makes on its database's
first open and keeps there — and hands the page in the tree, one for each persistent state with a
setter. It fixes the target, never the permission. Its claims are the session, as a keyed digest of
its id — never the id, which is the `HttpOnly` cookie — the user, the build, the root (its component
and props), the path from the root to the component, the state's key, the table, the record, the
field, and an expiry a day on. Each step of the path names a component by its key, the region of
its parent it stands in — its tree, a slot, a site's content — and its rank among its parent's
components of that component and key there; a site, by its id and the inputs it was rendered for.
The writing component's step names the digest of its props too, its children apart: its parents
are found by their place, and rendered with the props they have now. A subscription is signed
alike: the session, the build, the root, the view — the selected inputs of explicitly requested parts, including an empty selection equal to its initial sites, and parts that show
otherwise than at first — and the digest and revision of the render it was issued with. A token
longer than 4096 characters is refused unread, and one the authority would sign longer is refused
for good, 413 `TOO_LARGE`, never sent again: a root is rendered with short props, a page asks for a
view of 2048 bytes in UTF-8 at most, and a subscription carries in base64 explicitly requested parts, including empty selections, and parts that show
otherwise than at first. Signed subscription replay preserves a requested empty child list; implicit initial branches retain their existing validation and refusal boundaries.

### Following a root

Each authority admits at most 256 live streams at once. Visitors of none hold 128 of them at most;
the other 128 are kept for streams of a session, which take as well whatever places the visitors
leave. A stream is a session's where its subscription is one the authority signed for a session,
read of the token alone before its render checks whose it is and whether it lasts; any other — a
visitor of none's, one tampered with — takes a visitor's place. No subscription is bounded on its
own: a visitor of none's is signed for no session, the same for every visitor of none who rendered
the root at one revision, so a public page's visitors share one, and a bound of it would bound how
many of them follow the page. Streams still opening count against these limits before the
authority checks or renders their subscriptions. Once one is full, it refuses another stream with
503 `TOO_MANY_LIVE_STREAMS`; the client may retry after a stream closes or an opening fails. An
opening that disconnects keeps its place until its in-flight authority work ends, and a stream
keeps its own until it ends: a visitor of none's, a day on at the latest. The authority knows no
visitor's address — only the application's server reaches it — so it counts nothing by one.

Each `LiveRoot` follows its root over server-sent events, through the application's route. The
authority checks the session (401) and the subscription — signed by it, for this session (403
otherwise), for this build (409 `BUILD_MISMATCH`) — and renders the root, for the view the
subscription names, before the stream opens, so that a refusal is answered as one. Every render of
the stream is for that view: a site the page closed is followed no more once the page follows the
subscription of a view without it. Then the stream:

- says `: open` at once, a comment, so that what stands between the authority and the browser — the
  route, a Function, the edge — starts streaming rather than hold the headers back for the first
  event;
- sends `frame` at once where the render shows something other than what the subscription was issued
  for — at the revision the page shows, where no commit came since and only what nothing notes
  changed, as of a view the authority kept for the reader ([Personal views](#personal-views));
- on each commit that changed what the root's last render read — or that came while a render was
  under way, which may not show it — renders the root again, and sends `frame` where its digest
  changed: `data: {"frame":{"digest":"…","revision":42}}`, the revision and the render's digest,
  for the page to render the root again itself: at a newer revision than the frame it shows, or at
  that frame's own where the digest is another than the frame's — what it would not ask for
  otherwise. A page of an older build reads the revision alone. Commits that land while a render is
  under way, or while a slow client has yet to take what was written, come as one more render, not
  one each;
- sends `revoked`, with the refusal's code and message, where a render is refused the session (401)
  or the subscription (403), and ends; any other failure — a fault of the application's code too —
  ends the stream without it, and the browser opens another;
- renders the root once more at the session's expiry, which no commit announces, and ends;
- says `: heartbeat` every 15 s — on Cloudflare, once 15 s pass with nothing said;
- of a session of the application's own, says `notice` of each view of its user's the authority
  keeps whose evaluation changed what is kept of it, of any root of the user's, this stream's own
  too ([Personal views](#personal-views)):
  `data: {"notice":{"life":"…","seq":8,"changed":3,"revision":42,"rootKey":"…","digest":"…"}}` —
  the id of the user's count of notices, the count of every notice, the count of those a page calls
  `forget` for (a view whose digest or status changed; not one let go of, `''`, nor one kept again
  after it), the database's revision as it was told, the key of the root's frames for this
  stream's session (`Frame.rootKey`), and the view's digest, `''` where the view was let go of —
  and, after its opening and its first `frame`, a bare one, of the first four alone, which says the
  user's last counts, the ones the page reads the counts its frames carry against (`Frame.count`,
  below). Its `frame` events carry no count: the stream's notices say it. A notice that comes while
  a slow client has
  yet to take what was written is dropped, and a bare one owed in its place, of the last dropped:
  the first thing the stream says after, before a frame, a heartbeat or anything else, and said as
  soon as the client took what it was sent — on Cloudflare, but where a render of the root is under
  way as the reader takes it: then as that render settles, before its frame, the render bounded by
  the evaluation's timeout (`timeoutMs`, five seconds unless given) once its turn in the authority's
  queue comes. On Cloudflare a pull is the one word the stream has of the reader taking what it was
  sent, and one kept waiting hears none, so a notice said outside the pull ends it, as a frame
  does: the stream pulls again as the reader takes the notice, and that pull says what is owed; a
  pull under way in a render cannot begin again until the render settles. A
  stream says no notice once its session lasts no more — ended by the application's server, or past
  its `expires` — named, owed or other: what is owed is let go of, and the stream goes on to
  `revoked`, or `renew`, as it would; and none to a session it could not verify, whose notice it
  owes its reader as a bare one, paid at the next occasion its session is read to last. Both hosts
  say the same text. A page reads it (below); an older page has no listener for `notice`, which
  its `EventSource` passes over, and an older authority sends none. A demo session's stream and a
  visitor of none's say none.

A root the session has lost access to arrives as a `frame` like any other — its render's status is
`forbidden` — and the stream goes on, so that access given back renders it again: only the session's
end sends `revoked`. Such a stream says the notices of its user's views as any other: none of them
tells anything of that root's content.

A page reads a `notice` (`Page.noticed`, `runtime/notices.ts`) of the session it shows alone — a
stream of a session it shows no more says nothing to it — and one well formed alone: texts of 128
characters at most, the life and a root's key not empty, counts and revisions safe integers of none
or more, a root's key and a digest both or neither; it passes over anything else. One that says no
`changed` — an older authority's — it reads as one past any the page holds: as it read every
notice before the count said it. Of a view that
changed, it raises that root's floor, by its key: a frame of it under the revision told, or of that
revision and another digest, is a copy from before the change (`Page.outdated`), and shows nothing
at once, whatever revision the page shows — a frame a link's prefetch carried, a render the page
kept, a route the router kept, gone back to, or shown again from a hidden `<Activity>` — the root
rendered again first ([Prefetchable roots](#prefetchable-roots)). A notice of the digest `''` — the
authority keeps no view of the root any more, whatever let it go — raises it as any other: a frame
of that revision, or under it, is outdated, and stays so until a notice of that root says a digest.
The authority tells the first keep of the root after it — a link prefetched again, the one render
that puts the root back under its marks — as a notice of the kept view's digest, at the revision
then: that notice sets the floor to it and calls nothing, as it is the root kept again, no change,
and the copy that prefetch made shows at once, while one older, or of another digest there, does
not. A catch-up's answer settles nothing: a render of the view the page shows, which the authority
keeps nothing of — and whose digest, of the page's own sites, no prefetched copy may match. Of a
floor of `''` told while a catch-up was asked, its first answer, of that revision or under it, is
outdated by it, and the root is asked once more (above), whose answer is shown. What a catch-up
asked after every notice that outdates it answered is the freshest the page can have of the root,
whatever its floor says: the root shows it, and asks nothing more of it — as its route is shown
again, as its boundary shows it again after it waited — until a later notice of the root, or one
that says the page missed some: a floor of every root raised after it was asked, or a count its
streams said after it was asked from which on the page read every notice, which an answer of a
count under it was made before — a bare notice of views let go of and roots kept again alone too,
which raises no floor (`Page.caughtUpAt`, `Page.behind`, `FrameCounts.unreadSince`); such a notice
also lets go of the answered catch-ups no root took, which are asked anew. An answer of a count at
or past it is asked for no more. That is a fact of the frame the
root shows, not of the floor: a copy a link's prefetch made, of whatever revision and digest, waits
all the same. It keeps the floors of 256 roots, those told longest ago let go of into a floor of
every root. It keeps the newest counts it read, and the life of them, which the authority begins
anew as it starts, or for a user whose count it let go of. Before any stream says one, the frames
the page is given seed them: a frame answered to a session of the application's own carries its
user's counts as they were made (`Frame.count`, [Personal views](#personal-views)), and the lowest
of them is the page's — the oldest of what it holds decides what it may have missed — and of
frames of two lives, a count no stream's matches. Its first bare notice it only takes where its
frames carried none — a demo session's, a visitor's of none, an older authority's — or where it
says the same count: a stream's opening raises nothing then. One past that seed, a later bare one
past the page's count — in place of notices a slow stream dropped — or any notice of another life,
named or bare, says it missed notices it cannot name: of another life, or past the page's count of
those it calls for (`changed`), it raises the floor of every root to its revision, strictly — a
frame of that very revision shows — and has the page call `forget` (below); past its count of
every notice alone, it calls nothing and raises no floor, as the page would have called nothing for
what it missed had it read it: views let go of, and roots kept again. A named notice is judged by
the counts too, where it and the page's count both say `changed`: of `changed` unmoved, it calls
nothing — a view let go of, a root kept again; of one past the page's count and one past its
`changed`, of a digest, it is its own root's change, owed a call whatever that root's floor was — a
`''` read before, its root kept again since unread, among them; of `changed` moved otherwise — past
a gap of `seq`, or by a notice of no change, as streams say their notices in no order — a change of
a root the page cannot name was skipped, and it is read as a bare one past the page's `changed`:
every root's floor, and the call. A notice that says no `changed`, an older authority's, is judged
as before the counts said it, by its root's `''` floor. A notice past a gap of `seq`, named or bare,
stands in for notices the page never read (below). Either way, from then on,
a frame of a count under the one from which on the page read every notice of its life — the first
its streams said, or that of such a bare notice — or of a life none of its streams said, was made
before notices the page never read — a copy a link's prefetch made before its first stream opened,
or before a slow stream's drop, of the deployment's cache or the browser's: it is outdated, as a
frame under a floor is, and waits for the root rendered again (`runtime/frame-counts.ts`). A frame
of no count is outdated by the floors alone, as before; one malformed — a life empty or past 128
characters, either count no safe integer of none or more, or none of `changed` — is of no count. A
notice it read already, as
each of its streams says it, it reads once. A root's floor keeps the life and count of the notice
that raised it: of the same revision, a later count of its life, or a notice of another life, the
page's now, replaces it; the same notice another stream says, or an earlier one, changes nothing —
whichever stream's word comes first, a bare notice of the count among them, which moves the page's
count past a named one it has yet to read. As it shows another session, it counts that user's
notices anew. Notices move nothing of the roots it shows, nor the newest revision it knows of.

A return is one decision. As a route the router kept in a hidden `<Activity>` is shown again — the
root's layout effects run again — a root whose frame is behind (`Page.behind`) asks its catch-up:
once, and once more where a notice read while it asked outdates the first answer, within the same
five seconds; and shows what that came to — the answer, the second answer, or the frame it had. It
asks nothing more because of that return, whatever notices came meanwhile: what comes after is the
root's own stream's to set right, open again as the root shows, as of any root on the page. What
tells a return from any other run of the effects is explicit (`root-return.ts`): the first run is
the mount's, whose wait was its own one decision (`insteadOf`); the run that ends a return's own
wait, as the boundary around the root shows it again, is that return's; and a run within the
synchronous run of a cleanup is StrictMode's, which in development runs a mount's effects twice;
only a run after the route was hidden, its cleanup outlasting the run it came in, is a return. A
route hidden and shown again after it is a new return. If a catch-up finishes while its route
is hidden, the next reveal checks for notices that outdated its frame after the request settled.
Notices received while the request was pending count toward that return's existing decision.

A new notice of a view the authority keeps, of its digest, past the page's count of those it
calls for (`changed`), or one that says the page missed one it would call for (above), has the
page call the compile's `forget` Server Function, of a build of `prefetchCache: 'remote'`,
whatever roots it keeps, as `expire` is ([Roots kept in the deployment's
cache](#roots-kept-in-the-deployments-cache)): a second after the first of a spell, and ten seconds
at least after the last call began, notices meanwhile folded into it and putting nothing off; one
call at a time, a notice during one called for after it, and still ten seconds at least after it
began — what comes due during a call waits for its end, and at most one timer is armed at a time;
for no root the page shows now, whose own stream sets it right, though its floor rises all the same;
nothing while the document is not visible, and once as it is shown again, at once but for the ten
seconds; nothing once the store is revoked, or of another build than the authority's. A call that
fails is tried again at the ten seconds, twice at most, and then left. The numbers are in one object
(`NOTICE_CALLS`). A notice of the digest
`''` calls nothing: told of each view the authority's bounds let go of, routinely, it would have a
page of more kept roots among its visible links than the bounds hold call on and on — each call has
every visible link prefetched again, each prefetch keeps a view, and the bounds let another go — so
a copy of such a root is held back by its floor alone, at a round trip's cost on a navigation there.
Nor does the notice of such a root kept again: a call would have every visible link prefetched
again, where that notice is there for the copy the prefetch made already to show. The authority
counts neither among those a page calls for, so a page tells them by `changed` alone — one that
never read the `''` before the root kept again calls nothing for it either, a page that missed
either calls nothing for the miss, and a change of a root the page read `''` of is called for as
any (above). A page of a build of a prefetch cache that is private has no
`forget`, and calls nothing; its floors rise all the same — and in such a build no render asks for a
view the authority keeps, so none is told of.

### Writing a field

A persistent state's setter writes through `update(session, operation)`, the operation
`{ binding, operationId, updaterId, value?, captures? }`: a `set` carries its value — `false`, `0`
and `''` too — and an `apply` none, at most the values its call captured. A write of the wrong shape
is 400 `INVALID_OPERATION`, text longer than any column holds 422 `INVALID_VALUE`, and captures over
4 KiB 413 `TOO_LARGE`, before anything is rendered for it. The complete capture object is measured before canonicalization or normalization, counting sparse array holes and repeated references against the same serialized UTF-16 character budget. Then the authority, in its queue:

1. checks the session (401 `UNAUTHENTICATED`);
2. checks the binding: signed by it for this session and its user, unexpired (403 `FORBIDDEN`
   otherwise), of this build (409 `BUILD_MISMATCH`);
3. checks the update: one the component whose state it is registered for that state (400
   `UNKNOWN_UPDATER`), sent what it takes (400 `INVALID_OPERATION`);
4. replays the binding's path: the root, evaluated again with the props the binding names, then each
   component along the path — the memo's rendering of it where there is one, that component alone
   evaluated where there is not, or where what the memo holds read a store's table, which is as
   fresh as the logs' committed reads and may pass a membership that has ended: of the writing
   component, always; of those above it, unless what the logs hold past those reads, read in this
   turn once the path is walked, changed nothing it read, and it read nothing a log does not tell of
   — each found again where
   its parent renders it now, by its
   component, its key, its region and its rank, inside a site by the site's content rendered for the
   inputs the binding names, where its guard, evaluated again with them, still holds, and the writing
   component by its props' digest too. A component along
   it that refuses the session refuses the write (403), its parents' conditions with it. One no
   longer rendered there, a state that binds another field now, or a key no longer written, leaves
   the write nothing to write to;
5. answers a resend: an operation id this session used before answers its first receipt, marked
   `deduplicated`, where its fingerprint — the binding's claims, the update, the value or the
   captures — is the same, and 409 `OPERATION_REUSED` where it is not. The replay comes first, so a
   receipt is no way around a revocation;
6. refuses a write with nothing to write to (409 `TARGET_CHANGED`), or whose row is gone (404
   `NOT_FOUND`): a field write never makes a row;
7. computes the value — the `set`'s, or what the `apply` makes of the column's current value and the
   captures (422 `INVALID_VALUE` where it throws) — and checks it against the column: its type, a
   text's length and well-formedness, an integer's range, the labels the schema lists (422
   `INVALID_VALUE`); and writes the row through the application's connection, of the condition
   that named it, whose constraints are the database's (409 `UNIQUE_VIOLATION` of a key another
   row holds) ([Binding a row](#binding-a-row));
8. commits the revision and the operation's receipt, with what the row's readers read of it. A
   value equal to the column's writes nothing to the row, and commits the receipt.

The answer is `{ operationId, committedRevision, deduplicated }`.

### Running a server operation

Argument wrappers select one enumerable own data tag, json or form, and capture its value once before validation. Form entry arrays and their two-string tuples require own data slots at every index, without inherited index getters, accessors or iterator dispatch. Sparse or accessor-backed form data refuses as an invalid operation before argument construction.

Every operation argument array index must be an own data entry. Holes, inherited entries and indexed accessors refuse before reading an argument; a present JSON argument may still contain carried array holes, which normalize to null. Nonenumerable own argument indices retain native JSON behavior.

`operate(session, { module, name, args, operationId, build, prepared? })` runs an export of a registered
`'use server'` module (404 `UNKNOWN_OPERATION` otherwise; 409 `BUILD_MISMATCH` for another build) as
the session's user, once however often it is sent under one operation id: a resend answers the first
one's receipt, or its refusal again, and another call under that id is 409 `OPERATION_REUSED`. Each
argument crosses as `{ json }`, or as `{ form: [[name, text], …] }`, which the authority makes a
`FormData` of again; 64 arguments, 64 entries and 16 KiB a form, and 262,144 characters of arguments
as JSON, at most (413 `TOO_LARGE`), checked alike on either host. The complete argument list is
measured before normalizing its JSON, counting sparse array holes as `null` and escaped text in
UTF-16 characters; repeated arguments share the same total budget. The host's copy of the arguments,
of a view and of an update's captures is bounded by the same limits, counting a shared object at
each place it stands, and is refused past them before the authority is called.

Every copy made of a value on its way to the authority — those three, the props a root is rendered
with, and what the browser's store and the React binding copy of an update's captures, a site's
inputs and a set state — is also within the JSON one request carries. The copy counts the JSON it
comes to as it goes, from below: a string or a key by its length and its quotes, an array by its
brackets and its commas, an object by its braces and a comma for each of its properties but the
first, any other value as one character, where it stands and every time it stands there. It refuses
with a `TypeError` once the count is past 1,048,576, as many as the authority reads bytes of one
request, before the value at that place is read or copied: an array's length is counted before any
element of it is read, and an object's properties once its names are listed, before anything else
of it is read. A property that holds `undefined` is left out of the copy and is counted all the
same, as the comma a property that is written is counted as, since the copy reads it at every place
its object stands; so a value is refused where its JSON and the properties it leaves out together
pass the bound. A value within it is copied as it was, a shared object in it a copy at each place.
An operation's arguments are counted in one budget, the bytes of its forms with them: sixty-four
forms of 16 KiB each are refused at the last, before the session is read or the authority called.

The call may carry `prepared`, what the application's own server prepared for the operation
(`prepareOperation`; [Preparing an operation on the application's
server](#preparing-an-operation-on-the-applications-server)): JSON the operation reads with
`prepared()`, copied as JSON carries it. A value that is no JSON is 400 `INVALID_OPERATION`, and one
past 4096 bytes of UTF-8 is 413 `TOO_LARGE`; `null` is a value, and an absent field is none. It
comes from the application's server only, and is never kept: no part of what one operation id names
(a resend under another preparation is answered the first receipt), nor of the receipt.

The operation reads and writes the application's tables — those `followDrizzle` follows — with
its own Drizzle, and what it writes as one is its Drizzle's — a transaction in PostgreSQL
(`orm.transaction`), a batch in D1 (`orm.batch([...])`), which runs no statement of a
transaction: `db` has no transaction of the authority's, nor any write. The operation's reads are noted nowhere — nothing
renders an operation again — and the page shows what it changed because `operate` renders the
route again once it has run.

Its statements are its own, which no transaction of the authority's holds, and which may land
though its answer is lost. So before the first statement that may write one goes, the authority
makes the operation's record, and a resend of it never runs it again. In a Durable Object, the
object's output gate holds the statement until that record is durable, as it holds every message
the object sends after a write of its storage. A statement reads alone, and is told of not, where
its text says so. In PostgreSQL, that is one whose every statement begins with `SELECT`, `VALUES`,
`TABLE`, `SHOW` or `WITH` — past the parentheses that open `(SELECT …) UNION (SELECT …)` — and
holds no `INSERT`, `UPDATE`, `DELETE`, `MERGE` or `INTO`, nor a `FOR` of rows locked (`FOR UPDATE`,
`FOR SHARE`, `FOR KEY SHARE`), though it may hold that of `substring(x FROM 1 FOR 3)`, read alike
whichever way the session reads `\` in a string; a lone `ROLLBACK` or `ABORT` writes nothing
either. In D1, it is one statement that names no `pragma_` function and begins with `SELECT`, or
with `VALUES` or `WITH` and holds no word of a write; `exec`, which D1 sends line by line, each line
a query of its own, reads alone where each line does. Any other statement may write, and so may
what runs no text of its own, such as the raw protocol. A PGlite SQL template is classified by
its expanded text and bindings. A transaction control statement with bind values fails before it
can commit or roll back the transaction.

A PostgreSQL read that calls an application function declared `VOLATILE` may write. Declare
a wrapper that writes through another function `VOLATILE` as well. The client reads the declared
names from its own connection once per schema generation. For an application-defined aggregate,
it checks the declared volatility of the functions that accumulate, combine, serialize and finalize
its state, including those used for moving windows. PostgreSQL can also invoke a function
of one composite argument through field notation. The client checks dotted identifiers against
the same catalog, even when they could name ordinary columns. Until that lookup returns, and on
checked-out connections and inside transactions, either notation may write. The connection can
see functions outside the cached catalog. Even a read-only transaction containing `count(*)` or
`now()` therefore leaves a possible write once it commits. If the operation then calls `forbidden()`,
the caller receives 500 `OPERATION_FAILED`. A transaction that only reads `SELECT CURRENT_TIMESTAMP`
calls no function and preserves the 403 `FORBIDDEN` result. The classifier reads
the submitted SQL. It cannot see a function invoked inside a view, operator, cast, rule or trigger.
In an operation that relies on write tracking across retries, call the writing function explicitly
or send the data modification itself.

For example, an application that supplies a custom enum conversion can expose it through an
application-owned `display_status(task_status)` function. Declare the entry point `VOLATILE` if it may
write. A PGlite operation then names the function in its SQL template, so the client can record
the possible write before sending the statement.

```ts
const result = await orm.$client.sql`SELECT display_status(${status}::task_status) AS label`;
```

The catalog lookup covers application-owned routines. PostgreSQL built-ins and routines that
belong to an installed extension are excluded. If an extension routine changes application data,
expose that call through an application-owned `VOLATILE` function and call the wrapper directly
from the operation so its possible write is recorded.

Run migrations that add a writing function or change a function to `VOLATILE` before starting
the authority that serves operations using it. A running authority keeps the previous names until
its change-log reader observes the schema change. An operation that calls a newly added writer in
that interval can be classified as a read, and a retry after a lost response can repeat its write.

**The queue.** An operation runs apart from the authority's one queue: every table of the
application is its own (`followDrizzle`'s, a `reactiveDb` application's), or it has none (an
application of no `@/db`), so the authority holds no record the operation could write, and awaiting
the application's own database holds nothing a page's render needs. An operation enters the queue
twice. First, to resolve the session and read its record by the operation id: a kept outcome is
answered as a resend is, and a run of the same session and id that is under way is waited for
apart from the queue, after which the record is read again; otherwise the id is reserved and the
call leaves the queue. A session can run 16 operations at once and an authority 64. A new call
above either limit receives 429 `TOO_MANY_OPERATIONS`. An admitted call runs with its time
(`timeoutMs`), its statements told to the authority as they go, and its record made before the
first that may write. Last, it enters the queue again to keep the outcome. An asserted session
keeps it whatever became of its assertion,
which may be asserted anew with the same id (a key ended meanwhile had its receipts deleted, and
one kept after is swept as any is). A demo session keeps it while its row exists, expired or not;
logout and the next demo sign-in's cleanup of expired rows both remove it. Once the row is gone,
a pending operation's next statement that may write is refused (401 `UNAUTHENTICATED`), and its
outcome is no longer stored. Ending an asserted session's key also refuses later writes. An
assertion expiring during an admitted operation lets the operation finish.

A field update under the id of a run under way waits for the run's answer. If the run kept a
record, the update is refused (409 `OPERATION_REUSED`). If the run left no record, a field update
can use the id once the body settles. The operation holds its id and its capacity until both the
authority's call and the application's returned promise have settled. A deadline can answer the
call while the body is still running. A resend can read a kept receipt. Without one, a resend or
field update under that id receives 429 `TOO_MANY_OPERATIONS`. A body that never settles continues
to occupy a place. The Next.js stub reports an initial 429 as a refusal. After an attempt with
an unknown outcome, it retries a busy response under the same id within the remaining retry budget.

`close()` starts no new run. A caller can still read a kept record while the authority waits for
the queue and each admitted call's outcome, bounded by its deadline. A render is answered meanwhile, and reads the database as it is. A PGlite has one
session: its `transaction()` (Drizzle's `orm.transaction`) takes a lock, so a render's read, and
the log's, wait for it and never read what it has not committed. A transaction opened by a
statement of its own (`BEGIN` through `execute` or `query`) holds no lock, and a render's reads or
the log's, which run beside the queue as they did before, run inside it and read its uncommitted
rows: on a PGlite open a transaction with `transaction()`, never with a statement. A pool's
connections and D1 share no session, so neither has this.

Once a statement may have landed, what the operation throws is no refusal: it is a failure (500
`OPERATION_FAILED`), and a fault — its time run out, the storage — leaves it unsettled (500
`OPERATION_UNSETTLED`), each kept for a resend. A statement the database refused whole wrote
nothing, and leaves the answer as it was. In PostgreSQL that is an error of an SQLSTATE of a
statement refused — of the classes `0A`, `21`, `22`, `23`, `25`, `40`, `42` and `P0`, but not
`40003`, whose completion is unknown — of a text of one statement that is no `CALL` or `DO`, which
may `COMMIT` before it raises. D1 answers no SQLSTATE; there it is an error that names
`SQLITE_CONSTRAINT`, `SQLITE_ERROR`, `SQLITE_MISMATCH`, `SQLITE_RANGE`, `SQLITE_TOOBIG`,
`SQLITE_AUTH` or `D1_TYPE_ERROR`, of one statement or of a batch, which D1 runs as one transaction.
Any other error — a connection lost, D1's own `internal error` — may have written; so may an `exec`
of several lines or statements, whatever it answers, and a statement of `OR FAIL`, which keeps the
rows it wrote before the one that failed. A table or a trigger that resolves a conflict by `FAIL` is
not seen: keep to SQLite's own `ABORT`. In a transaction of the application's — PGlite's
`transaction`, or a `pg` pool's connection, from `BEGIN` to `COMMIT` — what a statement writes lands
as the transaction commits: its writes end as the transaction does, landed as its `COMMIT` answers,
and nothing where it rolls back or PostgreSQL refuses the commit. So an operation whose code threw
and rolled its transaction back is refused as before. On a checked-out pool connection a single
`COMMIT` or `END`, including a trailing semicolon, settles that transaction's writes. A single
`ROLLBACK` or `ABORT` discards them. With `AND CHAIN`, writes sent next belong to the new
transaction. If PostgreSQL rejects the chained commit and returns to idle, subsequent statements
run in autocommit. Writes already queued behind that failed boundary have an uncertain outcome.
An end inside a multi-statement query can leave the earlier writes' outcome unknown.

A D1 statement whose answer shows it wrote no row wrote nothing of the application's, and leaves the
answer as it was: a conditional `UPDATE … WHERE` that matched no row, then `refuse(…)`, is still a
refusal. The answer shows it by the `meta` of a `run` or an `all`, of each result of a batch, that
says `changes` 0, `rows_written` 0 and `changed_db` false, of an `INSERT`, `UPDATE`, `DELETE` or
`REPLACE` (after a `WITH` clause too) that names no `pragma_` function, which may write uncounted,
in a database whose triggers, views and virtual tables (`fts5(…, content='…')`) name none either. A
batch may hold statements that read alone beside those, which write nothing — a `SELECT` of a
permission beside the conditional `UPDATE` it guards, as `orm.batch([...])` sends them: it wrote no
row where D1 answered a result of each of its statements, a read's too, and each says the same, so
`forbidden()` after it is still the application's refusal. A batch that holds any other statement —
a `CREATE`, a `PRAGMA`, a read that names a `pragma_` function, a text of several statements, one
the binding did not see — may have written, whatever D1 answers, and so may one that D1 answered
fewer results of than it holds statements. Miniflare's D1 and the file in D1's shape answer a read's
counts of the read's own: `changes` is what SQLite's `total_changes()` moved by, which a read moves
not, though its `changes()` still holds the last write's, and `rows_written` is 0 of a read that
sorts through a transient table too. Cloudflare's reference of D1's HTTP API says of a result's
`changes` that it is "as provided by SQLite’s `sqlite3_total_changes()`" (its page of the Workers
binding's result, only "the number of changes made to the database"); a D1 that answered a read
otherwise — the count of the write before it, the rows of a transient table — would leave such a
batch a failure, and never take one that wrote a row for one that wrote none. No
row of a `raw`, or a `null` of a `first()` of no column, shows it of such a statement with a
`RETURNING` clause of columns alone (`*`, names, `AS` aliases: an expression may `RAISE(IGNORE)`
once a row is written) and no conflict clause of its own (`OR …`, `ON CONFLICT`), of a table that
cannot drop a row its triggers ran for: one whose definition and the log's hold no conflict clause
(`ON CONFLICT IGNORE` drops the row, and `REPLACE` of the log's may delete a log row a foreign key
cascades from) and no `RAISE` (a `CHECK` that the log's insert meets may `RAISE(IGNORE)`), and each
of whose triggers is the log's or runs `AFTER`, as one that runs before may drop the row itself,
with no temporary trigger, view or virtual table, no temporary table of its name, and no trigger on
the log. The authority reads what that needs of `sqlite_schema` and `temp.sqlite_schema` once of
such an answer. Drizzle sends a `.returning()` by `raw`, and a write without one by `run`. Any other
answer lands, and so does every PostgreSQL statement answered: a statement-level trigger may write
where no row changed. Not seen: a change of the schema between the statement and that read, and
SQLite's `AUTOINCREMENT` counter (`sqlite_sequence`), which takes a key before a conflict drops its
row and so moves under zero counts, though no row is written.

An attempt answered as a fault, or as of an outcome unknown, sends no more of these statements:
each later one that may write is refused, and so is the `COMMIT` of a transaction that wrote, which
Drizzle and PGlite then roll back; a rollback never is. A refused statement answers as its call
fails: D1's and PGlite's calls reject, and so does a `pg` query, or calls the callback it was given;
PGlite's `execProtocolRawSync`, which answers at once, throws. An attempt whose answer was kept — it
returned, or was refused — runs what it left running as it would have.

| Outcome                                               | Answer                                                                                                 | Kept for a resend  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------ |
| It returned                                           | `{ operationId, committedRevision, result, deduplicated }`, and `sessionChange` where it asked for one | yes                |
| `forbidden()`                                         | 403                                                                                                    | yes                |
| `refuse(code, message?)`                              | 422 with the application's code and the message                                                        | yes                |
| The session's refusal                                 | 401                                                                                                    | no                 |
| Anything else the application's code threw            | 422 `OPERATION_REJECTED`, the error's message, 500 characters at most                                  | yes                |
| A fault: the storage, the timeout                     | 500, and its outcome is unknown: it may be sent again                                                  | no                 |
| It threw once its own SQL may have written            | 500 `OPERATION_FAILED`: it may have written, with what it threw                                        | yes                |
| A fault, or a stop, once its own SQL may have written | 500 `OPERATION_UNSETTLED`, the first answer and a resend                                               | yes (the record's) |

Operation results are validated while their detached receipt is built from captured own data
descriptors. Each listed descriptor is read once; copying does not revisit source properties.
The first answer and a persisted resend therefore use the same normalized result, even when
reflection observes a stateful Proxy. Array holes and undefined slots become null, object
undefined entries are omitted, and negative zero becomes zero. Own prototype-named keys and
key order are retained without reading inherited indexed getters, iterators or toJSON hooks.
A throw from required reflection keeps the operation failure outcome described above.

`committedRevision` is `null`: what the operation wrote of the application's own tables commits as
their logs are read, at a revision of its own. `result` is what the operation returned as JSON
carries it — an object's `undefined` properties left out, as a resend answers it — and `null` where
it returned no JSON. The record made before a write of the application's own tables says only that
it may have written, until its code settles; `operate` sends none of the 500s above that are kept
again, whose answer a resend only repeats, and the page is told the outcome is unknown.

### In the browser

`LiveRoot` — what `renderRoot` renders around a tree — shows the tree with the frame it came with,
and hands the states inside it the frame. A frame older than the one shown, of the same root, is let
go of with its tree, so the page never goes back to a revision it has moved past; a frame of another
`rootKey` — other props, another session — is followed anew. A tree of another session is rendered
anew too, so nothing one session's page held of its own — a draft, a section opened — is the next
one's; another frame of the session, of other props too, keeps what the page holds. A deferred
completion belongs to the exact outer render shown with its tree. A route payload rejected for its
view cannot complete or resync that tree, and the displayed render retains its own completion
promise. In the browser, and never on the server:

- **One store for the page**, made by the first root to render, and kept under a registered symbol
  so that every root and every copy of the package a bundle holds share it. It keeps each write the
  page made to a field (`table:id:field`) until every frame of its session reflects it. A field's
  value, as a component shows it, is its frame's, with the session's writes the frame does not
  reflect — not named in `frame.operations`, nor committed at or before `frame.revision` — applied
  on top in the order they were made: a `set` shows its value, an `apply` runs its prediction (one
  that throws leaves the value as it was). So a list's row and the detail that bind one field show
  one pending value, and no write is shown twice, whatever order its receipt and the frame arrive
  in.
- **Writes go one at a time** for the whole page, in the order they were made, as Next.js sends a
  client's Server Actions. A `set` replaces the last write while that is a `set` of its field never
  sent: a burst of typing is one write on its way and the newest behind it, never a write per key
  press. A write of another field made in between keeps the `set` before it — it was made on what
  that showed — and an `apply` never gives way. A page holds 64 unconfirmed writes at most. An
  `apply` whose update captured more JSON than one request carries (1,048,576 characters, as the
  copy counts them: [Running a server operation](#running-a-server-operation)) is refused as one
  write too many is: no write is made, nothing is sent, and the store's status says "The update
  captured too much.", the authority's words for captures past 4 KiB. Captures JSON does not carry
  at all — a date, a function — are thrown for, into the handler that called the setter: a mistake
  of the page's code.
- **Answers.** A receipt marks its write committed, and has each root render again where its
  revision is newer than the root shows. A refusal of the session (401) revokes the store: it drops
  every write, the route is rendered again, and it sends nothing more until a frame of another
  session arrives. `BUILD_MISMATCH` revokes it too, and asks for a reload. A refusal of the binding
  — 403, 404 or 409 `TARGET_CHANGED` — drops every write of that binding, and renders the page's
  roots again; any other refusal (a 4xx but 408 and 429: a value, a key another row holds) drops
  that write alone, and the ones after it stay.
- **Unknown outcomes.** A write whose outcome is unknown — no answer, a 5xx, 408 or 429 — is sent
  again under the same id, three sends in all, 200 ms and then 400 ms apart; then the store goes
  offline, the page's roots are rendered again, and the store resumes once a frame arrives, or after
  a second. After three such rounds the write is given up. A write with a send that went unanswered
  stays of an unknown outcome until a receipt or a frame says: a refusal of a resend is no proof that
  it was not made — a write that took its own binding's target away is refused when sent again. One
  given up, or refused so, is dropped as one that may have been made: the page says so ("The change
  may have been saved"), and renders its roots again, whose frames show whether it was. While
  offline, a `set` is still taken, shown and sent once the store resumes — a controlled input would
  otherwise take each keystroke back from under the caret, and end an input method's composition —
  and an `apply` is refused.
- **Views.** Each root renders itself again through the compile's `view` Server Function, for what
  the page shows of it: once the frame shown was not rendered for a site the page shows, or was
  rendered for one the page no longer shows — a site closed, or the sites of a part a component of
  the browser's stopped rendering, which the view names with none while a frame renders the part —
  once a stream or a receipt tells of a revision newer
  than the frame's; and once a write's outcome is unknown or it was refused for its binding. What the
  page shows is what each part committed — the sites its last committed render named — and what a
  render not committed yet waits for, and each change of it is a generation. One request at a time
  for a root, as Next.js sends Server Functions one after another: a view that changes while one is
  on its way is asked for once that one is answered, the views in between never; an answer for a
  generation the page has moved past, or older than the frame shown, is let go of; and a view is
  asked for once. A request names the parts the page shows otherwise than the frame shown, each
  with every site it shows, and the frame's subscription the rest. Of each site's inputs, it sends
  those of the states the page has set — told as the setter is called, as each render that holds
  them renders, at its own place, and as it commits, while the part is rendered; a setter called
  once its component is gone tells nothing — and leaves out those of states the page still
  follows: the authority renders them of its own values, which the page takes with the frame that
  brings them, so a site of a followed state shows its new value in the same frame, at one request
  a revision. The frame's subscription leaves them out too, so the stream's next revision is
  rendered of the values then; a part rendered anew follows again until set. Of each part it
  names that the page renders, a request sends too the values of the states the page set that a
  site of the part, or a site's condition, reads, and that the sites it names carry not, or carry
  of another value — a site a render not committed yet waits for (`$set`, `{}` of none; a part's
  `reads` lists those states, and a part whose sites read none has no `reads`),
  and the authority shows, beside the sites it names, each other site of the part whose conditions
  hold of those values, of those the named sites carry, and of its own for the rest — a site a
  followed state opens shows in the frame that brings the state's value — while a site the request
  names stays the page's, though it shows not now. A part that holds a set value JSON carries not
  (`undefined`, `NaN`), which no request sends, goes without them, and shows the sites it names
  alone: the authority would open a site of its own value that the page closed by that one. A part
  naming as many sites as a request carries of one goes without them; where they would take the request past what it carries, it
  goes without any, and a part it names shows the sites it names alone: one a followed state opens
  is asked for once the page shows it, and the part is named with its values in a request after.
  One part two components render — a slot rendered twice — holds one set of its states, as it
  holds one view: a state one of them sets is set of the other, whose site sends its value then. A
  state a render tells set as it renders, which may wait and never commit, holds until the part
  next commits; the value a request sends is the last committed render's, or that render's until
  then. A part whose set state, or whose set values, the frame's subscription does not hold — set
  to the value the frame shows, read by a condition alone, or shown by a frame the route rendered —
  is named in each request until a frame that answers one holds it, as many such parts as a request
  carries (`VIEW_LIMITS`: parts, sites a part, `$set` among them, and bytes), the rest in a request
  sent as soon as that one is answered. What a subscription names is bounded by its token's 4,096 characters, some
  2,700 bytes of view: a page whose set states take more than that is answered `TOO_LARGE`, and
  its root follows no more. A request that fails, or brings
  no answer within 20 s, is sent again after a wait that doubles from 1 s to 30 s; a refusal of the
  session renders the route again, and
  `BUILD_MISMATCH` asks for a reload. A render of the route — after a server operation, or a
  navigation — is shown where it shows every site the page shows, and tells of its revision
  otherwise. A root about to show a frame older than one the page has shown since — mounted with it,
  or shown in another root's place, as a route the router kept and is gone back to is — shows at
  once what the page kept of it, where the page kept that (a prefetchable root of no site and no
  field, as "Prefetchable roots" says), and is rendered again at once, the answer taking its place;
  otherwise it is rendered again before it shows, the navigation holding the page as it was, and
  shows the frame as it is once 5 s pass unanswered. A `denied` stream event hides the displayed tree even when no database
  revision changed. An equal-revision tree is shown again only when a view request started after
  that denial returns it. Equal-revision results from an earlier request, route render or deferred
  completion stay hidden. A later equal-revision frame event rechecks access while the root remains
  denied, so a grant without a database commit can restore it.
  A preserved `LiveRoot` keeps each key’s denial and post-denial request proof across route
  switches; denying or rechecking another key does not restore its router-cached tree.
  A catch-up begun after a denial registers its own answer as a recheck; one begun earlier cannot
  authorize a tree after that denial.
- **Sites.** `useSites(part)` answers `of(site, inputs, guarded?)`, and `item(site, inputs, { key,
  item }, guarded?)` for each item of a list: what the authority rendered at
  that site, where the frame was rendered for those inputs. A site the frame was not rendered for
  waits — the nearest `<Suspense>` inside the part shows its fallback — until the root is rendered
  again for it; one a transition of the part waits for keeps showing what it showed meanwhile. One
  shown with other values of the states its conditions alone read (`guarded`) shows what it showed,
  while the root is rendered again for them. On the server, a
  site the frame does not hold is left to the browser.
- **Streams.** Each `LiveRoot` opens its own `EventSource` — none for an `unauthenticated` root —
  and opens it again after a failure, with the newest subscription the root has, after a wait that
  doubles from 1 s to 30 s, and starts from the first again after a stream that lasted 30 s. A frame
  of another view is followed anew, with its own subscription. `revoked` stops the stream — the root
  opens one again only as it is followed anew: its view or its key changes, or it mounts or shows
  again — and revokes the store as a refusal of the session does. Where its code is one
  `refuse(code)` takes — the root's render refused by the application itself — the session stands,
  and the root that heard it is named: the revocation holds while that root shows the frame it
  showed as it was refused, and is let go of, its notice gone and writes taken again, once that root
  is gone or shows another frame and a root of the session shows a frame the page did not show as
  the hold began. The route renders again for the refusal — of a build whose roots the deployment's
  cache keeps, through `expire`, which expires the session's kept renders first, so that no render
  of the refused root kept from before is served again — where the refused root's render throws,
  and the application's boundary draws the refusal in its place: the root is gone, and the
  refreshed route's roots, or a later page's, let it go. Every root the page shows renders itself
  again with the route, once for each root refused: one showing a site the page opened, of the
  newest revision already, would take no render of the route's, which does not cover its view, and
  ask for nothing newer, and its frame of before the hold would keep the page held for good once
  the refused root is gone. A refused root still showing what it showed has its view refused again,
  for good, which revokes nothing; a session's end renders the route again alone, each root's
  request refused as it would be. A root refused at a site the page opened —
  of inputs the route's render of the states' first values does not show — keeps the frame it
  showed, which that render does not cover, its view refused for good: it holds the page until its
  view changes (the site closed renders it anew) or the page leaves it. While a refusal holds, the
  page takes no write, of any root's field: a keystroke is taken back, with only the notice to say
  why. A root refused while another's refusal holds the page is said, and the route renders again
  for it, so that its boundary draws too; it holds the page as well, by the frame it showed, while
  the frames shown as the hold began alone let nothing go: a frame another root rendered since
  counts once every refused root is gone or shows another frame. A root refused again renders
  nothing again. No revision says which frame was rendered after the refusal — the refusal names
  none, and a frame a link's prefetch carried may be older than the page's newest — so any frame the
  page did not show then counts; one of a refused root rendered before the refusal and shown after
  it, prefetched or kept by the router, lets it go once that root was gone, and its stream, as it
  opens, revokes the page again — once for each such frame a navigation shows. The page's writes are
  kept through a root's own refusal: none is sent while it holds, an answer already on its way is
  heard, a store offline as it came, or gone offline meanwhile, stays so until it resumes as ever,
  its writes' sends afresh, and the rest go once it is let go of — a
  write of the refused root's then refused as the authority's replay refuses it, with the
  application's code and message, as any write refused is. What the page said of its writes before
  the refusal — "Checking whether the change was saved." of one still unanswered — the notice says
  again once it is let go of. A session's end and the framework's other refusals of a stream — 403,
  404, a 400 of the route's or the authority's checks, which a render may pass while the stream
  stays refused — hold until the page shows another session, and another build until the page is
  reloaded; any of them after a root's own refusal replaces it: its message, every write dropped,
  held, and the route rendered again — another build asks for a reload instead. A `revoked` event ends the store
  only when its source's session matches the store's current session. An older root still hides
  itself and refreshes the route; the current session keeps its pending operations and accepts new
  edits. `BUILD_MISMATCH` remains page-wide. A revoked sessionless root stays hidden against
  route payloads at or below the revocation's revision, including an equal-revision payload already
  in flight when the stream ended. Its arrival does not prove authorization happened after the
  revocation. Another root or status, or a sessionless frame at a newer revision, retains its
  existing recovery behavior.
  A refusal clears that ending only when its tree is adopted. An older refused route payload
  rejected beside the newer displayed frame changes neither its hidden state nor its ending;
  the rejected payload's status and session do not authorize the retained tree.
  Revocation history stays associated with each root key and rendered session while other roots
  are visited. Returning to a cached payload cannot erase it; a successful newer catch-up keeps the
  existing recovery rule.

`useReactiveState(stateOf(part, key))` answers a persistent state's value as above, and a setter
that is the same function on every render while it writes the same field, as React's own setters
are; called with a function, it throws, since the compiler turns each update it registers into a
`.compiled` call — and its type takes a value alone, so a control typed to call React's setter with
a function (`Dispatch<SetStateAction<T>>`) is not given it.

A hook position first rendered as a field initializes its local cell from the first local input it later renders, including null, false and zero. Until the page sets the cell, it takes each local value the authority renders that differs from what it holds as JSON — another object alike leaves it holding the one it has; once the page has set it, by a value or a compiled update, it retains its local updates across later authority values and field round trips; raw undefined is also an initialized local value.

Local-state JSON copies reject every own symbol key, enumerable or not, before reading an
iterator or copying elements. An invalid `localOf` update retains its original value until a
site checks it; copying never executes its own iterator or silently drops symbol metadata. Array copies inspect own data index descriptors through the original length. A missing slot is refused as undefined without reading an inherited indexed value or getter; copying also avoids prototype-inherited iterators and their getters. Array subclasses retain their indexed values, while existing hole, accessor, metadata and depth checks still apply.

`useReactiveState(localOf(part, key))` answers a local state the authority started — the value
it starts from, and then each value the authority renders of it until the setter is first called —
and React's own setter, which takes a function too. Called with a value no field holds, or with an update that captured what JSON does
not carry as it is (`NaN`, a date), it throws a `TypeError` in its handler, before anything is
made: the application's error, which its error reporting hears of, where what the page cannot make
now — offline, too many pending — is said in the notice below. `useReactiveState(initial)` is
React's own state. `useReactiveStatus()` answers what the page says of its writes — how many are
pending, the last error, whether it is offline, revoked, or asks for a reload — which the page's
first `LiveRoot` shows as a notice (`data-reactive-state="notice"`), with a Reload button where the
build changed. A revocation's notice says the first one's message, and says the message of each
one after it that the route renders again for — another root's own refusal while one holds, a
session's end or any other refusal of the framework's own after a root's own, which holds — and a
reload's; a root's own refusal's notice goes once it is let go of ("Streams", above), after which
the page says again what it said of its writes before it, and a refusal is the first again. That
changes what `revoked` says, of `useReactiveStatus()` and of `PageStore`'s status alike: it may
turn false again within one session, where before it held until a frame of another session
arrived.

### Refusals

| Status | Code                       | When                                                                                       |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------ |
| 400    | `INVALID_ROOT`             | A render that names no component, no props object or no build                              |
| 400    | `INVALID_OPERATION`        | A write or an operation of the wrong shape, or a write sent what its update does not take  |
| 400    | `UNKNOWN_UPDATER`          | An update the state's own component did not register for it                                |
| 400    | `INVALID_VIEW`             | A view naming a site the part has not, other inputs or kinds, or past the view's limits    |
| 400    | `INVALID_USER`             | A sign-in of anybody but the demo's users                                                  |
| 400    | `INVALID_JSON`             | A body that is no JSON object                                                              |
| 401    | `UNAUTHENTICATED`          | No session, or one that ended or expired                                                   |
| 403    | `FORBIDDEN`                | `forbidden()`; a binding or a subscription not signed for this session; a binding expired  |
| 403    | `INTERNAL_ONLY`            | The Node authority, asked without the internal token                                       |
| 404    | `UNKNOWN_COMPONENT`        | A root the authority does not run: a component a newer build let go of                     |
| 404    | `UNKNOWN_OPERATION`        | A server operation the authority does not run                                              |
| 404    | `NOT_FOUND`                | A row a field write names that is not there; no such route                                 |
| 409    | `BUILD_MISMATCH`           | A render, a binding, a subscription or an operation of another build: reload               |
| 409    | `TARGET_CHANGED`           | A binding whose component, or whose field, is not there now                                |
| 409    | `OPERATION_REUSED`         | An operation id this session used for another write or operation                           |
| 409    | `UNIQUE_VIOLATION`         | A field write that would have two rows hold one key                                        |
| 413    | `TOO_LARGE`                | A body over 1 MiB; captures over 4 KiB; arguments over their limits; a token over 4096     |
| 422    | `INVALID_VALUE`            | A value its column cannot hold, or an update that threw                                    |
| 422    | `OPERATION_REJECTED`       | A server operation that threw an error of the application's                                |
| 422    | the application's own      | `refuse(code)` of a server operation, the code the page reads with `operationRefusal`      |
| 500    | `INTERNAL_ERROR`           | A fault, whose message only the authority's log has                                        |
| 500    | `OPERATION_FAILED`         | A server operation that committed, or whose own SQL may have written, and then threw       |
| 500    | `OPERATION_UNSETTLED`      | An operation that committed or whose SQL may have written, then faulted or was stopped     |
| 503    | `AUTHORITY_UNAVAILABLE`    | A client that could not reach the authority, or heard nothing for 15 s: an unknown outcome |
| 503    | `AUTHORITY_NOT_CONFIGURED` | `./next`, with no authority bound or configured                                            |

The Node authority's own is 403 `HOST_REJECTED`, for a host that is not a loopback one; and the
route's, 400 `INVALID_SUBSCRIPTION`, 403 `ORIGIN_REJECTED` and 405 `METHOD_NOT_ALLOWED`. The page's
store reads a write's refusal by its status, and `BUILD_MISMATCH` and `TARGET_CHANGED` by their
codes; the page reads a stream's `revoked` by its code: `BUILD_MISMATCH` asks for a reload, a code
of the application's own is the root's own refusal ([In the browser](#in-the-browser), "Streams"),
and any other revokes the store as the session's end.

## The authority

The engine (`AuthorityEngine`) is one queue over one SQLite database, through a driver of its
host's: `node:sqlite` in a Node process (`Engine`, `startAuthority`), or a Durable Object's own
storage (`./cloudflare`). Every call joins the queue. A call that runs the application's code — a
render, a write's replay — holds it while it awaits that code, so every component of a page reads
one snapshot, and a write's last read and its commit run with nothing between them. One call leaves
the queue while it awaits: a server operation, which enters it to begin and to end ([Running a
server operation](#running-a-server-operation)).

It checks what it is given as it starts, before its database is opened: each program's protocol
(`protocolVersion`, 7), one build for all of them, one program for each component, each updater's
shape, the operation modules, the declaration, and the routes — each route's middleware one of
those `authority.mts` names, by its guard program or by `null` for one with no guard, and its
`guarded` as they have a guard: a route under middleware the authority was told nothing of, or
whose guards are not as it says, is refused rather than served with a guard passed over, and a
guard is never passed over as it runs. Its storage has one schema, which `meta` keeps as
`schema`, 7: `meta`, `sessions`, `operations`, the shared views' `views` and `artifacts`, the
shared children's `children`, the ended keys' `ended`, and the personal views' `personal_views`.
The application's tables are its own database's, and the authority keeps no record of them. A
database of schema 3, the previous release's, or of 4, 5 or 6 is brought up to it as it opens, in
one transaction (`MIGRATIONS`): every session, operation and revision it kept is kept, and the
tables it lacked are made, empty; schema 4's artifacts, which name no deployment, are let go of;
and the tables no authority reads now are let go of, with what they held — the records of the
tables an earlier release kept and those it seeded (`records`, `seeded`), each record's version
(`versions`), its renderings (`materializations`), and its log of changes and where each consumer
of it was (`changes`, `deliveries`). What a shared or a personal view of an earlier schema read is
read as it was kept: its queries, and nothing of the records it names by id, which no table holds
now. A database of any other schema is refused, not moved: those before schema 3 went with the
past versions, squashed, and one of a later schema is refused as well. So a database brought up to
schema 7 is not taken back: an
authority of an earlier schema refuses it as it opens — a Durable Object of an earlier class
fails every call, its storage kept as it is, until a class of schema 7 is deployed again — and a
release that brings objects up to schema 7 is deployed whole, at 100%, and never rolled back past.
Cloudflare does not stop either: a change of the authority's schema is no change of a Durable
Object class's lifecycle, so a rollback to an earlier version is allowed, and a gradual deployment
whose share of the new version is lowered may move objects that opened it back to the old one. Of a
store it follows it keeps, in `meta`, its cursor in the store's log (`log_place:<store>`), which
a start reads on from ([A database of follows](#a-database-of-follows)): a row of `meta`, and no
change of the schema.

Sessions are the demo's, unless the application asserts its own
([The application's own sessions](#the-applications-own-sessions)): `alice`, `bob` and `carol`,
chosen without a password, each a day long —
Carol owning, and let edit, nothing in either fixture. Signing in
lets go of the sessions that have expired; signing out commits a change that ends every stream of
the session. A session's operations — the receipts its resends are answered with — are kept until it
ends.

### Personal views

Of the application's own sessions, the authority keeps each user's view of a root a kept render
evaluated — one that asks for it (`RootRequest.kept`), as `renderRoot` asks of a prefetchable root
whose page has the compile's `expire`, and asks to defer nothing — and answers the next such render
of it, for any session of the user, with no evaluation and outside the queue, as the request comes:

- **What is kept**: the root's status — rendered, or forbidden by a guard or the root — its tree,
  the view it shows, its digest and what it read, the guards' reads among it, by the build, the
  user, the component and its props. Only a view that binds no field, read nothing no commit
  announces the change of (timed — a shared child's date of no argument times the render that
  takes it), deferred nothing, whose body is 256 KiB at most, and which holds 1 MiB at most in
  memory, as below; a view that may not be kept, and a render the root refused, let go of the one
  kept before, and a render whose answer is refused as it is made — a subscription too long for its
  props (413) — keeps nothing. A demo session's render keeps nothing, and is answered of nothing
  kept.
- **When it is answered**: while no commit has changed what it read — a commit marks it dirty inside
  its own transaction, so that no answer outruns the mark, and the pump evaluates it again behind
  the commit (below), or the next render does; where that transaction is let go of whole, or an
  expiry's mark could not be written, the next commit that changes what it read marks its row again
  — whatever its age, for a day at most, to a render that presents the fence it was kept under
  (below): a returning reader is answered the view kept for them (which replaced the thirty seconds
  that bounded an answer before).
  No answer of what the authority keeps is older than 24 hours since the oldest of what it shows
  was evaluated (`RECENT_MS`, the pump's window below); past that the render is evaluated in its
  turn, and kept again. So what the database holds is current in the answer, as an evaluation's
  would be — by the marks of the commits the reads of the stores' logs make, and the read of the
  logs before the answer where the last is not of late (below) — and what nothing notes (below) is as of the view's evaluation, up to a day before. That
  is set right two ways. **A check behind the answer**: an answer 20 s after the oldest of what the
  view shows or later (`CHECK.fromMs`) has it evaluated again behind it, of no memo, one check of a
  view at a time, which makes it young again — its reader never waits; a check that shows
  otherwise though nothing marked the view between keeps what it shows, and is counted
  (`personalUnannounced`). Of no memo, but not of no shared child: a ready shared child's kept
  rendering is taken by the check as by any render, and by the stream's. What a child reads of the
  database is held as any read — its reads are the view's, a commit marks it, and a store's
  children are let go of when nothing holds the logs at the streams' pace, and a view that took one
  is current of the read alone — but what a child shows that nothing notes, which the compile
  judged alike for every viewer, is refreshed by neither the check nor the stream, as before this
  registry. A check that could not run yet — the queue busy — leaves the view answered, as it is no
  staler than it was, and the next use asks for none more. A check that faults marks the view
  dirty, its row too, as a commit's mark does, so that no life of the authority answers what is
  kept of it — across a start too: its next use evaluates it in its turn, of the memo's renderings
  within their 30 s, as any render, which keeps it young again or faults for its reader as any
  render would; and the pump evaluates it as a mark's, of no memo, whose third fault lets it go.
  **The page's stream**: as a page that runs its script opens the root's stream, the stream renders
  the root for its session and says the page otherwise where what it shows differs from the frame
  the page was answered — at the same revision, where only what nothing notes changed, of the
  render's digest, which has the page ask for the root again — and its render is taken as the
  user's view (below). A check is asked for by an answer, whose session was just resolved: its user
  is within the 24 hours of the pump below by its nature. A view no one used is checked by nothing,
  and its next use past 20 s asks. Each answer resolves its session — one that ended or expired
  gets nothing — and is framed for it, at the database's revision now: each session of the user
  follows its own subscription, and no other user is answered the view.
- **The fence**: a kept render presents the fence of its user's kept views (`kept: { fence }`,
  `KeptFence`; 256 characters at most), which a kept root's entry reads of the deployment's cache
  through the build's one function (`keptFence`, which every kept root's entry imports)
  ([Roots kept in the deployment's cache](#roots-kept-in-the-deployments-cache)): a random id by the
  user alone, the same for every session of the user, under the user's tag alone (`keptUserTag`),
  made anew where the application's server expires it — `expireKeptRootsOfUser`, and
  `expireKeptRoots` where the authority could not be told, which the compile's `expire` and an
  application's own Server Actions call — whether or not the authority was told. An operation of the
  reader's expires the session's bucket alone, its commit having marked what it changed, and leaves
  the fence: a kept root its answer renders again is answered where the commit marked nothing of it.
  A view is kept under the fence its render presented, in its row too, and answered of what is kept
  to a render that presents the same alone: one that presents another is evaluated in its turn, as a
  dirty view is, and the view kept under its fence — of nothing made before that fence: a render
  evaluated in its turn that presents a fence the user's renders did not present last, or the first
  of this life of the authority, has the memo let go of the user's renderings before it evaluates
  (`personal-fences.ts`), whichever root it is of, one never kept too. What the memo held was made
  before the tag's expiry, it may be, and a view kept of it under the new fence would be answered
  for a day. So a revocation whose word to the authority
  failed is shut out by the tag's expiry alone, once the deployment's cache serves it — on the host
  within 30 s, as it serves the kept render itself — and the evaluation runs the guards
  again. The pump, a check, an event stream's render and a new build's taking of the last one's
  views keep the view's fence; none of them was presented one. A render of no fence (`kept: true`)
  is answered of a view no older than 30 s, as every answer once was, and keeps
  the view under none, which the next fenced render evaluates: a private root presents none (below).
  A table of views an earlier build wrote, of no fence, is given the column as the
  authority opens it: its views are under none, each evaluated once as it is next asked for under
  one.
- **Rendered behind a commit**: a view a commit, a read of a store's log or an expiry (below) made
  dirty is evaluated again with no request, by the pump (`personal-jobs.ts`), and is ready for the
  next render, which evaluates nothing — for a user the authority saw within the last 24 hours alone
  (`RECENT_MS`): a session of the user's resolved in this life
  of the authority, or a view of the user's used within it, as the rows keep it (`observed`, written
  hourly at most), which a start reads. Outside it a view a commit made dirty stays dirty, and the
  render that next asks for it evaluates it, as before any pump; the views are kept seven days all
  the same. A view is due after its first mark by how long its user has been away — last seen, by a
  session of the user's resolved in this life or a view of theirs used: 10 ms of a user a session of
  whose was resolved within five minutes, by any call; 2 s of one last seen within them otherwise (a
  view used, of an authority that started since); 30 s of one last seen within the hour; and five
  minutes of one last seen within the day — and the marks that come meanwhile are of the same
  evaluation, and put nothing off: a row that changes all the time costs a view of a user away one
  evaluation in each such while, not one a change. A user who comes back after five minutes or more
  finds what a commit touched evaluated already, or due: the renders the user asks for evaluate
  theirs, and the user's other dirty views, 64 at most, are due 2 s after the first session of the
  user's is seen, at the latest. As the authority starts, the views its rows hold dirty of users
  within the 24 hours are due by the same while, of the views' uses as the rows keep them, in the
  same order — counted from each view's last evaluation, which its row keeps, and not from the
  start: a start puts nothing off, where an object nobody reads, let go of between two alarms,
  would else wait the five minutes of a user away an hour again at each of its lives, and evaluate
  nothing; a view is still evaluated once at most in its user's while; the others stay dirty. The pump joins the queue only while no
  call waits in it, asks again at the start of its turn — a call that came behind it goes first —
  and evaluates one view a turn, so that a call that comes as it evaluates waits for that one
  evaluation, and no more; it begins the next no sooner than the last took, and 20 a second at most:
  half the queue's time at most, however many are due. A call waiting has it ask again 25 ms on,
  doubling to 250 ms. Its waits are counted by the clock that moves forward alone, which a wall
  clock set back puts nothing off of. Of those due, a user seen within five minutes goes before
  others; of each, a check and a mark in turn where both are due, either before a new build's
  view — neither has a time to be done by, a check comes of each answer of a view twenty seconds
  old and a mark of each commit, and of either alone there may be more than it evaluates: a check
  before every mark would leave the marked views to the requests that ask for them, a mark before
  every check what nothing notes unchecked; of checks, the one of
  the oldest evaluation; of the rest, the view used last. It evaluates as the user, of
  no live session: the application's guards and code run as for a request of the user's —
  `requireUser()` and `currentUser()` answer `{ id }` as they do — so that a view the user may see
  no more is kept forbidden, of no tree. No call is answered of the evaluation; no frame, binding or
  answer is made of it; and no request can present the identity it runs as, which is the object a
  module of the authority's made and none of what it holds (`personal-viewer.ts`). It keeps nothing
  in the memo — of a commit's mark it reads what the memo holds of the user, as a request's render
  would; of a check, or an expiry's mark, none of it — moves no use of the view's, nor its place
  among the views let go of first, and keeps no log read: a view it evaluated is as old as the
  oldest rendering the memo handed it, and current as of its start only where it took nothing kept
  from before it, as a kept render's evaluation is (below). An expiry as it runs keeps nothing of
  it, and has it evaluated again. A mark's evaluation that faults is tried again a second later,
  then four, and the third lets the view go, as a root's refusal does at once, and a view that may
  be kept no more; a check that faults marks the view dirty (above). Its row is written in its turn:
  of a view evaluated again alike, its status and clocks alone — the revision the rows are held to
  is the one the commit that marked it kept already. Once nothing is due
  it waits for nothing, no timer and no alarm; a Durable Object arms its alarm 2 s past the next due
  while something is due later, which starts an object let go of meanwhile, whose timer evaluates
  the views its storage holds dirty.
- **What the pump costs**: an evaluation of each view a commit marks, of users within the 24 hours,
  20 a second at most, of the while of its user's absence above at most once, and two rows written
  each — the commit's mark of the view's row, and the evaluation's — beside the commit's one row of
  the revision. The worst of it: a table written every 15 s or more often, read by 300 views of
  users last seen over an hour ago, has each view evaluated once each five minutes — 86,400
  evaluations a day, some 178,000 rows written (two each, and the 5,760 commits' one each), about
  5.4 M a month — and in the hour after its readers leave, at 30 s, some 36,000 more: about 7.3 M
  rows a month in all, beside each evaluation's own queries, for 24 hours after the last reader.
  Before the debounce grew with the absence, the same table kept the pump at its 20 a second for
  the day: 1.73 M evaluations, some 155 M rows a month. A view in
  use is evaluated twice for a commit, often: the commit's evaluation takes the memo's renderings,
  up to 30 s old, so the next answer finds it 20 s old or more and asks for a memo-less check at
  once. Each turn of the pump scans its jobs twice, to pick one and to set its timer: emptying n
  jobs costs n² steps, which Node took 17 ms in all for 1,000 jobs and 1.33 s for 10,000, the most
  views kept; a commit that marked 2,048 views took 18.6 ms.
- **An event stream's render**: a stream of an asserted session renders its root as it opens, and
  after each commit that changes what it read, within microtasks of it — as it opens, of what the
  memo holds of the user, which after an absence is nothing: so it renders again what nothing notes
  of a view answered of what was kept, and says the page a `frame` where the digest differs from
  the one its frame was issued with, at the same revision where no commit came — which the page asks
  for the root again on ([Following a root](#following-a-root)). Of a subscription
  that names no part shown
  otherwise than at first, that render is the root's at first — the same tree and digest, of no
  binding, which a view of no field has none of — and is taken as the user's view where one is
  kept, by the same rules as the pump's, so that a watched root is evaluated once a commit. What
  it read is the stream's: a joined table's reads narrowed to the rows that drive it
  (`src/sql/sqlite/reads.ts`), which holds of a view kept as of the stream.
- **Notices**: each open stream of the user's, of any session of the user and any root, is told
  (`notice`, [Following a root](#following-a-root)) where an evaluation of a view kept for the user,
  by this build, changes what is kept of it (`personal-notices.ts`): the pump's behind a mark — of
  a commit, a read of a store's log, an expiry or a check's fault — or a check behind an answer,
  where it shows otherwise, its status or its digest; an event stream's render taken as the view,
  as it opens too, where it shows otherwise; a kept render's in its turn — of a dirty view, one past
  the day, one a render of another fence asks for, one of no fence past 30 s — where it shows
  otherwise; and, of the digest `''`, whenever a view this build evaluated stops being kept, for
  any reason and whatever it shows — the root refused it as it was evaluated, its user was expired
  as it ran, the bounds, the budget, its seven days unused, its third fault, an evaluation that may
  be kept no more (it came to bind a field, to read the clock, to be too large) — so that a page
  lets go of its copies: the root is covered no more. Its first keep after — a kept render that
  keeps a view of the root again where none is kept, as a link prefetched again does — tells the
  digest it keeps, at the revision then, as any change is told: the root is covered again, which a
  page reads, of a root whose floor is of `''`, as the root kept again, showing a copy of that
  digest at once and told when it changes; a page calls `forget` for no such notice, so that no
  keep and let-go comes of it in turn. It is told once: the authority remembers the keys of the
  views told `''` of and kept since by none — of the 10,000 told last; a key let go of from there
  is told nothing at its next keep, and a page then waits on its catch-ups for that root until a
  commit's notice, slower and never wrong, as it does of every root of an authority started again,
  which remembers none. A let-go and a keeping anew in one synchronous section, as a render keeps
  its own view in place of the one before, tell only what holds after it. One rule holds of a view
  the storage would not let go of as well: after an evaluation, or a let-go the registry asked
  for, a view of this build that is no longer answerable as it was — gone, or left in place, dirty,
  because its row would not go — has `''` told of it once. Once hangs on the view as that
  evaluation made it: one left in place is told `''` once however often its let-go is asked and
  refused again; and the next evaluation that keeps it again tells its digest, whatever it is,
  as the page has let go of its copies. None
  is told of a view's first evaluation but that first keep after `''`, of a view a new build took of the last one's until this
  build has evaluated it, of the rows an authority lets go of as it reads them, of a view evaluated
  alike, nor of a mark alone, whose evaluation tells. A notice names the root by the key of its frames for the stream's
  session — made of that session's tag, so that one session's key says nothing of another's — and
  carries the view's digest, the database's revision as it was told, and the user's two counts of
  notices under the count's id (`life`): of every notice (`seq`), and of those a page calls `forget`
  for, not knowing which root it shows (`changed`) — a view whose evaluation changed its digest or
  its status, counted where it is told (`told`); not a view let go of (`''`), nor the first keep of
  a root told `''` (`keptAnew`, or `told` of a view kept again after it), which have a page call
  nothing, and which a reader's own visits tell routinely past the bounds. Both move on whether or
  not a stream of the user's is open: a stream opened again — each is renewed every five minutes —
  says the user's last counts as it opens, past the page's where the page missed a notice, and past
  its `changed` where it missed one it would have called for. A frame answered to a session of the
  user's carries the counts as they were made (`Frame.count`, `notice-counts.ts`), so that a page
  whose first stream opens past what its frames carry knows it missed some before, and of which kind
  ([Following a root](#following-a-root)): a kept answer, a kept render evaluated in its turn — as
  of the notice its own keep told, the frame made before the view was kept and given the count
  after — a render not kept, a catch-up's answer, and a deferred render's frames, its parts' too; no
  stream's `frame` event, which names a revision and a digest alone, the stream's own notices
  saying the counts; none of a demo session's, nor of a visitor's of none, nor another user's. A
  frame makes its user's count where none is kept, as a stream's opening does — a notice that made
  it after would else be no count past the frame's — and moves the user's place among the kept: one
  delete and one insert of a map in memory, and an id made at random of a user's first, on the
  answer's way, nothing awaited or written. Each user's count is its own, under an id made at
  random as it is made: the counts of the 10,000 users told, listened to or answered a frame last
  are kept, the others let go of — but never the count of a user a stream of whose listens: past the
  bound, the oldest count of a user none of whose streams listens goes, and where every one is
  listened to, none does, the open streams bounding them (4,096 in all), so that the frames other
  users are answered, which each move a count last, let go of no count a page still listens by. A
  user let go of is counted anew from none under another id, as every user is by an authority
  started again. So a page whose mark is of another id knows it may have missed notices of that
  user's — of a user whose streams were all closed meanwhile — and no value of one user's count is
  ever said to another. It tells no component, props or content, and no other user: a stream
  registers by the user the application's server asserted its session for, and a demo session's
  stream and a visitor of none's register none; the streams that do are the admission's, 256 a
  user and 4,096 in all. Nor is it told to a stream whose session lasts no more — ended by the
  application's server, or past its `expires` by the authority's clock — whose listener is let go
  of then. An unread stream releases its place when its assertion expires or its own session ends,
  even while a render is pending. The count moves all the same, so that a page that
  signs in again and opens a stream sees it. Each stream is judged by the assertion it registered
  under, its own `expires`: two streams of one key, asserted at two times, are told or not each by
  its own. A session the authority could not verify — the read of its key's end, or of the
  revision, refused by the storage — is no session ended: its stream is told nothing of that
  notice, as nothing is said to a session the authority could not verify, and is kept; it owes its
  reader the bare notice of it, a miss the page would not see otherwise — a later named notice's
  count says nothing of a count skipped — paid as any owed one is, before anything else and once
  the session is read to last, of the revision as it is paid where it had none. A host keeps one
  notice owed, of a reader that is behind and of a session it could not verify alike: the latest,
  whose count says the rest were missed; and says no named notice while one owed could not be
  paid yet. Such a fault leaves no call it is met in — an evaluation's turn, the microtask that
  tells of a view let go of, Node's `drain`, the object's pull — and is said once through the
  authority's report, until a read of its kind goes again; the count moves all the same. A notice
  costs a read of the database's revision; for each stream of the user, a check
  that the assertion it registered under still lasts — its `expires`, in memory — and, once a key,
  one statement reading the ended keys by it; and, for each session of the user where a stream of it says the
  notice named, one SHA-256 of the root's key, the session's tag (an HMAC) having been made once as
  the stream registered; and a small write for each stream that says it. A stream whose reader has
  yet to take what it was sent is handed the bare notice alone: nothing is made, serialized or
  written for it until the reader takes what it was sent. A notice evaluates nothing. A page reads it
  ([Following a root](#following-a-root)): a copy of the root from before the change shows nothing
  at once there, and, of a root it does not show whose view the authority keeps — not of the digest
  `''` — it calls the compile's `forget`, which expires
  the session's kept roots alone and has Next.js let go of what the browser prefetched — once a
  second after a notice, ten seconds at least apart, of a visible tab. Each call is a render of the
  route from its root, and every visible link prefetched again: each kept root one call of the
  authority's, answered with no evaluation unless dirty then. Under constant change that is six
  calls a minute of each visible tab, and of a sidebar of about fifteen links about ninety
  prefetches a minute (an estimate, not counted); hidden tabs call nothing, and each once as it is
  shown. A notice told between the making of what a page holds — its render, a prefetch — and the
  opening of its first stream is past the counts its frames carry: the page reads it as missed, and
  a copy made before it
  waits a round trip on a navigation there; where it is one a page calls for (`changed`), the page's
  floors rise and it calls once, and where it is a view let go of or a root kept again alone, it
  calls nothing, as a page that read it would not have. So a reader at the bounds of 64 views pays
  no call for the `''` the keep of a page's own root, or its prefetches, tell before its first
  stream registers — the stream registers after its first render, and the `''` a keep's own let-go
  tells comes once the section that kept is over, past the count of the frame it answered — nor
  for the first keep of a root told `''` before. What remains of it:
  - a page whose frames carry no count — a demo session's, which is told nothing; an older
    authority's — reads its first stream's count as before, only taken;
  - the call is made where nothing the reader would see changed but the count's id: an authority
    started again between the two — a Durable Object let go of while no stream of the
    application's was open, then a reload or a new tab answered of the deployment's copy from
    before, up to 30 s old — or a user's count let go of past the 10,000, another life;
  - at the bound of 64 views, a document load's keep tells `''` after its frame: the page's own
    first frames are under the count its first stream says, so as that route is first shown again
    (`<Activity>`), each root still on its first frame waits one catch-up, beside the copies;
  - a missed `''` or root kept again leaves every copy made before the page's first stream opened —
    or before a slow stream's drop — waiting one catch-up on a navigation there, whatever root it
    is of, as the page cannot tell which roots they were: of a reader whose prefetches pass the
    bound of 64, most of the copies its links' first prefetches made;
  - a frame of a life none of the page's streams said waits one too: one prefetched after the
    authority started again, before the page's streams open again.
- **How many, and for how long**: 64 of a user and 10,000 in all, the least recently used let go
  of; and 32 MiB of memory, counted above what Node was measured to take — a view's body while
  memory holds it, 2 bytes a character of its JSON, and what it read and its props, 8 bytes a
  character of theirs, and 2 KiB of its own: past it the bodies of the views used longest ago are
  let go of first, each read of its row again as it is answered, and then those views whole, rows
  and all, as what a view read cannot be let go of while it is kept. A view that would hold more
  than 1 MiB is not kept. Each is in the database too (`personal_views`), written after the
  render's answer, or in the pump's turn — its status and clocks alone where it was evaluated again
  alike, so that a page nothing changes writes one short row each check of its use, one each 20 s
  of it at most — which a
  restarted authority answers while it is ready, reading no more of the rows than the same bounds
  hold, those used last first. An answer writes nothing: the views' uses are written to their rows
  once nothing is due, at most hourly. One unused for seven days is let go of — as the authority
  starts, at most hourly after a write or once nothing is due, and as the pump finds it, which
  evaluates it no more — and one whose key is not its own, as it starts, and every one where a
  commit of an authority that knew nothing of them moved the revision past the one kept with them
  (`meta`'s `personal:revision`). A row that could not be let go of is marked dirty. Where that
  could not be written either, or an expiry's mark of the user's rows (below), the rows are trusted
  no more: first the revision they were held to is forgotten — one small write of `meta`, which may
  land where the mark did not — so that the next authority to start reads none of them; no commit
  after holds the rows to what they read, and no row is written; and behind the failure every row
  is written dirty, with the revision kept, together — tried again 1 s after it, twice as long
  after each try that fails, 30 s at most, until it lands, on a Durable Object its alarm too — which
  has the rows trusted again: each view is answered after a start once its row is written again.
- **A new build**: as it starts, an authority takes the 500 views of other builds used last, of the
  components it runs, within the seven days, of users a view of whose was used within the 24 hours,
  dirty under its own build's keys, their uses kept, and lets go of every other row of another
  build; the pump evaluates them last of what is due of their user's group, after its checks and
  its marks — a user seen within five minutes goes before others, so a view taken of a reader
  there now may go before another reader's check — those a start took that no life evaluated
  before the authority started again too, which their rows keep of no evaluation — and the bounds
  of what a start reads hold them as any.
- **A table read through a store** — of a follow's: its
  changes are a commit only once a read of the store's log tells of them, and that commit marks
  the views that read them, as any commit does; a log begun anew — a gap past the place, another
  epoch — tells of every table of the store, and marks every view that read one. So such a view is
  answered of what is kept only where a read of the logs that counted — it ended with no fault,
  every log read to the head it told of and what it told committed — or the view's own
  evaluation, where it took nothing the memo or a shared child kept from before it, began within
  two of the logs' intervals of now (`externalPollMs`, two seconds unless given): at the streams'
  pace the next read is due an interval after the last one ended, and an open page is told of a
  change within one and a read. Otherwise its answer waits for such a read — the one under way
  where it began of late, else one after it — a second at most, outside the queue; then it
  resolves its session again, which may have ended meanwhile, and asks again in one synchronous
  section. A read that fails, or is late, has the render join the queue and evaluate as any. After
  a restart nothing was read: the first answer of a view kept from before reads the logs on from
  the place the authority kept of each ([A database of follows](#a-database-of-follows)), and
  answers it where nothing of it changed. An operation that ran, or a resend of one, and a field's
  write to a row hold every user's views to a read begun after them, before the read that ends
  them begins: what the application's own SQL wrote is shown to the reader once that read is done,
  though it came after the receipt. A view of a store's table used within the memo's 30 s keeps
  the logs read at the streams' pace, as a live rendering of the memo does.
- **While nobody reads**: a kept view of a store's table, of a user seen within the 24 hours of
  the pump, keeps the logs read every 15 s once nothing holds them at the streams' pace ([A database
  of follows](#a-database-of-follows)): another user's write, or another system's, is committed at
  the next read, which marks the views it changes, and the pump evaluates them behind it with no
  request. A reader who comes back within the day finds each view no commit touched as it was,
  and each view a commit touched evaluated again already: within two intervals of a view's own
  evaluation it is answered at once; after them, the first kept render reads the logs once — the
  last read is up to 15 s old, past two intervals, and the answer is made as current as an open
  page's — and is answered with no evaluation where the read changed nothing it read; the streams'
  pace then holds for the 30 s of the use. Following keeps the place in the log too: no gap past a
  prune of an hour, which would mark every view of the store's tables at the reader's return. At
  that pace the shared children are let go of as they were whenever nothing held the streams' pace:
  a view the pump evaluates then evaluates them again, and is current as of its own evaluation.
- **What nothing notes**: what the application reads that no commit marks the change of is shown
  as of the view's evaluation — of the oldest rendering the memo handed it, and of a shared child's
  rendering, which has no time limit — up to a day before, until the check behind an answer or the
  page's stream sets it right (above), but a shared child's, which neither does: a module's own
  state; a service binding's own `fetch`; `Intl.DateTimeFormat().format()` and the other reads no
  watch sees
  (`src/server/untracked.ts`); and a read of the application's SQL (`readTables`) one component
  starts and another awaits, which settles after the first's reads joined its parent's and so
  never reaches the root's — the view may then have read a table through a store that the check of
  what it read does not see. A read a watch sees (`new Date()`, `Math.random()`) times the view,
  which is kept not at all, as before; and so does a statement that reads the database's own clock
  or chance (`datetime('now')`, `random()`, `now()`), which the client notes of each render that
  runs it ("The database's clock and chance", of PostgreSQL and of D1).
- **What the application's server expires**: `expireKept({ session })` or `expireKept({ user })` of
  the authority's client — which `expireKeptRoots` and `expireKeptRootsOfUser` call before they
  expire the deployment's cache ([Roots kept in the deployment's
  cache](#roots-kept-in-the-deployments-cache)) — marks every view the authority keeps of the user
  dirty, in its row too, whatever each read: a view of a table read through a store, of a refusal,
  of what nothing notes. It lets the memo go of the user's renderings as well, and of what a render
  under way as it is asked gives the memo of the user, as that render's turn ends: each view is
  evaluated again — by the pump behind the expiry, of nothing the memo holds, or as it is next
  rendered, after a restart as well — every component of it the user's again, and an evaluation
  under way as it is asked keeps no view, as it may have read what changed. A shared child's
  rendering, every viewer's, is no user's, and stays: a commit alone makes it dirty. It is
  synchronous and outside the queue, as a commit's mark is, and answers `ok`; of a session that
  names none — none, a demo session's, one ended or expired — it does nothing, and a reader of
  neither shape is refused (400 `INVALID_READER`). Where the storage refuses the mark of the user's
  rows, the call fails — the application's server is told (`expireKeptRoots` and
  `expireKeptRootsOfUser` reject) — the views stay dirty in memory, answered no more, and the rows
  are trusted no more until the mark is written behind it (above). Where the call never reached the
  authority, the user's tag those functions expire all the same makes the user's fence anew (above):
  the views are answered no more to the renders that present it. It is a call of the application's
  server's, over the binding or the Node authority's `POST /api/kept/expire` beside its internal
  token, as `endSession` is, and no browser's: no method of `./next` exports it. A page reaches it
  of its own session alone, through the compile's `expire` Server Function, which calls
  `expireKeptRoots` and marks its own user's views dirty — and not through `forget`, which a notice
  has a page call, and which asks the authority nothing; a user by name is the application's own
  code's to ask (`expireKeptRootsOfUser`). An operation needs none: what it commits marks what it
  changed in its commit, and what its own SQL wrote is held to the read after it (above). Of an
  authority that follows a store, it also begins a read of the logs, and holds the user's next kept
  renders to it, a second at most, before each is answered or evaluated: the write it follows may be
  one the logs were not read of yet. The memo's eviction covers the user's own renderings; the hold
  covers the shared children's, every visitor's, which only the read's commit marks — the evaluation
  would else take them and show the reader the data of before its own write — and that read makes
  the other users' answers current too. The hold lasts until a read that counted began after it, an
  operation's hold of every user's views notwithstanding; past 10,000 users held at once, every user
  is held so until the next read. Another user is not held.

`stats()` counts them: `personalViews` kept now, `personalAnswers` answered of one,
`personalRecorded` kept as a render evaluated them, `personalDirtied` made dirty by a commit, an
expiry or a check that faulted, and `personalReads` the reads of the logs a kept render waited for before its answer; of
the pump, `personalPumped` the views it evaluated with no request, `personalVerified` those of them
that were a check behind an answer 20 s or more after the view's evaluation, `personalUnannounced`
the checks that showed otherwise though nothing marked the view between — what nothing notes
changed, or a store's change its log had not told of yet: what the load of the checks buys, which
nothing acts on yet — `personalFaults` the evaluations of a mark or a new build's view that faulted, three of which let
the view go, `personalCheckFaults` the checks that faulted, each marking its view dirty,
`personalAdopted` the renders of event streams taken as their user's views, and `personalNoticed`
the views whose evaluation changed what is kept of them, each told to its user's streams, whether
or not one was open; of following while
nobody reads, `personalIdleReads` the reads of the logs made at the idle pace, and
`personalIdleChanges` those of them that brought a change: what that following costs, and what it
buys. And of the kept renders evaluated in their turn, each by why it was not answered of what is
kept — the first condition of the answer that did not hold, in this order (`personal-reasons.ts`):
`personalEvaluatedDemo` a demo session's, which keeps nothing; `personalEvaluatedUnkept` no view
kept, its first ask or one let go of; `personalEvaluatedDirty` a dirty view the pump had not
evaluated yet — a commit's mark, a read of a store's log, an expiry, a check that faulted, a new
build's taking; `personalEvaluatedAhead` one evaluated after now, of a clock set back;
`personalEvaluatedUnfenced` one 30 s old or more, to a render of no fence; `personalEvaluatedFence`
one kept under another fence than the render presents — a new deployment, the day's renewal, an
expiry of the user's tag; `personalEvaluatedAged` one a day old or more; `personalEvaluatedStale` one
of a table read through a store that no read of the logs made current — the read its answer waited
for failed, was late, or began before an operation's hold; and `personalEvaluatedBodiless` one whose
body could not be read of its row. `REACTIVE_DIAGNOSTICS=on` writes every one of them to the log, a
minute apart at most ([What the authority says of what it
follows](#what-the-authority-says-of-what-it-follows)).

Known limits, of answering a view kept for up to a day:

- **Access decided by what the authority does not follow.** A guard or a root that decides what a
  user may see by what nothing notes — a service it asks, a module's own state, a row of no table
  the authority follows — has a change of it marked by nothing. Without
  `expireKeptRootsOfUser(user)` where that access changes, a reader whose access was taken away may
  be answered the view kept for them on their next visit within the day, until the check behind
  that answer or the page's stream sets it right (`denied`, which the page hides the root on at
  once); before the decision it was thirty seconds. The application calls it wherever such an
  access changes, as it must already for its deployment's cache ([Roots kept in the deployment's
  cache](#roots-kept-in-the-deployments-cache)). An access the authority follows — a row a guard
  read through a store — is marked by the commit of the read of the store's log that tells of its
  change, which a kept render waits for where the last read is not of late, as before.
- What nothing notes is shown, in a reader's first answer after an absence, as of the view's
  evaluation, up to a day before. The check that answer asks for sets the kept view right for the
  next answer; the page's stream tells an open page that runs its script. A request that runs no
  page script — the route's payload alone — is told by neither.
- A view whose check faulted is answered of what is kept no more, in this life or the next; what
  its next use shows is unchecked for the memo's 30 s of the renderings that evaluation takes, at
  most.
- What a shared child shows that nothing notes — the compile judged it alike for every viewer — is
  refreshed by neither the check nor the stream: a ready child's rendering is taken by both, and
  has no time limit, as before this registry.
- **A revocation the authority was not told of, or whose mark the storage refused.** Where the call
  never reached the authority, or the storage refuses the mark of a user's rows that `expireKept`
  writes — and then every write behind it, and a start before any commit — the rows are read as they
  were, and nothing tells the authority otherwise. The user's tag `expireKeptRootsOfUser` and
  `expireKeptRoots` expire all the same makes the user's fence anew, so a kept root's render of any
  session of the user is answered none of those views once the deployment's cache serves the expiry:
  on the host up to 30 s after it, the regional cache's (above). What is left: a render of a
  root kept private, which presents no fence, answered of a view evaluated within 30 s before it
  (below). The call rejected, so the application's server was told; a commit in between, or any one
  of the writes landing, closes it.
- **A private root presents no fence.** A root a build of `prefetchCache: 'remote'` keeps
  private — one its route registers, say — renders inside `'use cache: private'`, in which Next.js
  nests no remote cache, so its entry reads no fence and asks `kept: true`: its views are answered
  of what is kept for 30 s of their evaluation, as every answer once was, not for the day. Giving it
  the day would take an entry that reads the session in a private function,
  the fence in a remote one beside it, and renders the root privately of both; this registry leaves
  the entry as it is.
- **The fence's costs.** The fence is the user's, keyed by the user alone, so the sessions of a user
  — devices, browsers, a sign-in again, an assertion's `expires` that moves — present the same one,
  and so do the roots: it is one function of the build's (`kept-fence.ts`) that every kept root's
  entry imports, one entry of the deployment's cache a user, not one a root. Its tag is a bucket of
  1,024 of users (`keptUserTag`): an expiry of it gives every user of the bucket a new fence, one
  evaluation of each view they next ask for. Next.js keys the cache by the build (or
  `NEXT_DEPLOYMENT_ID`), so a new deployment starts with no fence kept: every user's fence is new
  once, each view evaluated once more as it is first asked for after it, beside the pump's
  evaluation of what the build took. A fence is made anew a day after it was made: one evaluation
  more of each view the user then asks for. Each is an evaluation in its turn, as a render past 30 s
  was when an answer was bounded by thirty seconds. The fence's column is added by the store as it
  opens; a row of the Workers suite of that addition on a Durable Object's SQLite is left out, the
  Node suite's row standing for it.

Known limits, of the pump:

- A call that comes as the pump evaluates waits for that one evaluation: as long as a render of the
  view takes.
- Its row is written in its turn: on a Durable Object, an answer let out as it is written waits for
  the storage to confirm it, as one does behind any write.
- A gap in a store's log, or an expiry, marks many views at once: the pump evaluates those of users
  within the 24 hours at 20 a second at most, a user's 64 in about three seconds, each of them
  evaluated as it is asked for meanwhile.
- A user's recency after a start is that of the user's views' uses as their rows keep them, an hour
  behind at most: a user seen within the 24 hours by sessions alone, of no view used, is seen again
  at the first session of theirs, whose dirty views are then due.
- On a Durable Object, each spell of views due later arms the alarm once, which rings 2 s past the
  next due whether or not the pump got to them: an alarm's turn of the object's that finds nothing
  due does nothing.
- A view used steadily is checked behind its answers once each 20 s of its use at most, and a view
  used now and then once each use past 20 s — as many evaluations as a render past 30 s made when an
  answer was bounded by thirty seconds, and more of a view used without a pause, but behind the
  answer, where its reader waited for each before.
- A check that shows otherwise is counted and kept; it marks no component as changing alone.
- A shared child's rendering has no time limit, as before: a check takes it as a render does.

Known limits, of a table read through a store:

- SQL that reads the database's own clock or chance — `now()`, `datetime('now')`, `random()` —
  times the view, which is not kept, where the client tells the read ("The database's clock and
  chance"). What the client does not see of it — a column's stored text `'now'` that a function of
  a date reads as the statement runs, a function declared `STABLE` or `IMMUTABLE` whose body reads
  the clock — is what nothing notes: such a view is kept, and answered for a day at most from its
  evaluation, checked behind each answer past 20 s.
- Another user's write the authority did not make is shown once a read of the logs tells of it:
  within two intervals and a read, as an open page shows it.
- A render of what the memo, or a shared child, kept from before a write the logs were not read
  of yet shows it as it was, as any render does; the view kept of it is marked by the read that
  tells of the write. So the render an operation's answer carries, where the read after it was
  late past the render's own second too, and a kept render after `expireKept` whose read was as
  late, may show the data of before the write until that read is done — as before this registry.
  A render that is not kept, and a site's `view`, take the memo as before.
- While the stores' logs cannot be read, a user held by `expireKept` waits a second at each kept
  render before it evaluates, until a read counts.
- A kept render whose read failed or was late evaluates, and is answered: what it shows may be
  what the memo or a shared child kept of before a write the logs were not read of yet, and the
  deployment's cache (`prefetchCache: 'remote'`) keeps that answer for its lifetime, as any
  render's ([Roots kept in the deployment's cache](#roots-kept-in-the-deployments-cache)).
- A cost: each operation that ran, and each field's write of a row, holds every user's views of a
  store's tables until a read begun after it is done. Where operations end more often than a read
  of the logs takes, each kept render of such a view waits for a read, and evaluates where the
  read is late — for every user, not the writer alone.
- Following while nobody reads lasts 24 hours from the last sight of a user as the user had such a
  view kept: a view let go of since — the bounds, the seven days, an evaluation that read no store
  — keeps the logs read until then all the same.
- At the idle pace a shared child that read a store's table is let go of after each turn of the
  queue, as nothing holds the streams' pace: each view the pump evaluates after a read evaluates the
  child again, where one evaluation of it would do.
- On a Durable Object, the reads every 15 s are each a start of the object where it was let go of
  between two, as it may be once nothing is pending; how often it is, on the platform, is not
  measured here.

### In Node

`startAuthority({ programs, operations, database, buildId, stateDir, port, token })` starts the
engine (`app.sqlite` under `stateDir`, or in memory) behind an HTTP server on a loopback address,
which answers a loopback host alone:

| Route                                                      | What                                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `POST /api/render` with `{ root }`                         | A root's render: `{ status, tree, frame }`                                     |
| `POST /api/update`, `POST /api/operate`                    | A write to a field; a server operation                                         |
| `GET /api/events?subscription=`                            | A root's event stream                                                          |
| `POST /api/session` with `{ user }`, `DELETE /api/session` | The demo's sign-in, and sign-out                                               |
| `POST /api/kept/expire`, of the session or with `{ user }` | The user's kept views marked dirty ([Personal views](#personal-views))         |
| `GET /api/config`, `GET /api/stats`                        | The protocol, the build, the components and operations; the engine's counts    |
| `GET /internal/stats`                                      | The engine's counts, and the streams open                                      |
| `POST /api/shared/render`, `POST /api/gate`                | A route's root as its page renders it; a gate's answer, as JSON                |
| `POST /api/guard` with `{ route, url }`                    | A route's guards for the session: `pass`, `refused`, or a guard's own response |
| `GET /api/shared/events?view=`                             | A shared view's event stream                                                   |
| `GET`, `HEAD /internal/gate`                               | The edge's route gate: the visitor's request, its URL in `x-upwind-gate-url`   |
| `GET /health`                                              | Open to anyone: health                                                         |

Every `/api/` and `/internal/` route takes the internal token (`x-reactive-internal`), which the
application's server holds and a browser never does; the authority makes one where it is given none,
and refuses an empty one as it starts. The session travels as the cookie the application's server
hands on. A body is one JSON object of 1 MiB at most, which every call either host lets through
fits in. RPC root requests count the complete root envelope against the same body limit before
normalization allocates its JSON: array holes and own `undefined` array entries count as `null`, alongside separators, escaped keys
and text, and UTF-8 bytes. Carried array entries holding `undefined` pass validation and normalize to `null`, so RPC and HTTP carry the same values at the same byte and character limits. Strict application JSON still refuses an undefined array entry. Authority canonical serialization also visits own data index descriptors through the original array length. Nested list arrays keep their indexed values without calling subclass entries methods, iterators or inherited indexed getters; holes and undefined slots normalize to null. Validated rendered element and module props are copied through own data descriptors before rendered-kind checks and serialization. Nested array holes and undefined entries become null without inherited indexed getters, iterators or toJSON hooks. Object key order and own prototype-named keys remain intact, and ambiguous rendered values still refuse. Ordinary element and module JSON props also refuse `kind: "shared"` and `kind: "deferred"` at any depth: these spellings identify rendered nodes, not carried data. View and part containers must have plain or null prototypes and enumerable own string data entries before traversal; accessors and symbol or hidden metadata refuse without executing getters. Site inputs keep their existing independent JSON depth and view size/count limits. Carried arrays are validated through their own data index descriptors: holes become null without consulting inherited indexed values, getters or traversal methods. Own accessors still refuse without evaluation, and the same size limits apply. A fault answers 500 with no message of the
application's, and is written to stderr. The authority is a local test bench, never to be exposed.

## On Cloudflare

`authorityObject({ buildId, database, middleware, operations, programs, routes, sessions }, options)`
is the authority as a Durable Object class: the compile's registry — its routes and their
middleware's guards with it, without which no route is shared and no route middleware's guard
runs; `shareViews: false` among it renders every route for each request, as it does on the Node
authority; `sessions`, which the registry of an application with its own session source says
`'asserted'` ([The application's own sessions](#the-applications-own-sessions)), admits the
sessions it asserts, and of none the engine runs the demo's — and, as its options, the
application's `onError` and how often a store's log is read (`externalPollMs`). Of a database of `reactiveDb`'s, its stores are the database's own, and the
object makes the database's change log as it starts, where its D1 holds it not as `captureSql()`
makes it, and arms an alarm to prune it; of one of `followedDb`'s, they are its follows'
([A database of follows](#a-database-of-follows)), and the object makes nothing of them and arms
no alarm for them as it starts, but the reads of their logs following needs. An object whose
follows' D1 is made of its environment is a class of the one `authorityObject` answers, whose
constructor connects them before `super(ctx, env)`
([Drizzle tables in D1](#drizzle-tables-in-d1)). The compile writes the module of the application
alone, `.reactive/durable-object.mjs`, whose class `ReactiveAuthority` is `authorityObject` of its
registry, for a host to register. An application that needs more than the registry — a constructor
of its own — writes a module of its own, which its host registers
by its path; it starts from what the compile's object is, handed the registry whole:

```ts
import { authorityObject } from '@arkorlab/reactive-state/cloudflare';

import * as application from '../.reactive/authority.mts';

export const ReactiveAuthority = authorityObject(application);
```

A module that picks the registry's exports one by one drops what it leaves out: without
`sessions`, an application of its own session source starts the engine on the demo's sessions, and
its signed-in users are none to it.

It checks what it is given as the Worker loads — the programs (`registryOf`), and the database
(`definitionOf`) — so that a mistake fails the upload rather than the first request. One object,
`AUTHORITY_OBJECT_NAME` (`authority`), is the whole authority: the engine the Node authority runs,
over the object's own SQLite. It runs in workerd with `nodejs_compat`, for `node:crypto` and for the
`node:async_hooks` the application's code reads the authority through, plus `node:util` for direct
Proxy identity checks. Its bundle imports nothing else of Node's: the engine's own files may import no other built-in (`eslint.config.ts`),
and a test bundles both fixtures' objects as a host does, with the application's modules and
nothing of the browser's, and pins what they import.

- **Its RPC methods** are the client contract's (`AuthorityClient`): `login`, `logout`, `render`,
  `view`, `update`, `operate` and `events`, and the shared views' and shells' `renderShared`,
  `sharedEvents`, `guardRoute`, `gate` and `shellResume`, each answering a `Result`; and `stats()`.
  A gate's question and a resume cross the RPC with no word of whether their visitor still waits,
  which the Node authority's HTTP host reads off the connection: a Durable Object decides and
  renders one whose visitor left, cut by the 20 and 15 seconds its host waits alone. Its `streams` counts session and shared-view event streams together;
  `sharedStreams` counts the shared subset. An authenticated shared-stream HEAD opens neither.
  Each reads what crossed the RPC for the fields it names alone (`rootOf`, `fieldOperationOf`,
  `operationCallOf`). An error thrown across RPC reaches the caller as an `Error` of another class
  — its `status` and `code` go with it only under `enhanced_error_serialization`, the default from
  the 2026-04-21 compatibility date — so a refusal is an answer, and anything else thrown is a
  fault, which the caller reads as an outcome it does not know.
- **`events`** answers a byte stream, written as the Node authority writes its own and pulled by its
  reader. It listens for commits before its first render. Each pull waits for a commit that may
  change what the root renders, for the heartbeat — due 15 s after the stream last said anything —
  or for the session's expiry, whichever comes first, and renders the root once for however many
  commits came meanwhile. The wait holds nothing of the engine's queue, and no timer of its own
  keeps the object in memory; an open stream does.
- **Its site** is `REACTIVE_SITE_URL`, with `REACTIVE_ENGINE_TOKEN` and, where both are set,
  `REACTIVE_ACCESS_BYPASS` in the header `REACTIVE_ACCESS_BYPASS_HEADER` names: what it asks for the
  pages a shared view's artifacts are made of. An object of no site, or of no token, shares no view,
  as a shared view's artifacts are made of its site's pages: each route renders for its request.
- **Its one alarm** reads what it follows, and prunes the change log of a database it opened at
  most every ten minutes: an armed alarm only ever moves earlier.

`bindingClient(namespace, { deployment, timeoutMs })` is how an application's server reaches the
object: typed by its shape, so that code `next build` evaluates in Node never imports
`cloudflare:workers`; a stub for each call; and a call that throws — the object reset, overloaded,
or never reached — or is not answered within 15 s answered 503 `AUTHORITY_UNAVAILABLE`, an outcome
nobody knows, with a stream answered late cancelled. `httpClient({ url, token, timeoutMs })` reaches
the Node authority the same way, every exchange timed whole but an event stream's, of which the
opening alone is.

## Limits

This is a subset with a purpose — to run an application of the kind `fixtures/next-project-todo` is
end to end on its own code — not a general framework. `manifest.json` names four of these in every
build (`limitations`).

- **Components.** One to a file, under one source directory, beside nothing but imports. Props are
  one destructured parameter with no defaults, and JSON at run time, but for the nodes the
  authority renders (`children`, a prop typed as React's node).
- **States, slots and sites.** States and browser constants are declared in source order after the server part. A reactive
  component a component with state renders goes into a slot where nothing around it reads a browser
  value, and is a dynamic site of the local states it reads otherwise — once, or for each item of a
  keyed `.map()`; neither stands in any other function of the browser's
  (`reactive-children-in-slots-or-sites`). What a page sends a site is checked as the JSON kinds of
  its states' first values — a list's items for their keys and as JSON — not as the application's
  types (`site-inputs-checked-by-json-kind`).
- **What a site's values are computed of.** What a dynamic site reads of the browser's values is
  computed again by the authority, of the local states it is made of, held to a grammar of values
  ([Dynamic sites](#dynamic-sites)), which makes nothing larger than the inputs a view sends but by
  what its code makes of them, each value of which — what a call answers, what a `+`, a template,
  an array or an object makes, what a function a method is given answers — counts, with its size,
  against the 262,144 steps a call of a site's function may spend (`VIEW_LIMITS.steps`). What the application's
  `shared` modules compute of the inputs, and what a method does within one step — a search of an
  array in a `.map()` — cost the authority what they cost, of inputs within 2048 bytes of JSON: the
  compile neither rewrites nor counts what a `shared` function does — it counts what one answers —
  which runs as the application wrote it,
  as a Server Function does of what a request sends — bound what it does of what it is given there,
  `'x'.repeat(count)` of a count a view sends among it. What a `shared` module exports is read as the value it is, whose members the compile
  cannot tell: an export of `Array` itself is `Array` under another name, and a symbol a `shared`
  module or the server part hands a site — `Symbol.isConcatSpreadable`, `Symbol.iterator`, an
  object that holds one — changes what the language's methods do of what holds it, as the
  application's code does; what a site's code makes of one — `{ ...shape, [spread]: true }` —
  counts the elements its `length` says it holds before any method reads them, and a site's code
  reaches no symbol of its own.
  A list's item is rendered of the item, beside what the authority has, and its inputs — the whole
  array — travel in every binding issued inside its items, within a token's 4096 characters.
- **Identity.** A component is found again by its place: the region of its parent it stands in, and
  its rank among its parent's components of its component and key there. One with no key that a
  condition moves among such siblings is another instance: a write on its way to it may be refused
  (409), and a site it shows asked for again.
- **Custom hooks.** `function` declarations named `use…`, in `.ts` or `.tsx` modules under the
  source directory. A parameter a state is declared with as it is takes from each caller a field's
  reference, or a value of the page's for a local state, which the authority evaluates at every call
  (`hook-state-parameters-from-the-server`); it takes no default, and is no optional one. A hook
  that declares a state is declared once: of overloads, the copy the browser runs would type each
  parameter a state is declared with apart from the signatures it is called by.
- **A preparation.** What an application's server prepares for an operation (`prepareOperation`) is
  JSON of 4 KiB at most in UTF-8, as is the change an operation asks the session for.
- **Updates.** An `apply` captures top-level names alone — props, states' values, constants that are
  no function, a hook's parameters — never a handler's local, such as `event`; each typed, all of
  them JSON of 4 KiB at most. It reads `shared` modules and globals, and nothing else.
- **What is checked.** A library is imported on one side of each component, but a hook's copy and a
  component's server part may each import one, and what a module imports in turn is not followed:
  the compiler checks a component's own imports. The build's id covers the application's own files,
  not its packages (`packages-outside-build-id`).
- **Shared views on the host.** Its edge binds no route gate yet, so its deploy declares none:
  a shared route's page renders in the Function for each request, from the view the authority
  evaluated once — nothing of the application's is evaluated again for a request — and the
  artifacts the authority makes of each generation are read by nothing there. On a local stack the
  edge asks the gate. A build with `i18n` declares none either, and an
  application with a proxy shares no route at all.
- **What route middleware is around.** The registered routes under its directory — a page that
  renders a reactive root, a page that renders none, a route handler (`route.ts`) — and the
  compile's own route. A page of no reactive root and a route handler are delivered as a route of
  the request's is ([Delivery](#delivery)): the envelopes run around every request of them, and a
  guard, where there is one, is asked first. What Next.js serves besides — its own paths
  (`/_next/…`), a URL no route matches, and the metadata files — is served as Next.js serves it,
  with no envelope around it.
- **Shared routes.** One set of params is one view, each param one segment; a view observed in the
  last day is kept current, a thousand at most. What a guard or a root reads of the database is
  followed; what it reads of anything else makes the route the request's, a statement that reads
  the database's clock or chance — `random()`, `unixepoch()`, `now()`, a view of them — too, as
  the client tells it of its plan and its words.
- **Persistent state.** A column of a row of the application's tables — text of 2000 UTF-16 units
  at most, boolean, safe integer — that a condition names whole by a key ([Binding a
  row](#binding-a-row)). A field write never makes a row: a server operation's own statement does.
- **Queries.** The application's own SQL, of its Drizzle, of any shape a render may read
  ([Drizzle tables in PostgreSQL](#drizzle-tables-in-postgresql),
  [A database of follows](#a-database-of-follows)).
- **Text.** The last write of a field wins: text is not merged character by character, so two people
  typing into one title at once see one of them win.
- **Writes.** A field at a time, or a server operation's one transaction; one write in flight for
  the page, and 64 waiting at most; while offline, a `set` waits — the newest of each run of one
  field's — and nothing else does.
- **Server operations.** Arguments are JSON or a form's text, never a file; the result is JSON, or
  `null`; what an operation reads is not followed.
- **Rendering again.** A newer frame renders the whole root again, for the view the page shows, not
  only the component whose field changed; a server operation that ran renders the route
  (`refresh()`), which the root shows where it was rendered for what the page shows.
- **Writes and the router.** A field write, a server operation and a view are Server Functions,
  which Next.js runs one at a time with the router's own work: while a write is on its way, its page
  renders nothing newer, and shows what another session changed once the write is answered, and a
  site the page opened meanwhile waits in its fallback as long. Kept as it is: the same queue keeps
  a write on its way ahead of an operation the page starts after it — a title sent, then the to-do
  moved. A `set` still waiting in the page's store behind it is not on that queue yet, and goes
  after the operation.
- **Transport.** Server-sent events and HTTP, one event stream for each `LiveRoot`; no WebSocket.
  The page hands the browser the stream's path where the site serves it, as an `EventSource` is
  given no base path: `/api/reactive-state/events` under the build's `basePath`, in its
  `trailingSlash` form.
- **Size of a render.** 2000 components, 64 deep; a root's props short enough for its tokens' 4096
  characters; a view of 64 parts, 16 sites each and 2048 bytes of JSON in UTF-8; 16 items a list.
  A shell of 1 to 64 parts and of page headers that leave room in the 64 KiB the edge reads of a
  gate's answer's header, of params short enough for the token of a visitor's resume: the view is
  the request's otherwise, or the visitor let through to the page.
- **Where the authority runs.** One Node process on loopback, or one Durable Object: every session
  of the application in one queue, each call 5 s at most (a server operation awaits outside it);
  a loop that never ends holds the Node authority.
- **What is kept.** Operations until their session ends; 10,000 renderings in the memo, 30 s each
  at most.
- **Sessions.** The demo's `alice`, `bob` and `carol`, chosen without a password. One
  `reactive_session` cookie per host name, whatever the port: one application per host name. Or
  the application's own, which its server asserts (`--session`): a stream renewed every five
  minutes at most.
- **Builds.** Turbopack alone. No watch mode: through the adapter, `next build` and `next dev`
  compile the application as they start — one that runs no authority too, which Next.js then
  renders alone — and with `withReactiveState` alone, or the CLI, compile after a component
  changes. The compiler runs on TypeScript 7.1.2. `fixtures/next-reactive-drizzle`'s
  `pnpm dev` compiles and starts its authority again as its sources change; in development, a call
  to a Node authority whose port refused it tries again for ten seconds meanwhile.
- **Consistency with PPR.** A shell's resume renders its parts only while the shell's generation is
  the view's current one, at the revision the queue holds then; otherwise the page renders the
  root again. A route under route middleware is no shell:
  its delivery route renders it for each request, as the fifth version did.

Of a route's judgement, which the closed rules answer since the switch ([What a compile
registers](#what-a-compile-registers)), a write through each element of a `Set` a `let` holds, or
of one a condition answers, whose `forEach` is called is a write of what the `Set` was made of;
but a `Set` handed whole to a function of the application's that loops over it, one a formal
holds whose `forEach` is called, a `Set` or a list filled after it is made (`set.add`,
`list.push`) and then iterated, and a place of a copy `filter` makes of what an imported
`Object.values` answers are not read, and where what they write is a member of a function another
module holds, the route stays shared (a known limit of the rules).
