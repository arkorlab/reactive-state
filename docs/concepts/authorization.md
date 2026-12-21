# Authorization

In reactive-state, access control is code you already know how to write: async functions that read
the session and the database and throw when the answer is no. The difference is where it runs and how
often: the authority runs it for every render, and again for every write.

Where no authority runs, there is no replay and no `requireUser()`: check the request in the page or
in Next.js's proxy. See [A build without an authority](../guides/no-authority.md).

## The building blocks

All from `@arkorlab/reactive-state/server` (or through your own `@/auth`):

| Function                             | What it does                                                                                                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requireUser(): Promise<User>`       | The session's user. With no session, or one that ended, a root renders nothing and is not followed; a write or an operation is refused with 401 (`UNAUTHENTICATED`). |
| `currentUser(): Promise<User\|null>` | The session's user, or `null`. A component that calls it renders for the request, whatever it answers.                                                               |
| `forbidden(message?): never`         | Refuses the session what it asked: 403 (`FORBIDDEN`).                                                                                                                |
| `refuse(code, message?): never`      | Refuses with a code of your own (422), which the page can read. See [Server operations](server-operations.md#refusing-with-your-own-code).                           |

`User` is `{ id: string }`. Until you [connect your own sessions](../guides/authentication.md), the
user is one of the demo's three.

## Write the rule once

```ts title="src/permissions.ts"
export async function assertCanEditTodo(user: User, projectId: string, id: string): Promise<void> {
  await assertCanEditProject(user, projectId);
  const [todo] = await orm
    .select({ projectId: todos.projectId })
    .from(todos)
    .where(eq(todos.id, id));
  if (todo === undefined || todo.projectId !== projectId) forbidden();
}
```

Then call it where it applies:

- in the **server part** of every reactive component that shows or edits what it guards;
- in every **server operation** that changes it, and, where you can, in the statement that writes:
  one whose `where` holds the permission, so that no row is written the user may not write, whatever
  changed since the check read (see [Writing](../guides/drizzle.md));
- in a **route middleware** for a whole route (see [Route middleware](../guides/route-middleware.md)).

## Reads

The authority runs a component's server part before it renders the component. A `forbidden()` there
means the component renders nothing for that session, and nothing is thrown:

- **On a root**, the page's root renders empty and keeps following: its content comes back on its
  own once the session may see it.
- **On a child**, the child renders nothing in its place, and the rest of the tree renders as usual.
  A parent cannot catch a child's refusal. To show something else, read the permission in the parent
  and choose the child, as the fixture's `TodoDetails` renders `TodoReadOnly` for readers.

Only a render the authority refuses for its own reasons (it is unreachable, the page is of another
build) throws for the route's error boundary: see
[Errors and status](../guides/errors-and-status.md#a-render-the-authority-refused).

Live updates go through the same door: a page that follows a root receives a new frame only as the
authority rendered it **for that viewer**. A viewer who lost access sees the root render empty after
the next change it depends on, and the stream goes on. It ends with `revoked` only when the session
ends, or the subscription is not the session's.

## Writes: the replay

The authority does not trust a page's claim that it may write. The token a page holds for a state
names its target (the row, the column, the path of components down to it); it never carries a
permission. For each write through a setter, the authority:

1. renders the page's root again for the writer, with the props the root was rendered with;
2. walks down to the component whose state is written, finding each one by its place under its parent,
   and each dynamic site on the way with the inputs it had when the page got its binding;
3. runs that component's server part (and its parents'), as they are **now**;
4. checks that the component still binds the same column, with a setter.

A refusal anywhere on that path refuses the write (403). If the component is no longer rendered
there, renders with other props, or binds another row (the record moved, a permission now renders
another component in its place), the write has nothing to write to and is not made (409
`TARGET_CHANGED`).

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

Values computed in a server part never reach the browser by themselves. A stateful component may not
read them in its event handlers or its own markup, and the compiler refuses one that tries
(`` `user` is computed in the server part, on the authority; the browser never has it ``). It may:

- hand them as props to a reactive child, which the authority renders (outside any dynamic site);
- start a state from one (`useReactiveState(user.name)`), which sends that value to the page.

A stateless component renders them on the authority; the HTML and the frame then carry only the
rendered result.

What the browser does receive is what its code reads: the props, the evaluated states and the
bindings. A branch after the last hook cannot hold those back, so decide access before the first
client hook; see [Branches after the last
hook](../../packages/reactive-state/README.md#branches-after-the-last-hook).

## Visitors with no session

A component that reads no session renders alike for every visitor, whatever it reads, and a route
whose page renders only such a root is one shared document (see [Sharing and
caching](sharing-and-caching.md)). Nothing marks a table or a column as public. Guard what such a
component shows in its server part, as the fixture's public board does: it reads
`requirePublishedProject`, which refuses a project nobody published.

## What a write trusts the page with

Two things in a write are the page's to say: the value of a `set`, and the values an update captured.
The authority checks both against the column (its type, length, range, your constraints) and checks
that the session may write it, but it does not recompute captured values. A bound the server must
keep belongs on the column or in a server operation. This is the model, described in
[`SECURITY.md`](../../SECURITY.md).

## Reporting a hole

A way for a page to see a value its component would refuse it, to change one it would refuse to
change, or for one session's state to reach another's, is a vulnerability. Report it privately, as
[`SECURITY.md`](../../SECURITY.md) describes.
