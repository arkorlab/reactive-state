# Errors and status

Things go wrong at four moments. Each has its own place to handle it:

| When               | What fails                                                    | Where you handle it                                                                                     |
| ------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Compile            | a component the compiler cannot show safe                     | the refusal's message, printed as `file:line:column: reason`. See [Troubleshooting](troubleshooting.md) |
| A root's render    | the session may not see it: `forbidden()`, no session         | nothing to catch: nothing renders in the root's place                                                   |
| A root's render    | the authority could not render it: unreachable, another build | the route's `error.tsx`                                                                                 |
| A setter's write   | the authority refused the value or the access                 | nothing to write: the page drops the pending value and shows the notice                                 |
| A server operation | refused, or its outcome unknown                               | `error.tsx`, or `try`/`catch` around the call, with `operationOutcome`                                  |

```prompt title="Handle reactive-state errors and status in my app"
You are working in my Next.js app that uses reactive-state. Make it handle failures well, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/errors-and-status.md

Do:
1. Add or update `error.tsx` for the routes that render reactive roots: tell a render the authority
   refused (its digest, as the guide shows) from a refused or unknown operation outcome
   (`operationOutcome`), and offer a retry.
2. Show my own refusal codes from `refuse(...)` with messages of their own.
3. Add a small saving indicator with `useReactiveStatus()` where people edit.
4. Style `[data-reactive-state='notice']` in my global CSS to match my design.

Keep my existing copy and styles. Report each file you changed.
```

## A render the session may not see

When a root's server part, or a permission helper it calls, throws `forbidden()`, or `requireUser()`
finds no session, nothing is thrown to your page: the root renders nothing in its place.

- After `forbidden()`, the page keeps following the root, and it appears on its own once the session
  may see it.
- With no session, the page does not follow it. It renders again once the reader signs in.

To show a message in the root's place, say it in the component: read `currentUser()`, which answers
`null` rather than refusing, and render your sign-in prompt for `null`.

A server part may also refuse with a code of its own, `refuse('PLAN_EXPIRED', 'Renew your plan.')`
from `@arkorlab/reactive-state/server`. That refuses the root's render as the application itself
(422): the session stands, the page's notice says the message, and the page holds its writes until
that root is gone or shows another frame.

## A render the authority refused

The page's render throws to the route's nearest `error.tsx` when the authority refuses the call
itself:

- it cannot be reached, or none is configured (`AUTHORITY_UNAVAILABLE`,
  `AUTHORITY_NOT_CONFIGURED`, 503);
- the page is of another build (`BUILD_MISMATCH`, 409), or names a component the build does not
  have (`UNKNOWN_COMPONENT`, 404);
- the root's props are too long to sign into the page's subscription (`TOO_LARGE`, 413).

Props that are not JSON throw a `TypeError` on your server before any call, with no digest.

The error's `digest` names the refusal, even in production, where Next.js hides the message:

```text
REACTIVE_STATE_REFUSED;<status>;<code>;<nonce>
```

On your server (an `onRequestError` hook of `instrumentation.ts`, for one), read it with
`authorityRefusal(error)` from `@arkorlab/reactive-state/next`, which answers `{ status, code }` or
`undefined` for any other error. In a Client error boundary, which may not import that server entry,
read the digest's fields yourself:

```tsx title="src/app/projects/[projectId]/error.tsx"
'use client';

const SAID: Readonly<Record<string, string>> = {
  '409': 'This page was updated. Reload it.',
  '503': 'The service is unavailable. Try again shortly.',
};

export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const [mark, status = ''] = (error.digest ?? '').split(';', 3);
  const said = mark === 'REACTIVE_STATE_REFUSED' ? SAID[status] : undefined;
  return (
    <main>
      <p role="alert">{said ?? 'Something went wrong.'}</p>
      <button type="button" onClick={() => retry()}>
        Try again
      </button>
    </main>
  );
}
```

Anything else a component throws is a fault, not a refusal: the page reads it again rather than
losing its access over it.

## A refused write

A setter's write is optimistic. When the authority refuses it (the user lost access, the row is gone,
a value breaks a `CHECK` or a unique key, the row changed under a condition), the page:

1. drops the pending value, and every other write of that binding when the refusal is of the binding
   itself (403, 404 or 409 `TARGET_CHANGED`);
2. renders the root again from the authority;
3. sets `useReactiveStatus().error` to why, which the page's notice shows.

There is nothing to catch: setters return nothing and never throw for a refusal. The codes of a bound
row's write are in [Database](drizzle.md#bind-a-row-to-a-state).

## A server operation's outcome

An operation ends one of three ways: it succeeded, it was **refused** (it did not run), or its outcome
is **unknown** (it may have run). See [Server operations](../concepts/server-operations.md).

