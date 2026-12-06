# State and updates

`useReactiveState` is the one hook of a reactive component. Given a reference to a database field,
it binds that field; given anything else, it holds a value of the page's own, as `useState` does.

```ts
import { useReactiveState } from 'framework/react';

// Field state: the record's value, written through the authority.
const [title, setTitle] = useReactiveState(db.todos.ref(id).title);

// Local state: the page's own value, as `useState`.
const [expanded, setExpanded] = useReactiveState(false);
```

Its types:

```ts
type StateSetter<T> = (next: T | ((value: T) => T)) => void;

function useReactiveState<T extends Value>(field: FieldRef<T>): [T, StateSetter<T>];
function useReactiveState<T>(initial: T | (() => T)): [T, StateSetter<T>];
```

## Field states

A field reference names one field of one record:

- `db.<table>.ref(id).<field>` for a [table the authority keeps](../guides/database.md);
- `db.<table>.where(eq(table.id, id)).<column>` for a row of [your own Drizzle
  schema](../guides/drizzle.md#bind-a-row-to-a-state).

A field holds text, an integer or a boolean. The value a field state shows is the one in the frame
the page shows, or the page's own pending write on top of it.

### Setting a value

```tsx
<input value={title} onChange={(event) => setTitle(event.currentTarget.value)} />
```

The page shows the new value at once. The authority replays the component's server part for the
writer, checks the value against the field, and commits it. Two people setting the same field: the
later commit wins, and both pages then show it.

A page sends its writes one at a time. A `set` not yet sent gives way to a newer `set` of the same
field, and at most 64 writes may wait unconfirmed. While the page is offline, a `set` waits to be
sent, and an update is refused.

### Updating from the current value

```tsx
<button onClick={() => setEstimate((current) => addEstimate(current, step))}>+{step}</button>
```

A function passed to a field's setter is an **update**. The compiler finds it, registers it under an
id, and replaces it in the Client Component with a call by that id. The page runs it on the value it
shows, as a prediction; the authority runs it on the value it **holds**, and that result is the one
committed. Two people adding at once both count.

An update must be something both sides can run and get the same answer from:

- it reads the current value, what it **captures**, your **shared modules** (modules that import
  nothing but other shared modules and types) and the language's globals, and nothing else: never a
  server module, `db`, or a value the server part computed;
- what it captures (`step` above) is a prop, a state's value, a `const` of the component that is not
  a function, or a hook's parameter, of a JSON type the compiler can write, and 4,096 characters of
  JSON at most; never a value computed inside the event handler;
- it captures no function, even one the component declares: a helper it calls lives in a shared
  module.

The page's run is a prediction. Where an update reads the time or chance (`Date.now()`,
`Math.random()`), the page may show a value for a moment that the authority does not commit: the
authority's result is the one kept, and the page adopts it with the next frame.

> [!NOTE]
> The values an update captures are the page's to send, like the value of a `set`. The authority does
> not compute them again or sign them. A bound the server must keep belongs on the field
> (`integer({ min, max })`, `text({ maxLength })`) or in a [server operation](server-operations.md).
> See `SECURITY.md`, "What a write trusts the page with".

### When a field is writable

The compiler marks a field writable only where the component uses its setter. A read-only view binds
the field without one:

```ts
const [title] = useReactiveState(db.todos.ref(id).title); // no setter: never written from here
```

## Local states

A local state is the page's own: like `useState`, but the authority knows its first value, so it can
render the reactive children that read it.

```tsx
const [filter, setFilter] = useReactiveState<TodoFilter>('all');
// …
<TodoList projectId={projectId} filter={filter} />;
```

When `filter` changes, the page asks the authority to render `TodoList` again with the new value,
and only that site. The rest of the page and every other page are untouched.

Where a reactive child reads the state, as `TodoList` reads `filter`, the authority starts it for the
first render, so its first value must be one the authority and the browser both compute alike. It
may come from:

- a literal or a constant (`false`, `''`, `'all'`);
- a prop (`useReactiveState(initialFilter)`);
- a shared module's function of those (`initialPanelsFor(initialSelectedId)`).

The value must also be JSON of one kind (all text, or all objects of one shape), and finite where it
is a number. The compiler refuses a first value of such a state that:

- comes from the server part (`useReactiveState(user.id)`) or from what it awaits;
- is a function (`useReactiveState(() => '')`), which React would call in the browser alone;
- comes from another state, or from a client or server module;
- is not JSON, or answers otherwise on each side (`new Date()`, a `Map`, `undefined`, `NaN`).

A local state no reactive child reads is held to no more than `useState`: it may start from a
function, another state or a `Date`, and from a value the server part computed, which the authority
evaluates and sends with the frame.

A local state the authority started follows each value the authority renders for it until the page
sets it. Once set, the page keeps it. To reset it, give the component a new `key`, as the fixture
does with `key={JSON.stringify([projectId, initialFilter, initialSelectedId])}`.

## Setters and events

Call a setter from an event handler: a click, a change, a submit. The compiler refuses a setter
called while the JSX is built (`<p>{setTitle('x')}</p>`), and a function that writes a state called
there either.

A field state's setter is called only from an event a person's action dispatches: `onClick`,
`onChange`, `onInput`, `onSubmit`, `onKeyDown`, `onPointerUp` and the like. Events that fire on their
own, or as the page renders, are refused: `onLoad`, `onError`, `onFocus`, `onScroll`, and also
`onBlur`, `onMouseEnter` and `onKeyPress`.

Hand a setter to a handler prop of your own component (`<TextInput onChange={setTitle} />`,
`onValueChange`): a prop named `on` and a capital letter, other than React DOM's own event names. Any
other prop (`<Field setter={setTitle} />`) is refused. Do not hand it straight to an intrinsic element
(`<input onChange={setTitle} />`): the element would pass it the event object, and the field would be
written the event.

## Custom hooks

A custom hook is a function whose module imports `framework/react`. It may declare states, field or
local, and return values and functions:

```ts title="src/hooks/use-estimate.ts"
import type { FieldRef } from '@arkorlab/reactive-state/program';
import { useReactiveState } from 'framework/react';

import { addEstimate } from '@/domain/estimate';

export function useEstimate(ref: FieldRef<number>, step: number) {
  const [estimate, setEstimate] = useReactiveState(ref);
  const increase = () => {
    setEstimate((current) => addEstimate(current, step));
  };
  return [estimate, increase] as const;
}
```

A hook's parameter typed `FieldRef<T>` makes the state it binds a field state; a parameter typed as
the value makes it a local state. The authority evaluates a hook at each call, under a name of its
own (`useEstimate#0.estimate`), so a component may call a hook more than once.

A hook holds no session and no transport: it runs within the component that calls it, whose server
part is the one replayed for its writes.

## Text inputs and input methods

A controlled `<input>` writes on every change. With an input method editor (Japanese, Chinese,
Korean), a value in composition is not a value to write yet. Keep a draft while composing, and write
when composition ends, as the fixture's
[`TextInput`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/ui.tsx)
does. It is an ordinary `'use client'` component; a reactive component hands it the setter.

## Pending writes and status

`useReactiveStatus()` from `@arkorlab/reactive-state/react` says how many writes are pending, whether
the last one failed, and whether the page is offline, revoked or out of date. See
[Errors and status](../guides/errors-and-status.md).
