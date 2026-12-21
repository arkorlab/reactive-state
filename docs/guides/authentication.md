# Authentication

Every render, write and stream is made for a **session**, and your code reads its user with
`requireUser()` or `currentUser()`. Where the session comes from is your choice:

| Sessions             | Who signs users in                                            | For                                   |
| -------------------- | ------------------------------------------------------------- | ------------------------------------- |
| The demo's (default) | the authority, with no password, as `alice`, `bob` or `carol` | trying the framework, tests, examples |
| Your own             | your app's sign-in; your server vouches for each session      | every real application                |

> [!WARNING]
> The demo's sessions are not a sign-in. Anyone can open one as any of the demo's users. Use your
> own session source before anything reaches real users.

## Reading the user

```ts
import { currentUser, forbidden, requireUser } from '@arkorlab/reactive-state/server';

const user = await requireUser(); // { id: string }, or the authority's 401 when there is no session
const maybe = await currentUser(); // { id: string } | null
```

Both read the session, so a component that calls either renders for the request, even when
`currentUser()` answers `null`. See [Sharing and caching](../concepts/sharing-and-caching.md).

Re-export them from a module of your own (`src/auth.ts`), so that every component imports `@/auth`
and you can change where the user comes from in one place:

```ts title="src/auth.ts"
export { currentUser, requireUser } from '@arkorlab/reactive-state/server';
export type { User } from '@arkorlab/reactive-state/server';
```

## Demo sessions

Without a `session` option, the authority opens sessions itself. A page signs in by posting a demo
user's name to the compile's route, and the answer sets the `reactive_session` cookie:

```tsx title="src/components/sign-in.tsx"
'use client';

import { useRouter } from 'next/navigation';

export function SignIn() {
  const router = useRouter();
  async function signIn(user: string) {
    await fetch('/api/reactive-state/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user }),
    });
    router.refresh();
  }
  return (
    <button type="button" onClick={() => void signIn('alice')}>
      Sign in as alice
    </button>
  );
}
```

- The users are `alice`, `bob` and `carol`; any other name is refused with `INVALID_USER`.
- The sign-in and sign-out requests must carry the page's own `Origin` header, as a browser's
  `fetch` does; one without it, or of another host, is refused with 403 (`ORIGIN_REJECTED`). A script
  or a test that posts to it sends that header itself.
- A demo session lasts a day. The cookie is `HttpOnly`, `SameSite=Strict`, and `Secure` over https.
- Once your app names its own `session` source, `/api/reactive-state/session` is not served: it
  answers 404.

## Your own sessions

```prompt title="Connect my app's sign-in to reactive-state"
You are working in my Next.js app that uses reactive-state with its demo sessions. Connect my own
sign-in instead, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/authentication.md

Steps:
1. Find how my app signs users in (Auth.js, Clerk, Lucia, Better Auth, a custom cookie...). If you
   cannot tell, ask me.
2. Write `src/session.ts` exporting a `SessionSource` named `session`: read the sign-in's session
   from the request's cookies, and answer `{ id: await sessionKey(secret, appSessionId), user,
   expires }`, or `null`. Never put the sign-in's own token in `id`. Cap `expires` at 30 days.
3. Read the secret from an environment variable (`REACTIVE_SESSION_SECRET`), and add it to
   `.env.example`. Do not commit a real secret.
4. Pass `session: '@/session#session'` to `withReactiveState` in next.config.ts.
5. Call `endSession(key)` from my sign-out, after my own session has ended.
6. Remove every use of the demo sign-in (`/api/reactive-state/session`).

Run `pnpm exec reactive dev`, sign in and out, and report each file you changed.
```

Your server tells the authority who the user is with every call. You write a **session source**: a
function that reads your sign-in's session from the request and answers an `AssertedSession`.

### 1. Write the session source

```ts title="src/session.ts"
import { sessionKey, type SessionSource } from '@arkorlab/reactive-state/next';
import { cookies } from 'next/headers';

import { readSignIn } from '@/sign-in'; // your own: the sign-in's session, or null

const MAX_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export const session: SessionSource = async () => {
  const signIn = await readSignIn(await cookies());
  if (signIn === null) return null;
  return {
    id: await sessionKey(process.env['REACTIVE_SESSION_SECRET']!, signIn.id),
    user: signIn.userId,
    expires: Math.min(signIn.expiresAt.getTime(), Date.now() + MAX_LIFETIME_MS),
  };
};
```

