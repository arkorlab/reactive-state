# Route middleware

A route middleware guards every route under a directory of your app, and may add headers to its
responses. It is a `middleware.ts` file in your app directory, beside the routes it covers.

```ts title="src/app/projects/[projectId]/middleware.ts"
import type { RouteMiddleware } from '@arkorlab/reactive-state/server';

import { requireRole } from '@/permissions';

export default (async ({ params }, next) => {
  await requireRole(params.projectId, 'editor');

  const response = await next();
  response.headers.set('X-Section', 'project');
  return response;
}) satisfies RouteMiddleware<{ projectId: string }>;
```

This is not Next.js's `proxy.ts`: a route middleware runs around every route under its directory
that renders a reactive root (and a page or route handler of none), and runs **wherever the route's
rule must hold**, not only on the page request. It needs the
[build adapter](deployment.md#building-the-nextjs-app), which sends each such route through the
compile's delivery route; a `middleware.ts` added while `next dev` runs takes a restart.

```prompt title="Guard a section of my app with a route middleware"
You are working in my Next.js app that uses reactive-state. Add a route middleware that guards the
routes I name, following
https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/route-middleware.md

Rules:
- Ask me which directory to guard and what the rule is, unless I already said.
- Write `middleware.ts` in that directory as `export default (async ({ params }, next) => { ... })
  satisfies RouteMiddleware<...>`, with one `await next()`, and nothing in the file but its imports
  and that export.
- Before `next()`, read only the params, the session and the database; call my existing permission
  helpers, or `forbidden()`. Never read `request` there.
- After `next()`, change only the response's headers.

Run the compile and fix any refusal by following the guide's rules. Report the file you wrote and
which routes it covers.
```

## Two parts, split at `next()`

The compiler splits the middleware at its one `await next()`:

| Part         | What it is                                                                                                    | Where it runs                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Guard**    | everything before `next()` that reads the database or the session, or depends on what does                    | in the authority, every time the route's preconditions are checked: each render, each write, each event stream |
| **Envelope** | constants computed from the request alone before `next()`, and what you do to the response's headers after it | on your Next.js server, once for each request                                                                  |

The guard runs again with the route's **params alone**, wherever the authority checks the route: a
write that a page of the route sends is refused when the guard refuses, even though no page request
is being made. That is why the guard may not read the request, and why what it reads of the database
is followed like a root's: a change to it checks the guard again.

```ts title="src/app/middleware.ts"
import type { RouteMiddleware } from '@arkorlab/reactive-state/server';

export default (async (_context, next) => {
  const requestId = crypto.randomUUID(); // envelope: of this request alone
  const response = await next();
  response.headers.set('X-Request-Id', requestId);
  return response;
}) satisfies RouteMiddleware;
```

## Refusing in the guard

Refuse as a component would, with `forbidden()` or a helper that calls it, or answer a response of your
own before calling `next()`:

```ts title="src/app/boards/[projectId]/middleware.ts"
import type { RouteMiddleware } from '@arkorlab/reactive-state/server';
import { eq } from 'drizzle-orm';

import { orm } from '@/db';
import { projects } from '@/schema';

export default (async ({ params }, next) => {
  const [project] = await orm
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, params.projectId));
  if (project === undefined) {
    return new Response('Not found', { status: 404 });
  }
  return next();
}) satisfies RouteMiddleware<{ projectId: string }>;
```

`redirect()` and `notFound()` from Next.js are refused in a guard: the authority, where the guard
runs, does not run React's or Next.js's code. Use `forbidden()`, or answer a `Response`. A guard's
response holds text or nothing, and it answers the route to every visitor, headers as the guard set
them.

## Nesting

Middleware files nest by directory: `app/middleware.ts` wraps `app/boards/middleware.ts`, which wraps
`app/boards/[projectId]/middleware.ts`. The outer one calls `next()` into the inner one, which calls it
into the route.

## Sharing

A guard that reads the session (`requireUser()`, `currentUser()`) makes every route under it render
for the request. A guard that reads only the database and the params, as the board guard above does,
leaves the route shared, and the delivery route asks the authority's gate for it: see
[Sharing and caching](../concepts/sharing-and-caching.md). Whatever the route, a response that goes
through the envelopes is `private`: a `public` or `s-maxage` directive an envelope sets makes no
shared cache keep it.

## The rules the compiler holds you to

The compiler refuses a middleware it cannot split so that the guard is never left out, and each
refusal says where. The full rules are in the package README:
[Route middleware](../../packages/reactive-state/README.md#route-middleware).

- **Shape.** `export default (async (context, next) => { … }) satisfies RouteMiddleware<…>`, or
  `export default async function (context, next) { … }`, and nothing else in the file but imports:
  declare what it uses in a module of your own, or inside the body. It takes its context and `next`
  by names of its own, with no defaults and nothing more; no type parameters; no generator; `next()`
  called once, at the top level of the body. Nothing follows `return next()`. An arrow of one
  expression that only answers `next()` does nothing and is refused: write a body.
- **The guard reads no request.** Read `request` only in a `const` of its own outside the guard,
  and only `params` inside it. The guard reads nothing from React or Next.js (`redirect`, `notFound`,
  `headers`).
- **Parts do not share.** The guard may not read what the envelope computed from the request; the
  part after `next()` may not read what the guard computed or imported, nor anything of the response
  but its headers (not its body). A runtime import read by both parts is refused: each part's module is evaluated
  separately, on the authority and on your server.
- **What both parts may read** is what no part can write into: the route's `params` (a member at a
  time), and constants of text, numbers, booleans and `null`. A constant of an object or a list read
  by both parts is refused, as each would hold a copy of its own; read a member at a time, or declare
  a constant of each primitive. See
  [What both parts of a route middleware may bind](../../packages/reactive-state/README.md#what-both-parts-of-a-route-middleware-may-bind).
- **No rendering code.** A middleware imports no component, Client Component or hook, and uses no
  `import()` or `import.meta`: import every module beside the others, at the top.
- **A page renders one root, or none.** A page under a middleware that renders a reactive root must
  render exactly one on every path of its page (under no `&&`, in both branches of a `?:`, past no
  early `return`), given its params as they are. Otherwise the root's entry would name no route, and
  the guard would be left out where the root renders. A root belongs to one route: one that two
  routes render is refused. See
  [What a compile registers](../../packages/reactive-state/README.md#what-a-compile-registers).
- **Routes a rewrite can place.** A catch-all, a parallel route's slot or an intercepting route
  under a middleware is refused, and so is a rewrite of your own that may send a request to a route
  under one.

## Typing params

`RouteMiddleware<{ projectId: string }>` types `params`. Each param is as Next.js hands a page its
params: the path's segment decoded and encoded again (`caf%C3%A9`, `a%2Fb`), the same before `next`
and after it. They are the params the server resolved, never what the browser claims.
