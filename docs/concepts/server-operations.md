# Server operations

A server operation is an `async` function in a `'use server'` module. Your reactive components call
it as a Server Action; the authority runs **your** function, in one transaction, as the session's
user. Use one for anything a setter cannot say: creating and deleting records, changing several
records at once, or a change whose rule needs the server's own values.

```ts title="src/actions/todos.ts"
'use server';

import { requireUser } from '@/auth';
import { db } from '@/db';
import { assertCanEditProject } from '@/permissions';

export async function completeProject(projectId: string): Promise<void> {
  await db.transaction(async () => {
    const user = await requireUser();
    await assertCanEditProject(user, projectId);
    const todos = await db.todos.findMany({
      where: { projectId, completed: false },
      select: { id: true },
    });
    for (const todo of todos) {
      await db.todos.update(todo.id, { completed: true });
    }
  });
}
```

## Calling one

From a form, binding the arguments that are not form fields:

```tsx
<form action={completeProject.bind(null, projectId)}>
  <button type="submit">Complete all</button>
</form>
```

or from a Client Component of yours, which the reactive component hands the operation as a prop
(`<NewTodo create={createTodo.bind(null, projectId)} />`), and which calls `await create(formData)`.
A reactive component never calls an operation itself: it gives it to a form or a prop, as it is or
bound, and the compiler refuses anything else. In what the page imports, the compiler replaces your
module with a stub that sends the call to the authority.

## The transaction

`db.transaction(body)` runs `body` as the operation's one transaction. Every `db` call made inside it,
including those your permission helpers make, is part of it:

- its reads see its own writes;
- its writes land together when `body` returns, or none of them when it throws;
- an operation has one transaction, and runs no other.

Inside, `db.<table>.insert(fields)`, `update(id, patch)` and `delete(id)` write; `insert` answers the
new record with the `id` the authority gave it, and a field left out holds its default. A write
outside `db.transaction` is a fault, not a refusal: the operation's outcome is reported `unknown`.

Check permissions **inside** the transaction: the check then reads the same state the writes are
made against.

## Outcomes

An operation ends one of three ways, and the page can tell them apart:

| Outcome   | Meaning                                                                                            | How the page sees it                                             |
| --------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| succeeded | it ran and committed                                                                               | the route renders again in the same response, showing the change |
| refused   | it did not run: `forbidden()`, `refuse()`, a throw inside the transaction, a value a field refuses | an error whose `operationOutcome(error)` is `'refused'`          |
| unknown   | it may have run: the authority did not answer, or failed after the commit                          | an error whose `operationOutcome(error)` is `'unknown'`          |

`operationOutcome` and `operationRefusal` come from `@arkorlab/reactive-state/react`, or the light
`@arkorlab/reactive-state/outcome` entry for an error-tracking hook. They read the error's `digest`,
which Next.js keeps in production when it hides the message. See
[Errors and status](../guides/errors-and-status.md).

## Retries and at-most-once

The operation's id is made on your Next.js server, never by the browser, so a page cannot name
another session's operation. When the outcome is unknown, the server sends the same call again under
the same id, up to 3 more times, waiting 200 ms and then twice as long each time. The authority runs
an id at most once at a time and keeps its answer, so a resend either finds the result or runs it once.
A definite refusal is never resent.

## Arguments

An operation's arguments cross to the authority:

- JSON values: at most 64 arguments, and 262,144 characters of JSON for all of them together;
- a `FormData`, as its text fields: at most 64 fields and 16 KiB. A file is refused.

React's own `$ACTION_` fields are left out. Validate every argument inside the operation, as you would
any request body; `requiredText` in the fixture's
[`input.ts`](https://github.com/arkorlab/reactive-state/blob/main/fixtures/next-project-todo/src/input.ts)
is an example.

## Refusing with your own code

`refuse(code, message?)` refuses the operation with a code of yours, which the page reads with
`operationRefusal(error)?.code`:

```ts
import { refuse } from '@arkorlab/reactive-state/server';

if ((await db.projects.count({ where: { ownerId: user.id } })) >= 10) {
  refuse('PROJECT_LIMIT', 'You can own 10 projects at most.');
}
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
imports it: every named export becomes an operation the authority can run.
