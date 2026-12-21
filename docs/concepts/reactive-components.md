# Reactive components

A reactive component is a React component in a file whose name ends in `.reactive.tsx`. It looks like
a Server Component that can also hold state. The compiler reads it in three parts, and each part has
its own rules.

```tsx title="src/components/todo-editor.reactive.tsx"
import { useReactiveState } from '@arkorlab/reactive-state';
import { and, eq } from 'drizzle-orm';

import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanEditTodo } from '@/permissions';
import { todos } from '@/schema';
import { TextInput } from '@/ui';

export default async function TodoEditor({ projectId, id }: { projectId: string; id: string }) {
  // 1. The server part.
  const user = await requireUser();
  await assertCanEditTodo(user, projectId, id);
  const todo = db.todos.where(and(eq(todos.id, id), eq(todos.projectId, projectId)));

  // 2. The states.
  const [title, setTitle] = useReactiveState(todo.title);
  const [expanded, setExpanded] = useReactiveState(false);

  // 3. The browser part.
  return (
    <section>
      <TextInput aria-label="Title" value={title} onChange={setTitle} />
      <button type="button" onClick={() => setExpanded((open) => !open)}>
        Details
      </button>
      {expanded && <p>Only this page sees this panel open.</p>}
    </section>
  );
}
```

## The file

- One component per file, as its **default export**, a named function (`async` where its server
  part awaits). A build with an authority takes nothing else beside it but imports. Put helpers and
  types in a module of your own (a shared, client or server module, by who runs them: see
  [Modules](modules.md)).
- It takes its props as one destructured parameter, without defaults or a rest, and no type
  parameters. Props are JSON, except the nodes the authority renders: `children`, and a prop typed
  as React's `ReactNode`.
- Its **id** is its path under your source directory without `.reactive.tsx`:
  `src/components/todo-editor.reactive.tsx` is `components/todo-editor`.
- Import your own modules with your path alias (`@/…`), not with a relative path: the compiler writes
  its outputs elsewhere, where a relative path would name another file.
- Import `useReactiveState` by name from `@arkorlab/reactive-state`: the compile replaces the
  import. The package's server functions (`requireUser`, `forbidden`) may be imported from
  `@arkorlab/reactive-state/server` or through modules of your own, as the fixtures' `@/auth` does.

The full list of what the compiler accepts and refuses is
[What it accepts, and what it refuses](../../packages/reactive-state/README.md#what-it-accepts-and-what-it-refuses).

## 1. The server part

Everything before the first client hook is the server part, or the whole body where the component
has none. It is your own code, run as written by the authority for the session of the request:

- await the session's user (`requireUser()`, `currentUser()`);
- check access with your own helpers, which call `forbidden()`;
- read the database with your own Drizzle (`orm`) and compute what the JSX shows;
- name the row each state binds (`db.todos.where(…)`);
- return early: `TodoDetails` returns a `<p>` for a to-do that is gone.

Values the server part computes stay on the authority. A component **without client hooks** may
render them in its JSX, because the authority renders all of that JSX. A component **with state**
may not read them in its event handlers or its own markup: that JSX runs in the browser. It may
hand them as props to a reactive child, which the authority renders, or start a state from one
(`useReactiveState(user.name)`), which sends that value to the page. Otherwise pass what the browser
needs as props from a stateless parent.

> [!IMPORTANT]
> The server part is also the write rule. Before the authority accepts a write through one of this
> component's setters, it runs the server part again for the writer. Put the check for **changing**
> the data in every component that has a setter.

## 2. The states

A state is declared with its own `const [value, setValue] = useReactiveState(input)`, or with
`const [value] = useReactiveState(input)` where it is only read, at the top level of the component
or of a custom hook it calls. What the input is decides what the state is:

- `useReactiveState(todo.title)`, of a row of your Drizzle schema, binds a **persistent state**. Its
  value is the column's, as the authority holds it; its setter writes the row.
- `useReactiveState(false)` holds a **local state**, the page's own, as React's `useState` does;
  `useReactiveState(list)` of a list the server part read starts one from it.

Constants of the browser may stand between states, and so may React's own `useState`. See [State and
updates](state.md) for setters, updates, custom hooks and what an input may be.

## 3. The browser part