An `AssertedSession` is three fields:

| Field     | Holds                                                                                                          |
| --------- | -------------------------------------------------------------------------------------------------------------- |
| `id`      | a stable key for this sign-in, made by `sessionKey(secret, appSessionId)`: 1 to 64 letters, digits, `_` or `-` |
| `user`    | the user's id, as `requireUser().id` answers it: 1 to 64 letters, digits, `_` or `-`                           |
| `expires` | when the session ends, in epoch milliseconds; at most 30 days ahead                                            |

Rules for the source:

- It runs on your server, in a page's render and in a route's handler alike. Read the request's
  cookies, as your sign-in does. Do not call `connection()`: a root that a link's prefetch carries may
  not wait for it.
- Answer `null` for a request with no session. Anything that is not a well-formed `AssertedSession`
  is read as none, and so is one that expired or reaches further than 30 days.
- `sessionKey(secret, appSessionId)` is an HMAC-SHA256 of your session's id under `secret`, as
  base64url (43 characters). The authority, its change log and your pages see only the key, never
  your session's id or token. Keep `secret` out of the repository.

### 2. Name it in the config

```ts title="next.config.ts"
import { withReactiveState } from '@arkorlab/reactive-state/next/config';

export default withReactiveState({ cacheComponents: true }, { session: '@/session#session' });
```

The value is `<module>#<export>`; the compile's command takes it as `--session`. The compile writes
your source into everything that calls the authority, and the authority then admits only sessions
your server asserts.

### 3. End sessions on sign-out

```ts title="src/app/sign-out/actions.ts"
'use server';

import { endSession, sessionKey } from '@arkorlab/reactive-state/next';
import { cookies } from 'next/headers';

import { readSignIn, signOut } from '@/sign-in';

export async function signOutAction(): Promise<void> {
  const signIn = await readSignIn(await cookies());
  await signOut(); // your own sign-in's session ends first
  if (signIn !== null) {
    await endSession(await sessionKey(process.env['REACTIVE_SESSION_SECRET']!, signIn.id));
  }
}
```

`endSession(key)` ends, for good, every session asserted under that key, and closes each of their
streams: a tab left open stops following and renders again as signed out. It throws when the authority
refused the key or did not answer; decide whether your sign-out waits for it. An ended key stays
refused for 30 days, as long as any session asserted under it could last.

### How long a page trusts a session

A page's stream of your session is renewed at least every five minutes: the page asks your server
again, through your source, whether the session still stands. A session your sign-in ended without
`endSession` therefore stops at the latest at that renewal, or at its `expires`.