Tell them apart with `operationOutcome(error)`, and read your own refusal code with
`operationRefusal(error)?.code`. Both come from `@arkorlab/reactive-state/react`, or the light
`@arkorlab/reactive-state/outcome` entry, which imports nothing:

```tsx title="src/app/error.tsx"
'use client';

import { operationOutcome, operationRefusal } from '@arkorlab/reactive-state/react';

const SAID = {
  failed: 'The operation could not be completed.',
  refused: 'The operation was not accepted. Check your input and your access.',
  unknown: 'We could not confirm the operation was saved. Reload to check.',
} as const;

export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const outcome = operationOutcome(error) ?? 'failed';
  const code = operationRefusal(error)?.code;
  return (
    <main>
      <p role="alert">
        {code === 'PROJECT_LIMIT' ? 'You own 10 projects already.' : SAID[outcome]}
      </p>
      <button type="button" onClick={() => retry()}>
        Show again
      </button>
    </main>
  );
}
```

Or catch it where you call the operation, in a Client Component the reactive component handed it to
as a prop (`create={addTask.bind(null, projectId)}`):

```tsx
try {
  await create(formData);
} catch (error) {
  if (operationOutcome(error) === 'refused') setMessage('Not accepted.');
  else throw error;
}
```

- `operationOutcome` answers `'refused'`, `'unknown'`, or `undefined` for any other error (a render's,
  or a Server Function whose answer never reached the page and may have run).
- `operationRefusal` answers `{ code }` for a refusal: your own `refuse(code)`, or the authority's
  (`FORBIDDEN`, `UNAUTHENTICATED` for a session that ended). See [Error codes](../reference/error-codes.md).
- After an **unknown** outcome, show the page again before trying again: the operation may have
  committed. The server already resent it up to three times under the same id.
- An operation that threw once its own SQL may have written is a failure (`OPERATION_FAILED`), not a
  refusal: check the permission before the first write. See [Database](drizzle.md#writing).

## The page's status

`useReactiveStatus()` answers the page's live status, inside any root (from
`@arkorlab/reactive-state/react`, in a Client Component or a reactive component's JSX):

| Field        | Meaning                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| `pending`    | how many writes were made and are not yet in a frame, queued ones too                                             |
| `error`      | why the last write failed, or `null`                                                                              |
| `offline`    | a write's outcome stayed unknown through every resend, and sending waits                                          |
| `revoked`    | the session ended (nothing is sent until the page is another session's), or a root's own refusal stopped the page |
| `mismatched` | the page's code no longer matches the authority's build: a reload is needed                                       |
| `primary`    | the root that speaks for the page: the first one attached                                                         |

```tsx title="src/controls/saving-indicator.tsx"
'use client';

import { useReactiveStatus } from '@arkorlab/reactive-state/react';

export function SavingIndicator() {
  const { pending, offline } = useReactiveStatus();
  if (offline) return <span>Offline: changes will be sent when the connection returns</span>;
  return pending > 0 ? <span>Saving…</span> : <span>Saved</span>;
}
```

While offline, a value given to a setter is still taken and shown, and sent once the connection
returns; an update (a function given to a setter) is refused.

## The notice

The first root a page attaches draws one notice for the whole page:

- **"Reconnecting…"** while `offline`;
- the last write's `error`, when there is one;
- **"The application was updated. Reload the page."** with a **Reload** button, when `mismatched`.

It renders as `<p data-reactive-state="notice" role="alert">`, with no styles. Style it in your CSS:

```css title="src/app/globals.css"
[data-reactive-state='notice'] {
  position: fixed;
  inset: auto 16px 16px auto;
  padding: 8px 12px;
  border: 1px solid #d4d4d8;
  border-radius: 8px;
  background: #fff;
  font-size: 14px;
}
```

## Errors in your own logs

Next.js hides messages in production, and keeps digests. To log the authority's refusals and
operation outcomes on your server, read both digests in `instrumentation.ts`:

```ts title="src/instrumentation.ts"
import type { Instrumentation } from 'next';

export const onRequestError: Instrumentation.onRequestError = async (error) => {
  const { authorityRefusal } = await import('@arkorlab/reactive-state/next');
  const { operationOutcome, operationRefusal } = await import('@arkorlab/reactive-state/outcome');
  const refusal = authorityRefusal(error);
  if (refusal !== undefined) console.warn('render refused', refusal.status, refusal.code);
  const outcome = operationOutcome(error);
  if (outcome !== undefined) console.warn('operation', outcome, operationRefusal(error)?.code);
};
```

The authority reports its own faults to the `onError` hook you give it: see
[Deployment](deployment.md#errors-from-the-authority).
