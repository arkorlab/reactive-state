# State and updates

`useReactiveState` is the one hook of a reactive component. Given a column of a row of your Drizzle
schema, it binds that column; given anything else, it holds a value of the page's own, as `useState`
does.

```ts
import { useReactiveState } from '@arkorlab/reactive-state';

// Persistent state: the row's value, written through the authority.
const [title, setTitle] = useReactiveState(row.title);

// Local state: the page's own value, as `useState`.
const [expanded, setExpanded] = useReactiveState(false);
```

The import is types only: the compile replaces it, and your editor finds the types through the
package's `exports`. Its types:

```ts
type StateSetter<T> = (next: T | ((value: T) => T)) => void;

function useReactiveState<T extends Value>(field: FieldRef<T>): [T, StateSetter<T>];
function useReactiveState<T>(initial: T | (() => T)): [T, StateSetter<T>];
```

## Persistent states

A reference names one column of one row. `db` (from your `@/db`) answers, for each table of your
schema, `where(condition)`, and each column of that is a reference:

```tsx
const row = db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
const [title, setTitle] = useReactiveState(row.title);
const [done, setDone] = useReactiveState(row.done);
```

- **The condition** is `eq(column, value)`, alone or under `and`, of the table's own columns. The
  columns that hold a primary key, a unique column or a unique index whole name one row; any other
  `eq` in it (`projectId` above) is held on every read and every write as well, as a tenant's would
  be. `or`, `gt`, `sql` and the like are refused.
- **The columns** are `NOT NULL` and of a type a state holds: `text`, `varchar`, an enum, `uuid`,
  `integer`, `smallint` or `boolean`.
- **What bounds a value** is the column's type, the labels its schema lists, the database's own
  constraints (`CHECK`, unique indexes, foreign keys) and a cap of 2,000 UTF-16 units of text.

The value a persistent state shows is the one in the frame the page shows, or the page's own pending
write on top of it. A write never makes a row: operations do. See [Binding a
row](../../packages/reactive-state/README.md#binding-a-row) for the refusals a database's answer
becomes (`NOT_FOUND`, `UNIQUE_VIOLATION`, `INVALID_VALUE`, `FORBIDDEN`, `ROW_CHANGED`).

### Setting a value

```tsx
<input value={title} onChange={(event) => setTitle(event.currentTarget.value)} />
```

The page shows the new value at once. The authority replays the component's server part for the
writer, checks the value against the column, and writes the row. Two people setting the same column:
the later commit wins, and both pages then show it.

A page sends its writes one at a time. A `set` not yet sent gives way to a newer `set` of the same
column, and at most 64 writes may wait unconfirmed. While the page is offline, a `set` waits to be
sent, and an update is refused.

### Updating from the current value

```tsx
<button onClick={() => setEstimate((current) => addEstimate(current, step))}>+{step}</button>
```

A function passed to a persistent state's setter is an **update**. The compiler finds it, registers
it under an id, and replaces it in the Client Component with a call by that id. The page runs it on
the value it shows, as a prediction; the authority runs it on the value the row **holds**, and that
result is the one committed. Two people adding at once both count.

An update must be something both sides can run and get the same answer from:

- it is synchronous, takes one parameter at most, and reads that parameter, what it **captures**,
  your **shared modules** and the language's globals, and nothing else: never a server module, `orm`,
  or a value the server part computed;
- what it captures (`step` above) is a prop, a state's value, a `const` of the component that is not
  a function, or a hook's parameter, of a JSON type the compiler can write, and 4,096 characters of
  JSON at most; never a value computed inside the event handler;
- it captures no function, even one the component declares: a helper it calls lives in a shared
  module.

The page's run is a prediction. Where an update reads the time or chance, the page may show a value
for a moment that the authority does not commit: the authority's result is the one kept, and the
page adopts it with the next frame.

> [!NOTE]
> The values an update captures are the page's to send, like the value of a `set`. The authority does
> not compute them again or sign them. A bound the server must keep belongs on the column (its type,
> a `CHECK`, a unique index) or in a [server operation](server-operations.md). See
> [`SECURITY.md`](../../SECURITY.md), "What a write trusts the page with".

### When a column is writable

The compiler marks a column writable only where the component uses its setter. A read-only view
binds it without one:

```ts
const [title] = useReactiveState(row.title); // no setter: never written from here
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

Where the input reads a value the server part has, the state starts from it and follows it as the
authority renders the component again, until the page sets it: `useReactiveState(list)` of a list
the server part read with Drizzle shows the list as it changes, and once set, the page keeps what it
set. Where the input reads nothing of the server's (`useReactiveState(1)`), the browser starts and
keeps the state, as React does. To reset a state, give the component a new `key`.

What a state starts from reaches the page as JSON. The compiler refuses the forms that show no JSON
holds: `undefined`, `NaN` and `Infinity`, a function or a class, `new` of any class (`new Date(at)`,
`new Map(rows)`), a pattern, an integer of `bigint`, a symbol, a list's hole. Everything else compiles
and is checked each time it renders, before anything of it is sent: a value that turns out not to be
JSON (a `Date` a helper answers, a `Map`) is refused where the component renders, and the render
fails. Start the state from the data, and make the `Date` where it is shown. See [What a state may
start from](../../packages/reactive-state/README.md#what-a-state-may-start-from-and-a-site-be-given).

A state a reactive child reads is held to more, because the page sends its value to the authority as
it changes. It starts from props, literals, shared modules and globals of what they are given alone
(or a `const` of the server part made of these), never from what could be a column, such as what the
server part awaits, nor from a function, and it holds one kind of JSON. The compiler's message names
what it read.

A state that reads nothing of the server's and that no reactive child reads is the browser's alone:
React's own `useState` does the same job, and may sit before or after a persistent state.

## Setters and events

Call a setter from an event handler: a click, a change, a submit. The compiler refuses a setter
called while the JSX is built (`<p>{setTitle('x')}</p>`), and a function that writes a state called
there either.

A persistent state's setter is called only from an event a person's action dispatches: `onClick`,
`onChange`, `onInput`, `onSubmit`, `onKeyDown`, `onPointerUp` and the like. Events that fire on
their own, or as the page renders, are refused: `onLoad`, `onError`, `onFocus`, `onScroll`, and also
`onBlur`, `onMouseEnter` and `onKeyPress`. So is a call from an effect or a ref callback.

Hand a setter to a handler prop of your own component (`<TextInput onChange={setTitle} />`,
`onValueChange`): a prop named `on` and a capital letter, other than React DOM's own event names. Any
other prop (`<Field setter={setTitle} />`) is refused. Do not hand it straight to an intrinsic element
(`<input onChange={setTitle} />`): the element would pass it the event object, and the column would
be written the event.

## Custom hooks

A custom hook is a function named `use…` in a `.ts` or `.tsx` module under your source directory,
which imports `useReactiveState` from the package. Its body declares states and constants, each with
`const`, and ends with `return`:

```ts title="src/hooks/use-estimate.ts"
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

A hook's parameter typed `FieldRef<T>` makes the state it binds a persistent state; a parameter
typed as the value makes it a local state. A state a hook declares is keyed by the hook's name, the
call's place among the component's calls of it, and its name in the hook (`useEstimate#0.estimate`),
so a component may call a hook more than once.

A hook holds no session and no transport: it runs within the component that calls it, whose server
part is the one replayed for its writes. See [Custom
hooks](../../packages/reactive-state/README.md#custom-hooks).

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

Where no authority runs, only React's `useState` is available; see [A build without an
authority](../guides/no-authority.md).