The package README has the whole protocol
([The application's own sessions](../../packages/reactive-state/README.md#the-applications-own-sessions)),
and `fixtures/next-project-todo/variants/own-sessions` holds a source, its sign-in cookie and a
sign-out that ends the key.

## Changing the session from an operation

The authority keeps none of your app's cookies. When a [server operation](../concepts/server-operations.md)
should change the session (switching the active project, accepting an invitation), the operation asks
for it, and your server applies it:

```ts title="src/actions/active-project.ts"
'use server';

import { changeSession, forbidden, requireUser } from '@arkorlab/reactive-state/server';
import { and, eq } from 'drizzle-orm';

import { orm } from '@/db';
import { members } from '@/schema';

export async function switchProject(projectId: string): Promise<void> {
  const user = await requireUser();
  const [member] = await orm
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.projectId, projectId), eq(members.userId, user.id)));
  if (member === undefined) forbidden();
  changeSession({ activeProject: projectId });
}
```

```ts title="src/session-change.ts"
import type { SessionChange } from '@arkorlab/reactive-state/next';
import { cookies } from 'next/headers';

export const applySessionChange: SessionChange = async (change) => {
  const { activeProject } = change as { activeProject?: unknown };
  if (typeof activeProject !== 'string') return;
  (await cookies()).set('active_project', activeProject, { httpOnly: true, path: '/' });
};
```

```ts title="next.config.ts"
import { withReactiveState } from '@arkorlab/reactive-state/next/config';

export default withReactiveState(
  { cacheComponents: true },
  { session: '@/session#session', sessionChange: '@/session-change#applySessionChange' },
);
```

- `changeSession(change)` takes JSON of 4 KiB at most, once per operation, and only in a server
  operation. Anything else throws a `TypeError`, as does a call made while a transaction the
  operation opened is still open: call it once the transaction has returned.
- Your `sessionChange` runs on your server **after** the operation succeeded and **before** the page
  renders again. An operation that refuses, throws or fails carries no change.
- An error your applier throws is the Server Action's: the operation ran all the same, and the page is
  not rendered again.
- Without a `sessionChange` option, a change is logged and left unapplied.

## Preparing an operation

The authority makes no call to anything outside it, and holds none of your server's secrets. When an
operation needs something only your server can look up (a token from your identity provider, a
record of a third-party API), a **preparation hook** looks it up on your server before the call is
sent, and the operation reads the result with `prepared()`:

```ts title="src/prepare.ts"
import type { OperationPreparation } from '@arkorlab/reactive-state/next';

import { lookUpPlan, userMayManage } from '@/accounts'; // your own
import { session } from '@/session';

export const prepareOperation: OperationPreparation = async ({ module, name, args }) => {
  if (module !== 'actions/plans' || name !== 'upgrade') return undefined;
  const asserted = await session();
  const [teamId] = args;
  // Authorize first: the hook runs before the authority's own checks.
  if (
    asserted === null ||
    typeof teamId !== 'string' ||
    !(await userMayManage(asserted.user, teamId))
  ) {
    return undefined;
  }
  return { plan: await lookUpPlan(teamId) };
};
```

```ts title="src/actions/plans.ts"
'use server';

import { prepared, refuse } from '@arkorlab/reactive-state/server';

import { applyPlan } from '@/accounts'; // your own

export async function upgrade(teamId: string): Promise<void> {
  const context = prepared(); // the hook's JSON, or undefined
  if (context === undefined) refuse('PLAN_UNAVAILABLE');
  await applyPlan(teamId, context);
}
```

```ts title="next.config.ts"
import { withReactiveState } from '@arkorlab/reactive-state/next/config';

export default withReactiveState(
  { cacheComponents: true },
  { session: '@/session#session', prepareOperation: '@/prepare#prepareOperation' },
);
```

Rules:

- The hook needs your own `session` source (the compile refuses it without one); it runs once per
  call, after the source authenticated the request with an unexpired session. Once a hook is named,
  every operation needs a signed-in session, even one the hook ignores: a call without one is refused
  with 401 (`UNAUTHENTICATED`).
- It is handed `{ module, name, args }`: the operation's module (from `src`, without its extension),
  its export, and its arguments as the operation will read them (copies; a form as a `FormData` of its
  text fields).
- **Authorize the caller** for the operation and the resource before you read anything protected.
  The hook runs before the authority's checks, with arguments the browser chose.
- Keep it read-only: make the change in the operation, which the authority authorizes and runs once.
- Answer JSON of up to 4 KiB, or `undefined` for no preparation. An error ends the Server Action
  before the operation is sent.
- `prepared()` is read in the operation's own async context. Outside it, or after the operation
  settled, it throws a `TypeError`.
- The authority keeps nothing of what the hook answered.

## When access changes

A page's frames are rendered with the viewer's access as it is now, so a revoked membership of a
table the authority follows hides what it guarded at the next render. Where access is decided by
something the authority does not follow (another service, a module's own state), or where you keep
roots in the deployment's cache (`prefetchCache: 'remote'`), call `expireKeptRootsOfUser(user)` from
`@arkorlab/reactive-state/next` wherever someone's access changes. See
[Sharing and caching](../concepts/sharing-and-caching.md).

| Function                      | Expires                                                                  | Where it may be called             |
| ----------------------------- | ------------------------------------------------------------------------ | ---------------------------------- |
| `expireKeptRootsOfUser(user)` | every kept root of every session of `user`, whoever asks                 | a Server Action or a route handler |
| `expireKeptRoots(source?)`    | the kept roots of the request's own session, and the pages it prefetched | a Server Action only               |

Both expire by a tag shared by a bucket of about one in 1,024 sessions or users: a few others'
kept roots are expired too, and their next request asks the authority. That costs a render, never
stale data.
