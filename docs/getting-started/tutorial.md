# Tutorial: a shared task list

Build a small multi-user app: projects with members, a task list that everyone on the project sees
update live, edits that only editors may make, and server operations that add and delete tasks.

This tutorial follows the
[fixture application](https://github.com/arkorlab/reactive-state/tree/main/fixtures/next-reactive-drizzle)
the package's own tests compile, in a smaller form. It assumes you have done the
[Quickstart](quickstart.md): the sign-in buttons and `src/db.ts` are the ones it made.

```prompt title="Build the shared task list tutorial"
You are working in my Next.js app, where reactive-state is already set up (as in
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/quickstart.md).
Build the tutorial app from
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/getting-started/tutorial.md

Rules:
- Read the whole tutorial first, then do its steps in order, creating the files it names.
- Keep the permission checks exactly where the tutorial puts them: `requireRole` in the server part
  of every reactive component, before the first `useReactiveState`, and before the first statement
  that writes in every server operation. They are what the authority replays for each write.
- If a file the tutorial names already exists, show me the conflict and ask before replacing it.
- If the compile refuses a component, read
  https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/reference/compiler-rules.md
  and fix the component; never work around a refusal.

Finish by running `pnpm exec reactive dev` and walking through the "Try it" section: Alice and Bob
see each other's edits live, and Carol sees no board. Report what you built and anything that behaved
differently from the tutorial.
```

## What you will build

- `/projects/launch` shows a project's tasks. Alice owns it; Bob is an editor; Carol is not a member.
- Ticking a task, renaming it or raising its estimate shows at once and reaches every other open
  page within a moment.
- A filter (All, Active, Done) re-renders the list on the authority for the page that changed it,
  and only that page.
- Adding and deleting tasks are server operations, with the same permission helper.

<!-- steps -->

### Declare the tables

Replace the quickstart's `src/schema.ts` with three tables: projects, their members with a role, and
tasks. The `CHECK` constraints are the limits a state bound to a column relies on: it writes the
column with no operation in between, so the database holds the length and the range.

```ts title="src/schema.ts"
import { sql } from 'drizzle-orm';
import { boolean, check, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

export const projects = pgTable('projects', {
  id: text().primaryKey(),
  title: text().notNull(),
});

export const members = pgTable(
  'members',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    role: text({ enum: ['owner', 'editor', 'viewer'] }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.userId] })],
);

export const tasks = pgTable(
  'tasks',
  {
    id: text()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    done: boolean().notNull().default(false),
    estimate: integer().notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('tasks_title_length', sql`char_length(${table.title}) <= 200`),
    check('tasks_estimate_range', sql`${table.estimate} between 0 and 1000000`),
  ],
);

export type Role = (typeof members.$inferSelect)['role'];
```

The first records: Alice owns the Launch project and Bob edits it.

```ts title="src/seed.ts"
import { orm } from '@/db';
import { members, projects, tasks } from '@/schema';

export async function seed(): Promise<void> {
  await orm.transaction(async (tx) => {
    await tx.insert(projects).values({ id: 'launch', title: 'Launch' });
    await tx.insert(members).values([
      { projectId: 'launch', userId: 'alice', role: 'owner' },
      { projectId: 'launch', userId: 'bob', role: 'editor' },
    ]);
    await tx.insert(tasks).values([
      { id: 't1', projectId: 'launch', title: 'Write the list', estimate: 2 },
      { id: 't2', projectId: 'launch', title: 'Check it syncs', estimate: 3 },
    ]);
  });
}
```

Delete the quickstart's `src/components/board.reactive.tsx`, its `drizzle/` folder and `.data/`, then
write the migration again:

```sh
pnpm exec drizzle-kit generate
```

### Write the permission helper

A permission is an ordinary async function. It reads your tables with Drizzle and refuses with
`forbidden()`. Every component and every operation below calls it.

```ts title="src/permissions.ts"
import { forbidden, requireUser } from '@arkorlab/reactive-state/server';
import { and, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { members, type Role } from '@/schema';

const RANK: Readonly<Record<Role, number>> = { viewer: 0, editor: 1, owner: 2 };

/** The signed-in user's role in the project, at least `least`; refused otherwise. */
export async function requireRole(projectId: string, least: Role = 'viewer') {
  const user = await requireUser();
  const [member] = await orm
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.projectId, projectId), eq(members.userId, user.id)));
  if (member === undefined || RANK[member.role] < RANK[least]) forbidden();
  return { user, role: member.role };
}
```

### Add a shared helper

An update runs twice: once in the browser, to show the result at once, and once on the authority, to
decide it. Code an update calls must therefore be a **shared module**: one that imports nothing but
other shared modules and types, so that the browser and the authority can both run it.

```ts title="src/estimate.ts"
/** The next estimate: never below 0 nor above 1,000,000, as the column allows. */
export function addEstimate(current: number, step: number): number {
  return Math.min(1_000_000, Math.max(0, current + step));
}
```

```ts title="src/filters.ts"
export type TaskFilter = 'all' | 'active' | 'done';
```

### Write the rows

A row that may be edited binds three columns with setters. Its server part checks the **editor**
role, because that check is what the authority replays before it accepts a write through those
setters.

```tsx title="src/components/task-editor.reactive.tsx"
import { useReactiveState } from '@arkorlab/reactive-state';
import { and, eq } from 'drizzle-orm';

import TaskCommands from '@/components/task-commands.reactive';
import { db } from '@/db';
import { addEstimate } from '@/estimate';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export default async function TaskEditor({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}) {
  await requireRole(projectId, 'editor');

  // The row is this project's alone: a task moved out of it is no row of this condition.
  const row = db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
  const [done, setDone] = useReactiveState(row.done);
  const [title, setTitle] = useReactiveState(row.title);
  const [estimate, setEstimate] = useReactiveState(row.estimate);

  return (
    <li>
      <input
        type="checkbox"
        aria-label="Done"
        checked={done}
        onChange={(event) => setDone(event.currentTarget.checked)}
      />
      <input
        aria-label="Title"
        maxLength={200}
        value={title}
        onChange={(event) => setTitle(event.currentTarget.value)}
      />
      <button type="button" onClick={() => setEstimate((current) => addEstimate(current, 1))}>
        Estimate: {estimate} (+1)
      </button>
      <TaskCommands projectId={projectId} taskId={taskId} />
    </li>
  );
}
```

A row that may only be read binds the same columns without setters, and checks the **viewer** role:

```tsx title="src/components/task-view.reactive.tsx"
import { useReactiveState } from '@arkorlab/reactive-state';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export default async function TaskView({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}) {
  await requireRole(projectId);

  const row = db.tasks.where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
  const [done] = useReactiveState(row.done);
  const [title] = useReactiveState(row.title);
  const [estimate] = useReactiveState(row.estimate);

  return (
    <li>
      {done ? 'Done' : 'Open'}: {title || 'Untitled'} (estimate {estimate})
    </li>
  );
}
```

> [!IMPORTANT]
> A column is writable through a component only where the component uses its setter, and the
> authority runs the component's server part again before it writes. Check write access in every
> component that has a setter.

### Write the list

The list reads the tasks with Drizzle in its server part. It has no state, so the authority renders
all of it, and renders it again whenever a statement changes the rows it read.

```tsx title="src/components/task-list.reactive.tsx"
import { and, asc, eq } from 'drizzle-orm';

import TaskEditor from '@/components/task-editor.reactive';
import TaskView from '@/components/task-view.reactive';
import { orm } from '@/db';
import type { TaskFilter } from '@/filters';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export default async function TaskList({
  projectId,
  filter,
}: {
  projectId: string;
  filter: TaskFilter;
}) {
  const { role } = await requireRole(projectId);

  const inProject = eq(tasks.projectId, projectId);
  const list = await orm
    .select({ id: tasks.id })
    .from(tasks)
    .where(filter === 'all' ? inProject : and(inProject, eq(tasks.done, filter === 'done')))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));

  return list.length === 0 ? (
    <p>Nothing here.</p>
  ) : (
    <ul>
      {list.map((task) =>
        role === 'viewer' ? (
          <TaskView key={task.id} projectId={projectId} taskId={task.id} />
        ) : (
          <TaskEditor key={task.id} projectId={projectId} taskId={task.id} />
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

```tsx title="src/components/task-workspace.reactive.tsx"
import { useReactiveState } from '@arkorlab/reactive-state';
import { Suspense } from 'react';

import TaskList from '@/components/task-list.reactive';
import type { TaskFilter } from '@/filters';
import { requireRole } from '@/permissions';

export default async function TaskWorkspace({ projectId }: { projectId: string }) {
  await requireRole(projectId);

  const [filter, setFilter] = useReactiveState<TaskFilter>('all');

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
        <TaskList projectId={projectId} filter={filter} />
      </Suspense>
    </section>
  );
}
```

### Add server operations

Adding and deleting tasks are server operations: `'use server'` functions that the authority runs as
the session's user. They write with your own Drizzle, and each change is **one statement whose
condition names the project**, so a task of another project is never touched. Check the role before
the first statement that writes: a refusal after a write reads as a failure, not as a refusal.

```ts title="src/actions/tasks.ts"
'use server';

