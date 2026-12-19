# Server operations

A server operation is an `async` function in a `'use server'` module. Your reactive components call
it as a Server Action; the authority runs **your** function, as the session's user, with your own
Drizzle. Use one for anything a setter cannot say: creating and deleting rows, changing several rows
at once, or a change whose rule needs the server's own values.

```ts title="src/actions/tasks.ts"
'use server';

import { and, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { requireRole } from '@/permissions';
import { tasks } from '@/schema';

export async function deleteTask(projectId: string, taskId: string): Promise<void> {
  await requireRole(projectId, 'editor');
  await orm.delete(tasks).where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
}
```

Where no authority runs, your `'use server'` modules are the framework's own Server Actions: see [A
build without an authority](../guides/no-authority.md).

## Calling one

From a form, binding the arguments that are not form fields:

```tsx
<form action={deleteTask.bind(null, projectId, task.id)}>
  <button type="submit">Delete</button>
</form>
```

or from a Client Component of yours, which the reactive component hands the operation as a prop
(`<NewTask create={createTask.bind(null, projectId)} />`), and which calls `await create(formData)`.
A reactive component never calls an operation itself: it gives it to a form or a prop, as it is or
bound, and the compiler refuses anything else. In what the page imports, the compiler replaces your
module with a stub that sends the call to the authority. A module exports its operations by name:
`export *` is refused.

## Reading and writing

An operation reads and writes your tables with your own Drizzle (`orm`). Nothing it reads is followed,
as nothing renders an operation again; the page shows what it changed because the route is rendered
again once it has run. `db` holds no write and no transaction.

What an operation writes as one is Drizzle's:

- in PostgreSQL, `orm.transaction`, whose statements land together or not at all:

  ```ts
  await orm.transaction(async (tx) => {
    await tx.insert(projects).values({ id, title: title.trim() });
    await tx.insert(members).values({ projectId: id, userId: user.id, role: 'owner' });
  });
  ```

- in D1, which runs no transaction of statements one at a time, `orm.batch([...])`:

  ```ts
  await orm.batch([
    orm.insert(projects).values({ id, title: title.trim() }),
    orm.insert(members).values({ projectId: id, userId: user.id, role: 'owner' }),
  ]);
  ```

Check permissions in the operation before the first statement, and where a rule can be a condition,
write one statement whose `where` holds it, so that no row is written the user may not write, whatever
changed since the check read. See [Database](../guides/drizzle.md).

The authority makes the operation's record before the first statement that may write, and keeps its
outcome, so a resend never runs it again. If your code throws once a statement of its own may have
written, the outcome is unknown (below), not a refusal.

## Outcomes

An operation ends one of three ways, and the page can tell them apart:

| Outcome   | Meaning                                                                                                                            | How the page sees it                                             |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| succeeded | it ran and its result came back                                                                                                    | the route renders again in the same response, showing the change |
| refused   | it wrote nothing: `forbidden()`, `refuse()`, the session's 401, or a throw of your code before any statement that may have written | an error whose `operationOutcome(error)` is `'refused'`          |
| unknown   | it may have run: the authority did not answer, faulted, or your code threw after its own SQL may have written                      | an error whose `operationOutcome(error)` is `'unknown'`          |

A plain throw before any write is a refusal too (422 `OPERATION_REJECTED`, with the error's message,
500 characters at most): validate an operation's input before it writes.

`operationOutcome` and `operationRefusal` come from `@arkorlab/reactive-state/react`, or the light
`@arkorlab/reactive-state/outcome` entry for an error-tracking hook. They read the error's `digest`,
which Next.js keeps in production when it hides the message, as the fixtures' `error.tsx` does. See
[Errors and status](../guides/errors-and-status.md).

## Retries and at-most-once

The operation's id is made on your Next.js server, never by the browser, so a page cannot name
another session's operation. When the outcome is unknown, the server sends the same call again under
the same id, up to 3 more times, waiting 200 ms and then twice as long each time. The authority runs
an id at most once and keeps its answer, so a resend either finds the result or runs it once. A
definite refusal is never resent, and nor is an operation that failed after it may have written.

## Arguments

An operation's arguments cross to the authority:

- JSON values: at most 64 arguments, and 262,144 characters of JSON for all of them together;
- a `FormData`, as its text fields: at most 64 fields and 16 KiB. A file is refused.

React's own `$ACTION_` fields are left out. Validate every argument inside the operation, as you would
any request body; `requiredText` in the project fixture's
[`input.ts`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/input.ts)
is an example.

## Refusing with your own code

`refuse(code, message?)` refuses the operation with a code of yours, which the page reads with
`operationRefusal(error)?.code`:

```ts
import { refuse } from '@arkorlab/reactive-state/server';

const [owned] = await orm
  .select({ total: count() })
  .from(members)
  .where(and(eq(members.userId, user.id), eq(members.role, 'owner')));
if ((owned?.total ?? 0) >= 10) refuse('PROJECT_LIMIT', 'You can own 10 projects at most.');
```

A code is a capital letter, then capitals, digits or `_`, 64 characters at most. The authority's own
codes, and any code starting with `AUTHORITY_` or `OPERATION_`, are reserved: see
[Error codes](../reference/error-codes.md). A `refuse` after the operation may already have written
is not a refusal: the operation answers that it failed.

## Changing the session

The authority holds none of your application's sessions or cookies. An operation that should change
the session (accepting an invitation that opens a team, for example) asks for it with
`changeSession(change)`; your app's `sessionChange` hook applies it on your server, after the
operation succeeded and before the page renders again:

```ts
import { changeSession } from '@arkorlab/reactive-state/server';

changeSession({ activeTeam: team.id }); // JSON, 4 KiB at most, once per operation
```

See [Authentication](../guides/authentication.md#changing-the-session-from-an-operation).

## Preparing an operation on your server

The authority makes no call to anything outside it. Where an operation needs something only your
server can look up (a token, a third-party record), a `prepareOperation` hook runs on your server
before the call is sent, and the operation reads the result with `prepared()`. See
[Authentication](../guides/authentication.md#preparing-an-operation).

## Operations nothing imports

A `'use server'` module whose name ends in `.operations.ts` is registered even when no component
imports it: every named export becomes an operation the authority can run. Such a file must open with
`'use server'`; the compile refuses it otherwise. A file of Server Actions meant for Next.js alone
is named otherwise: so named, the authority would load it, and all it imports.
