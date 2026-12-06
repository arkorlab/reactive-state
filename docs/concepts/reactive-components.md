# Reactive components

A reactive component is a React component in a file whose name ends in `.reactive.tsx`. It looks like
a Server Component that can also hold state. The compiler reads it in three parts, and each part has
its own rules.

```tsx title="src/components/todo-editor.reactive.tsx"
import { useReactiveState } from 'framework/react';

import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanEditTodo } from '@/permissions';
import { TextInput } from '@/ui';

export default async function TodoEditor({ projectId, id }: { projectId: string; id: string }) {
  // 1. The server part.
  const user = await requireUser();
  await assertCanEditTodo(user, projectId, id);
  const ref = db.todos.ref(id);

  // 2. The states.
  const [title, setTitle] = useReactiveState(ref.title);
  const [expanded, setExpanded] = useReactiveState(false);

  // 3. The JSX.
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

- One component per file, as its **default export**: `export default function Name` (or
  `async function`, where its server part awaits), with a name. The file holds imports and the
  component, nothing else: no other function, constant or `type`. Put helpers and types in a module
  of your own (a shared, client or server module, by who runs them: see [Modules](modules.md)).
- It takes its props as one destructured parameter, without defaults or a rest, and no type
  parameters.
- Its **id** is its path under your source directory without `.reactive.tsx`:
  `src/components/todo-editor.reactive.tsx` is `components/todo-editor`.
- Import your own modules with your path alias (`@/…`), not with a relative path: the compiler writes
  its outputs elsewhere, where a relative path would name another file.
- Import `useReactiveState` from `framework/react`. The package's server functions (`requireUser`,
  `forbidden`) may be imported directly from `@arkorlab/reactive-state/server` or through modules of
  your own, as the fixture's `@/auth` does.

## 1. The server part

Everything before the first state is the server part. It runs on the authority, for the session of
the request:

- await the session's user (`requireUser()`, `currentUser()`);
- check access with your own helpers, which call `forbidden()`;
- read the database (`db.todos.get`, `findMany`, `count`) and compute what the JSX shows;
- pick the fields the states bind (`db.todos.ref(id)`).

Values the server part computes stay on the authority. A component **without state** may render
them in its JSX, because the authority renders all of that JSX. A component **with state** may not
read them in its event handlers or its own markup: that JSX runs in the browser. It may hand them as
props to a reactive child, which the authority renders, or start a state from one
(`useReactiveState(user.name)`), which sends that value to the page. Otherwise pass what the browser
needs as props from a stateless parent.

```tsx
// A stateless root may render what its server part read.
export default async function ProjectBoard({ projectId }: { projectId: string }) {
  const user = await requireUser();
  const access = await requireProjectAccess(user, projectId);
  return (
    <main>
      <h1>{access.project.title}</h1>
      <TodoWorkspace projectId={projectId} />
    </main>
  );
}
```

> [!IMPORTANT]
> The server part is also the write rule. Before the authority accepts a write through one of this
> component's setters, it runs the server part again for the writer. Put the check for **changing**
> the data in every component that has a setter.

## 2. The states

`useReactiveState` takes either a field reference or an initial value:

- `useReactiveState(db.todos.ref(id).title)` binds a **field state**. Its value is the record's, as
  the authority holds it; its setter writes the record.
- `useReactiveState(false)` holds a **local state**, the page's own, as `useState` does.

States come after the server part, at the top level of the component or of a custom hook it calls,
each declared as `const [value, setValue] = useReactiveState(…)`, one after another with nothing
between them. After them come only `const` declarations, which the browser computes, and one `return`
of the JSX: no `if`, no `let`, no early `return`.
See [State and updates](state.md) for setters, updates, custom hooks and what an initial value may
be.

## 3. The JSX

The component returns JSX. What it may contain:

- **Intrinsic elements** (`<section>`, `<input>`) with props and event handlers.
- **Client Components** from your `'use client'` modules (`<TextInput>`), with JSON props, React
  nodes and functions of the browser's (setters, handlers).
- **React and Next.js components** (`<Suspense>`, `<Link>`).
- **Reactive children**: other `.reactive.tsx` components, with JSON props and `children`. The
  authority renders each, with its own server part, in the same call.
- **Server operations**, as form actions: `<form action={deleteTodo.bind(null, projectId, id)}>`.
  The fixture keeps its forms in a component without state (`TodoCommands`), which its stateful
  `TodoEditor` renders: each component then does one job.

Event handlers run in the browser. They may read props, states, setters, constants computed of
those, client modules and shared modules. Call a setter from an event handler, never while the JSX is
built. On an intrinsic element, wrap it: passed bare, it would be handed the event.

```tsx
<input onChange={(event) => setTitle(event.currentTarget.value)} />   // takes
<input onChange={setTitle} />                                          // refused: writes the event
<TextInput onChange={setTitle} />                                      // takes: your component's prop
```

## Reactive children

A reactive component may render others. Their props are JSON (text, numbers, booleans, `null`,
arrays and plain objects) or React nodes:

```tsx
<ProjectAccess projectId={projectId}>
  <ProjectContent projectId={projectId} initialFilter={filter} />
</ProjectAccess>
```

`children` lets a component wrap others, as `ProjectAccess` wraps the content in an access check.

Where a stateful component renders a reactive child with a value of its local state, that child is
a **dynamic site**: the authority renders it again when the value changes. A site may be:

- a child under a condition: `{expanded && <TodoCommands projectId={projectId} id={id} />}`;
- a child whose props read a local state: `<TodoList filter={filter} />`;
- a list, from a keyed `.map()` of a local state: `panels.map((panel) => <TodoDetails key={panel.panelId} id={panel.todoId} />)`.

A site is rendered of its inputs alone, so the compiler holds it to a few rules: no spread props, no
children (between its tags or as `children`), keys of text or numbers, and inputs of JSON. A list's
site is the element a keyed `.map()` callback returns, with no condition inside the callback and no
list inside it, and no site stands inside an event handler. A page shows at most 16 dynamic sites in
one stateful component and 16 items in one list, and the local-state inputs one view request sends
take 2,048 bytes of JSON at most (see [Limits](../reference/limits.md#dynamic-sites-view_limits)).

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

A page may render several roots; each is followed on its own.

## Composition patterns

- **Access wrapper.** A stateless component that checks access and renders `children`
  ([`project-access.reactive.tsx`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/project-access.reactive.tsx)).
- **Read or edit.** A stateless parent that renders an editor for editors and a read-only view for
  everyone else, from one permission read
  ([`todo-details.reactive.tsx`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/todo-details.reactive.tsx)).
- **Commands apart.** Forms that call server operations, in a stateless component of their own,
  rendered by the stateful editor
  ([`todo-commands.reactive.tsx`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/todo-commands.reactive.tsx)).
- **Layout.** A stateless component that only lays out `children` and a title
  ([`project-layout.reactive.tsx`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/project-layout.reactive.tsx)).

## Names the compiler reserves

Inside a component, do not declare `$`, `part`, `sites`, `useSites`, `stateOf`, `localOf`, `slotOf` or
`__proto__`, and do not import anything under a name the outputs declare (`update`, `view`, `props`,
`component`, `elements`, …): the compiled outputs use them. Do not declare a top-level name again in a nested scope (a parameter named like a top-level
constant): the compiler reads a name as one binding per component.