import { and, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export async function addTask(projectId: string, form: FormData): Promise<void> {
  await requireRole(projectId, 'editor');
  const title = String(form.get('title') ?? '').trim();
  if (title.length === 0 || title.length > 200) {
    throw new RangeError('A title is 1 to 200 characters.');
  }
  await orm.insert(tasks).values({ projectId, title });
}

export async function deleteTask(projectId: string, taskId: string): Promise<void> {
  await requireRole(projectId, 'editor');
  await orm.delete(tasks).where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
}
```

Several statements that must go together are one `orm.transaction(...)` in PostgreSQL, and one
`orm.batch([...])` in D1. See [Database](../guides/drizzle.md).

Call the operations from forms, in components without state:

```tsx title="src/components/task-commands.reactive.tsx"
import { deleteTask } from '@/actions/tasks';
import { requireRole } from '@/permissions';

export default async function TaskCommands({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}) {
  await requireRole(projectId, 'editor');

  return (
    <form action={deleteTask.bind(null, projectId, taskId)}>
      <button type="submit">Delete</button>
    </form>
  );
}
```

```tsx title="src/components/new-task.reactive.tsx"
import { addTask } from '@/actions/tasks';
import { requireRole } from '@/permissions';

export default async function NewTask({ projectId }: { projectId: string }) {
  await requireRole(projectId, 'editor');

  return (
    <form action={addTask.bind(null, projectId)}>
      <input name="title" aria-label="New task" required maxLength={200} />
      <button type="submit">Add</button>
    </form>
  );
}
```

### Put it on a page

The root component reads the project's title in its server part and renders it. It has no state, so
it may render server values directly. The stateful workspace receives only props.

```tsx title="src/components/project-board.reactive.tsx"
import { eq } from 'drizzle-orm';

import NewTask from '@/components/new-task.reactive';
import TaskWorkspace from '@/components/task-workspace.reactive';
import { orm } from '@/db';
import { requireRole } from '@/permissions';
import { projects } from '@/schema';

export default async function ProjectBoard({ projectId }: { projectId: string }) {
  const { role } = await requireRole(projectId);
  const [project] = await orm
    .select({ title: projects.title })
    .from(projects)
    .where(eq(projects.id, projectId));

  return (
    <main>
      <h1>{project?.title ?? projectId}</h1>
      <TaskWorkspace projectId={projectId} />
      {role !== 'viewer' && <NewTask projectId={projectId} />}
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

The home page only links to it:

```tsx title="src/app/page.tsx"
import Link from 'next/link';

export default function Page() {
  return (
    <main>
      <Link href="/projects/launch">Open the Launch project</Link>
    </main>
  );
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

An operation that throws before any statement writes, as `addTask` does with its `RangeError` and
`requireRole` does with `forbidden()`, reads as `refused`: it definitely did not run. One that throws
after a statement may have written reads as `unknown`.

<!-- /steps -->

## Try it

1. Run `pnpm exec reactive dev` and open `/projects/launch`.
2. Sign in as Alice. Open the same page in a private window and sign in as Bob.
3. Tick a task as Alice. Bob's page shows it ticked.
4. Raise an estimate in both windows at the same time. Each click counts: the authority runs
   `addEstimate` on its own current value, not on what each page last saw.
5. Choose **Done** as Bob. Only Bob's list changes; the filter is Bob's page's own.
6. Add a task as Bob. It appears in Alice's list.
7. Sign in as Carol. Her page shows no board: `requireRole` called `forbidden()`, and a root the
   session may not see renders nothing. Before anyone signs in, the board is empty too:
   `requireUser()` found no session.

## Where to go from here

- Let the owner invite members and change roles, as the fixture's
  [`member-list.reactive.tsx`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-reactive-drizzle/src/reactive/member-list.reactive.tsx)
  does. When Bob loses his editor role, his open page renders read-only rows by itself, and a write
  he had in flight is refused.
- Keep a list the server part read in a local state, as the fixture's
  [`task-filter.reactive.tsx`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-reactive-drizzle/src/reactive/task-filter.reactive.tsx)
  does: `useReactiveState(list)` follows the server's list until the page sets it.
- Publish a project as a page anyone may read: see
  [Sharing and caching](../concepts/sharing-and-caching.md).
- Move the tables to PostgreSQL on a server or to D1: see [Database](../guides/drizzle.md).