The rest is the browser's: `const` declarations, `useEffect` calls, and the JSX the component
returns. After the last hook, `if`, blocks and early `return` are allowed too, as long as every path
returns a value; see [Branches after the last
hook](../../packages/reactive-state/README.md#branches-after-the-last-hook). What the JSX may
contain:

- **Intrinsic elements** (`<section>`, `<input>`) with props and event handlers.
- **Client Components** from your `'use client'` modules (`<TextInput>`), with JSON props, React
  nodes and functions of the browser's (setters, handlers).
- **React and Next.js components** (`<Suspense>`, `<Link>`).
- **Reactive children**: other `.reactive.tsx` components, with JSON props and `children`. The
  authority renders each, with its own server part, in the same call.
- **Server operations**, as form actions: `<form action={deleteTodo.bind(null, projectId, id)}>`.

Event handlers run in the browser. They may read props, states, setters, constants computed of
those, client modules and shared modules. Call a setter from an event handler, never while the JSX is
built. On an intrinsic element, wrap it: passed bare, it would be handed the event.

```tsx
<input onChange={(event) => setTitle(event.currentTarget.value)} />   // takes
<input onChange={setTitle} />                                          // refused: writes the event
<TextInput onChange={setTitle} />                                      // takes: your component's prop
```

> [!WARNING]
> By the time the browser evaluates a branch it has already received the props, the evaluated states
> and the authorized bindings it reads, so a branch cannot keep them private. Check access before the
> first client hook.

## Reactive children

A reactive component may render others. Their props are JSON (text, numbers, booleans, `null`,
arrays and plain objects) or React nodes:

```tsx
<ProjectAccess projectId={projectId}>
  <ProjectContent projectId={projectId} initialFilter={filter} />
</ProjectAccess>
```

`children` lets a component wrap others, as `ProjectAccess` wraps the content in an access check.
What a stateful component's JSX renders of the authority's, where nothing around it reads a value of
the browser, goes into a **slot** the authority fills.

Where a stateful component renders a reactive child with a value of its local state, that child is
a **dynamic site**: the authority renders it again when the value changes. A site may be:

- a child under a condition: `{expanded && <TodoCommands projectId={projectId} id={id} />}`;
- a child whose props read a local state: `<TodoList filter={filter} />`;
- a list, from a keyed `.map()` of a local state:
  `panels.map((panel) => <TodoDetails key={panel.panelId} id={panel.todoId} />)`.

A site is rendered of its inputs alone, so the compiler holds it to a few rules: no spread props, no
children (between its tags or as `children`), keys of text or numbers, and inputs that are JSON. A
list's site is the element a keyed `.map()` callback returns, and no site stands inside an event
handler. A part of the page shows at most 16 dynamic sites and 16 items in one list, and the inputs
one view request sends take 2,048 bytes of JSON at most (see
[Limits](../reference/limits.md#dynamic-sites-view_limits)). The rules for what may reach a site
are in [Dynamic sites](../../packages/reactive-state/README.md#dynamic-sites) and [What a state may
start from](../../packages/reactive-state/README.md#what-a-state-may-start-from-and-a-site-be-given).

## Roots

A **root** is a reactive component a page (or any non-reactive component) renders:

```tsx title="src/app/projects/[projectId]/page.tsx"
import Project from '@/components/project.reactive';
// …
return <Project projectId={projectId} filter={filter} />;
```

The page imports the source; Turbopack hands it the root entry the compile wrote in its place. A root
is rendered in one authority call with everything below it, inside a `LiveRoot` that keeps it
current. Its props are JSON. Wrap a root that reads the session in `<Suspense>`: it renders for each
request.

## Composition patterns

The project fixture's components show four: an **access wrapper** that checks access and renders
`children` ([`project-access`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/project-access.reactive.tsx)),
**read or edit** chosen by a parent from one permission read
([`todo-details`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/todo-details.reactive.tsx)),
**commands apart**, forms in a stateless component the stateful editor renders
([`todo-commands`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/todo-commands.reactive.tsx)),
and a **layout** of `children` and a title
([`project-layout`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/project-layout.reactive.tsx)).

## Names the compiler reserves

Inside a component, do not declare `$`, `part`, `sites`, `useSites`, `stateOf`, `localOf`, `slotOf` or
`__proto__`, and do not import anything under a name the outputs declare (`evaluate`, `States`,
`update`, `view`, `props`, `elements`, …): the compiled outputs use them. Declare each top-level
name once: do not declare it again in a nested scope (a parameter named like a top-level constant).

Where no authority runs, the same components are written with React's `useState`; see [A build
without an authority](../guides/no-authority.md).
