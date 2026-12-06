# Authorization

In reactive-state, access control is code you already know how to write: async functions that read
the session and the database and throw when the answer is no. The difference is where it runs and how
often: the authority runs it for every render, and again for every write.

## The building blocks

All from `@arkorlab/reactive-state/server` (or through your own `@/auth`):

| Function                             | What it does                                                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `requireUser(): Promise<User>`       | The session's user. With no session, or one that ended, the authority refuses with 401 (`UNAUTHENTICATED`).                                |
| `currentUser(): Promise<User\|null>` | The session's user, or `null`. A component that calls it renders for the request, whatever it answers.                                     |
| `forbidden(message?): never`         | Refuses the session what it asked: 403 (`FORBIDDEN`).                                                                                      |
| `refuse(code, message?): never`      | Refuses with a code of your own (422), which the page can read. See [Server operations](server-operations.md#refusing-with-your-own-code). |

`User` is `{ id: string }`.

## Write the rule once

```ts title="src/permissions.ts"
export async function assertCanEditTodo(user: User, projectId: string, id: string): Promise<void> {
  await assertCanEditProject(user, projectId);
  const todo = await db.todos.get(id);
  if (todo === null || todo.projectId !== projectId) forbidden();
}
```

Then call it where it applies:

- in the **server part** of every reactive component that shows or edits what it guards;
- inside `db.transaction` in every **server operation** that changes it;
- in a **route middleware** for a whole route (see [Route middleware](../guides/route-middleware.md)).

## Reads

The authority runs a component's server part before it renders the component. A `forbidden()` there
means the component renders nothing for that session. On a root, that is the whole page's reactive
content, and the page's error boundary shows; on a child, the parent decides what to render instead
(as the fixture's `TodoDetails` renders a read-only view for readers).

Live updates go through the same door: a page that follows a root receives a new frame only as the
authority rendered it **for that viewer**. A viewer who lost access gets a refusal on their next
render, and their stream ends with `revoked`.

## Writes: the replay

The authority does not trust a page's claim that it may write. For each write through a setter, it:

1. renders the page's root again for the writer, with the props the root was rendered with;
2. walks down to the component whose state is written, finding each component where it stood, with
   the props it was given;
3. runs that component's server part (and its parents'), as they are **now**;
4. checks that the component still binds the same field, with a setter.

A refusal anywhere on that path refuses the write (403). If the component is no longer rendered
there, renders with other props, or binds another field (the record moved, a permission now renders
another component in its place), the write has nothing to write to and is not made.

So the check that guards a write is the server part of the component that has the setter. A component
whose server part only checks **read** access, and which also has a setter, lets every reader write.

> [!WARNING]
> Put the check for changing the data in every component that uses a setter. Use separate components
> for reading and for editing, chosen by a parent that reads the permission once.

## What may cross to the browser

Return from your permission helpers only what the page needs:

```ts
return {
  project: { id: project.id, title: project.title },
  canEdit: owner || membership?.canEdit === true,
};
```

Values computed in a server part never reach the browser by themselves: a stateful component's JSX
may not read them, and the compiler refuses one that tries (`` `user` is computed in the server part,
on the authority; the browser never has it ``). A stateless component renders them on the authority;
the HTML and the frame then carry only the rendered result.

## Fields a page without a session may show

A table may name fields that a page rendered **without** a session may show:

```ts
projects: table({ title: text(), internalNote: text() }, { public: ['title'] }),
```

Everything else needs a session that your components let through.

## What a write trusts the page with

Two things in a write are the page's to say: the value of a `set`, and the values an update captured.
The authority checks both against the field (its type, length or range, `unique`) and checks that the
session may write it, but it does not recompute captured values. A bound the server must keep belongs
on the field or in a server operation. This is the model, described in
[`SECURITY.md`](../../SECURITY.md).

## Reporting a hole

A way for a page to see a value its component would refuse it, to change one it would refuse to
change, or for one session's state to reach another's, is a vulnerability. Report it privately, as
[`SECURITY.md`](../../SECURITY.md) describes.
