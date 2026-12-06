# Tutorial: a shared to-do list

Build a small multi-user app: projects with members, a to-do list that everyone on the project sees
update live, edits that only editors may make, and server operations that add and delete to-dos.

This tutorial follows the
[fixture application](https://github.com/arkorlab/reactive-state/tree/main/fixtures/next-project-todo)
the package's own tests compile, in a smaller form. It assumes you have done the
[Quickstart](quickstart.md).

```prompt title="Build the shared to-do list tutorial"
You are working in my Next.js app, where reactive-state is already set up (as in
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/quickstart.md).
Build the tutorial app from
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/tutorial.md

Rules:
- Read the whole tutorial first, then do its steps in order, creating the files it names.
- Keep the permission checks exactly where the tutorial puts them: in the server part of every
  reactive component, before the first `useReactiveState`, and inside `db.transaction` in every
  server operation. They are what the authority replays for each write.
- If a file the tutorial names already exists, show me the conflict and ask before replacing it.
- If the compile refuses a component, read
  https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/reference/compiler-rules.md
  and fix the component; never work around a refusal.

Finish by running `pnpm exec reactive dev` and walking through the "Try it" section: Alice and Bob
see each other's edits live, and Carol sees no board. Report what you built and anything that behaved
differently from the tutorial.
```

## What you will build

- `/projects/p1` shows a project's to-dos. Alice owns it; Bob is a member who may edit; Carol is not
  a member.
- Ticking a to-do, renaming it or raising its estimate shows at once and reaches every other open
  page within a moment.
- A filter (All, Active, Done) re-renders the list on the authority for the page that changed it,
  and only that page.
- Adding and deleting to-dos are server operations: one transaction each, with the same permission
  helpers.

<!-- steps -->

### Declare the tables

```ts title="src/db.ts"
import { boolean, database, integer, table, text } from '@arkorlab/reactive-state/server';

export const db = database(
  {
    projects: table({
      ownerId: text({ maxLength: 64 }),
      title: text({ maxLength: 200 }),
    }),
    memberships: table(
      {
        projectId: text({ maxLength: 64 }),
        userId: text({ maxLength: 64 }),
        canEdit: boolean(),
      },
      { unique: [['projectId', 'userId']] },
    ),
    todos: table({
      projectId: text({ maxLength: 64 }),
      title: text({ maxLength: 200 }),
      completed: boolean(),
      estimate: integer({ min: 0, max: 1_000_000 }),
    }),
  },
  {
    seed: {
      projects: { p1: { ownerId: 'alice', title: 'Launch' } },
      memberships: { 'p1-bob': { projectId: 'p1', userId: 'bob', canEdit: true } },
      todos: {
        t1: { projectId: 'p1', title: 'Write the list', completed: false, estimate: 2 },
        t2: { projectId: 'p1', title: 'Check it syncs', completed: false, estimate: 3 },
      },
    },
  },
);
```

`unique` says no two memberships may name the same project and user. The authority refuses a write
that would break it with `UNIQUE_VIOLATION`.

This replaces the quickstart's `src/db.ts`. Delete the quickstart's
`src/components/board.reactive.tsx` and `board-editor.reactive.tsx`, and the `<Board>` in
`src/app/page.tsx`, which read the `boards` table. Then stop `reactive dev` and delete
`.data/authority`, so the local authority starts again from the new seed.

### Write the permission helpers

Permissions are ordinary async functions. They read the database through `db` and refuse with
`forbidden()`. Every component and every server operation below calls them.

```ts title="src/permissions.ts"
import { forbidden, type User } from '@arkorlab/reactive-state/server';

import { db } from '@/db';

export async function requireProjectAccess(user: User, projectId: string) {
  const project = await db.projects.get(projectId);
  if (project === null) forbidden();

  const [membership] = await db.memberships.findMany({
    where: { projectId, userId: user.id },
  });
  const owner = project.ownerId === user.id;
  if (!owner && membership === undefined) forbidden();

  // Return only what the page needs: never the user or the session.
  return {
    project: { id: project.id, title: project.title },
    canEdit: owner || membership?.canEdit === true,
  };
}

export async function assertCanEditProject(user: User, projectId: string): Promise<void> {
  const access = await requireProjectAccess(user, projectId);
  if (!access.canEdit) forbidden();
}

export async function assertCanEditTodo(user: User, projectId: string, id: string): Promise<void> {
  await assertCanEditProject(user, projectId);
  const todo = await db.todos.get(id);
  if (todo === null || todo.projectId !== projectId) forbidden();
}

export async function assertCanReadTodo(user: User, projectId: string, id: string): Promise<void> {
  await requireProjectAccess(user, projectId);
  const todo = await db.todos.get(id);
  if (todo === null || todo.projectId !== projectId) forbidden();
}
```

Keep `src/auth.ts` from the quickstart: it exports the demo `requireUser`.

### Add a shared helper

An update runs twice: once in the browser, to show the result at once, and once on the authority, to
decide it. Code an update calls must therefore be a **shared module**: one that imports nothing but
other shared modules and types, so that the browser and the authority can both run it.

```ts title="src/estimate.ts"
/** The next estimate: never below 0 nor above 1,000,000, as the field allows. */
export function addEstimate(current: number, step: number): number {
  return Math.min(1_000_000, Math.max(0, current + step));
}
```

```ts title="src/filters.ts"
export type TodoFilter = 'all' | 'active' | 'done';
```

### Write the rows

A row that may be edited binds three fields with setters. Its server part checks **edit** access,
because that check is what the authority replays before it accepts a write through those setters.

```tsx title="src/components/todo-editor-row.reactive.tsx"
import { useReactiveState } from 'framework/react';

import { requireUser } from '@/auth';
import TodoCommands from '@/components/todo-commands.reactive';
import { db } from '@/db';
import { addEstimate } from '@/estimate';
import { assertCanEditTodo } from '@/permissions';

export default async function TodoEditorRow({ projectId, id }: { projectId: string; id: string }) {
  const user = await requireUser();
  await assertCanEditTodo(user, projectId, id);

  const todo = db.todos.ref(id);
  const [title, setTitle] = useReactiveState(todo.title);
  const [completed, setCompleted] = useReactiveState(todo.completed);
  const [estimate, setEstimate] = useReactiveState(todo.estimate);

  return (
    <li>
      <input
        type="checkbox"
        aria-label="Done"
        checked={completed}
        onChange={(event) => setCompleted(event.currentTarget.checked)}
      />
      <input
        aria-label="Title"
        value={title}
        onChange={(event) => setTitle(event.currentTarget.value)}
      />
      <button type="button" onClick={() => setEstimate((current) => addEstimate(current, 1))}>
        Estimate: {estimate} (+1)
      </button>
      <TodoCommands projectId={projectId} id={id} />
    </li>
  );
}
```

A row that may only be read binds the same fields without setters, and checks **read** access:

```tsx title="src/components/todo-view-row.reactive.tsx"
import { useReactiveState } from 'framework/react';

import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanReadTodo } from '@/permissions';

export default async function TodoViewRow({ projectId, id }: { projectId: string; id: string }) {
  const user = await requireUser();
  await assertCanReadTodo(user, projectId, id);

  const todo = db.todos.ref(id);
  const [title] = useReactiveState(todo.title);
  const [completed] = useReactiveState(todo.completed);
  const [estimate] = useReactiveState(todo.estimate);

  return (
    <li>
      {completed ? 'Done' : 'Open'}: {title || 'Untitled'} (estimate {estimate})
    </li>
  );
}
```

> [!IMPORTANT]
> A field is writable through a component only where the component uses its setter. The authority
> accepts a write only if the component, rendered again for the writer with the same props, still
> binds that field with a setter. Check write access in every component that has one.

### Write the list

The list reads the database in its server part. It has no state, so the authority renders all of it,
and renders it again whenever a record it read changes.

```tsx title="src/components/todo-list.reactive.tsx"
import { requireUser } from '@/auth';
import TodoEditorRow from '@/components/todo-editor-row.reactive';
import TodoViewRow from '@/components/todo-view-row.reactive';
import { db } from '@/db';
import type { TodoFilter } from '@/filters';
import { requireProjectAccess } from '@/permissions';

export default async function TodoList({
  projectId,
  filter,
}: {
  projectId: string;
  filter: TodoFilter;
}) {
  const user = await requireUser();
  const access = await requireProjectAccess(user, projectId);

  const where = filter === 'all' ? { projectId } : { projectId, completed: filter === 'done' };
  const todos = await db.todos.findMany({
    where,
    select: { id: true },
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
  });

  return todos.length === 0 ? (
    <p>Nothing here.</p>
  ) : (
    <ul>
      {todos.map((todo) =>
        access.canEdit ? (
          <TodoEditorRow key={todo.id} projectId={projectId} id={todo.id} />
        ) : (
          <TodoViewRow key={todo.id} projectId={projectId} id={todo.id} />
        ),
      )}
    </ul>
  );
}
```

### Add a filter with local state

`useReactiveState('all')` holds a value of the page's own, like `useState`. When it is handed to a
reactive child, as `filter` is here, that child is a **dynamic site**: when the filter changes, the
page asks the authority to render that child again with the new value, and nothing else.

```tsx title="src/components/todo-workspace.reactive.tsx"
import { useReactiveState } from 'framework/react';
import { Suspense } from 'react';

import { requireUser } from '@/auth';
import TodoList from '@/components/todo-list.reactive';
import type { TodoFilter } from '@/filters';
import { requireProjectAccess } from '@/permissions';

export default async function TodoWorkspace({ projectId }: { projectId: string }) {
  const user = await requireUser();
  await requireProjectAccess(user, projectId);

  const [filter, setFilter] = useReactiveState<TodoFilter>('all');

  return (
    <section>
      <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
        All
      </button>
      <button type="button" aria-pressed={filter === 'active'} onClick={() => setFilter('active')}>
        Active
      </button>
      <button type="button" aria-pressed={filter === 'done'} onClick={() => setFilter('done')}>
        Done
      </button>
      <Suspense fallback={<p>Loading…</p>}>
        <TodoList projectId={projectId} filter={filter} />
      </Suspense>
    </section>
  );
}
```

### Add server operations

Adding and deleting records are server operations: `'use server'` functions that the authority runs,
in one transaction, as the session's user. Check permissions inside the transaction, with the same
helpers.

```ts title="src/actions/todos.ts"
'use server';

import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanEditProject, assertCanEditTodo } from '@/permissions';

export async function createTodo(projectId: string, form: FormData): Promise<void> {
  await db.transaction(async () => {
    const user = await requireUser();
    await assertCanEditProject(user, projectId);
    const title = String(form.get('title') ?? '').trim();
    if (title.length === 0 || title.length > 200)
      throw new RangeError('A title is 1 to 200 characters.');
    await db.todos.insert({ projectId, title, completed: false, estimate: 0 });
  });
}

export async function deleteTodo(projectId: string, id: string): Promise<void> {
  await db.transaction(async () => {
    const user = await requireUser();
    await assertCanEditTodo(user, projectId, id);
    await db.todos.delete(id);
  });
}
```

Call them from forms, in components without state:

```tsx title="src/components/todo-commands.reactive.tsx"
import { deleteTodo } from '@/actions/todos';
import { requireUser } from '@/auth';
import { assertCanEditTodo } from '@/permissions';

export default async function TodoCommands({ projectId, id }: { projectId: string; id: string }) {
  const user = await requireUser();
  await assertCanEditTodo(user, projectId, id);

  return (
    <form action={deleteTodo.bind(null, projectId, id)}>
      <button type="submit">Delete</button>
    </form>
  );
}
```

```tsx title="src/components/new-todo.reactive.tsx"
import { createTodo } from '@/actions/todos';
import { requireUser } from '@/auth';
import { assertCanEditProject } from '@/permissions';

export default async function NewTodo({ projectId }: { projectId: string }) {
  const user = await requireUser();
  await assertCanEditProject(user, projectId);

  return (
    <form action={createTodo.bind(null, projectId)}>
      <input name="title" aria-label="New to-do" required maxLength={200} />
      <button type="submit">Add</button>
    </form>
  );
}
```

### Put it on a page

The root component reads the project's title in its server part and renders it. It has no state, so
it may render server values directly. The stateful workspace receives only props.

```tsx title="src/components/project-board.reactive.tsx"
import { requireUser } from '@/auth';
import NewTodo from '@/components/new-todo.reactive';
import TodoWorkspace from '@/components/todo-workspace.reactive';
import { requireProjectAccess } from '@/permissions';

export default async function ProjectBoard({ projectId }: { projectId: string }) {
  const user = await requireUser();
  const access = await requireProjectAccess(user, projectId);

  return (
    <main>
      <h1>{access.project.title}</h1>
      <TodoWorkspace projectId={projectId} />
      {access.canEdit && <NewTodo projectId={projectId} />}
    </main>
  );
}
```

The page renders the quickstart's sign-in buttons above the board, so you can switch users there:

```tsx title="src/app/projects/[projectId]/page.tsx"
import { Suspense } from 'react';

import { SignIn } from '@/app/sign-in';
import ProjectBoard from '@/components/project-board.reactive';

export default function Page({ params }: { params: Promise<{ projectId: string }> }) {
  return (
    <>
      <SignIn />
      <Suspense fallback={<p>Loading the project…</p>}>
        <ProjectRoute params={params} />
      </Suspense>
    </>
  );
}

async function ProjectRoute({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ProjectBoard projectId={projectId} />;
}
```

### Tell failures apart

A server operation that the authority refused did not run. One whose outcome is unknown may have.
`operationOutcome` reads which, even in production where Next.js hides error messages:

```tsx title="src/app/error.tsx"
'use client';

import { operationOutcome } from '@arkorlab/reactive-state/react';

const SAID = {
  failed: 'Something went wrong.',
  refused: 'That was not accepted. Check the input and your access.',
  unknown: 'We could not confirm that it was saved. Reload to check.',
} as const;

export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const outcome = operationOutcome(error) ?? 'failed';
  return (
    <main>
      <p role="alert">{SAID[outcome]}</p>
      <button type="button" onClick={() => retry()}>
        Try again
      </button>
    </main>
  );
}
```

A `throw` inside `db.transaction` (the `RangeError` in `createTodo`) aborts the transaction before it
commits, and reads as `refused`: the operation definitely did not run.

<!-- /steps -->

## Try it

1. Run `pnpm exec reactive dev` and open `/projects/p1`.
2. Sign in as Alice. Open the same page in a private window and sign in as Bob.
3. Tick a to-do as Alice. Bob's page shows it ticked.
4. Raise an estimate in both windows at the same time. Each click counts: the authority runs
   `addEstimate` on its own current value, not on what each page last saw.
5. Choose **Done** as Bob. Only Bob's list changes; the filter is Bob's page's own.
6. Add a to-do as Bob. It appears in Alice's list.
7. Sign in as Carol. Her page shows no board: `requireProjectAccess` called `forbidden()`, and a
   root the session may not see renders nothing. Before anyone signs in, the board is empty too:
   `requireUser()` found no session.

## Where to go from here

- Let the owner change Bob's `canEdit` from a member editor, as the fixture's
  [`member-editor.reactive.tsx`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/components/member-editor.reactive.tsx)
  does. When Bob loses edit access, his open page renders read-only rows by itself, and a write he
  had in flight is refused.
- Publish a project as a page anyone may read, as the fixture's public board does: see
  [Sharing and caching](../concepts/sharing-and-caching.md).
- Move the tables to your own PostgreSQL or D1 schema: see
  [Drizzle, PostgreSQL and D1](../guides/drizzle.md).
