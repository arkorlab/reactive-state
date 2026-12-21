# Sharing and caching

By default the compiler shares what it can show renders alike for every visitor, and renders the rest
for each request. Two options add caching for prefetches. This page explains each and when to turn it
on or off.

## Per-request and shared renders

A route renders **for the request** when anything its tree, its route middleware's guards, its page
or its layouts reach:

- reads the session's identity (`requireUser()`, `currentUser()` even when it answers `null`);
- reads the request (`next/headers`, `searchParams`) or an input nothing tracks: the clock, chance,
  the network, a built-in of Node's, a statement that reads the database's own clock;
- imports a package the compiler has not read (a date library, a data client), or keeps state between
  calls;
- binds a column, shows a dynamic site, or holds a state the page writes.

A route that reads none of these, whose page renders one reactive root of its params, is **shared**:
the authority renders it once with no session, keeps it current as your tables change (a
_generation_), and answers every visitor with that, instead of a render of their own. The project
fixture's public board is such a page:

```tsx title="src/app/boards/[projectId]/page.tsx"
import PublicBoard from '@/components/public-board.reactive';

// A normal page. No cookies, session, cacheTag, refresh, or manual live Provider.
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <PublicBoard projectId={projectId} />;
}
```

```tsx title="src/components/public-board.reactive.tsx"
import PublicBoardLayout from '@/components/public-board-layout.reactive';
import PublicBoardStats from '@/components/public-board-stats.reactive';
import PublicBoardTodos from '@/components/public-board-todos.reactive';
import { requirePublishedProject } from '@/publication';

export default async function PublicBoard({ projectId }: { projectId: string }) {
  const project = await requirePublishedProject(projectId); // reads no session

  return (
    <PublicBoardLayout title={project.title}>
      <PublicBoardStats projectId={projectId} />
      <PublicBoardTodos projectId={projectId} />
    </PublicBoardLayout>
  );
}
```

The page follows the shared view, so a published change reaches every visitor. Nobody declares a
route shared: the compile finds it.

Notes:

- A shared view uses nothing of the session. A `forbidden()` in its guards or its root denies the
  view alike for a project that is not published and one that is not there.
- Where the host's edge runs the build's route gate, it answers each request of the route from one
  artifact the authority made of the generation. That is the host's to provide; without it, each
  request still renders the shared view, in the same round trip, from what the authority evaluated
  once.
- An application with a Next.js proxy (`proxy.ts`, or `middleware.ts` by its older name, beside the
  `app` directory: `src/proxy.ts` with `src/app`) has no shared routes: the proxy runs ahead of every
  request and may change any response, so the compiler registers every route as the request's.

### Shells and shared children

Two smaller forms of the same judgement apply to what is not wholly shared:

- A **shell**: a route whose root decides the visitor and then renders one reactive child of its
  props alone can be prerendered once for every visitor, with the parts each visitor sees (the
  components directly inside a `<Suspense>`) filled in per visitor. The route may read the session in
  the root's guards and in those parts, but not in the rest. No route of an application with its own
  sessions is a shell, nor a route under route middleware. See
  [A shell](../../packages/reactive-state/README.md#a-shell).
- A **shared child**: a component inside a session's render whose code reads nothing of the session
  or the request is rendered once for every viewer, through a cached component the compile writes
  (`.reactive/shared-child.tsx`).

### What a build says of the routes it renders for each request

A route rendered for each request is no error: it shows as a later first byte, or a later part of the
page, alone. So a production build says, once, which routes the server renders for each request and
why, a line each:

```text
@arkorlab/reactive-state: the server renders these routes for each request, as no one document serves every visitor:
- /projects/[projectId]/publication: `components/publication-settings` reads the session's identity (`requireUser`); and is no shell: `components/publication-settings` holds a state, which each session's frame carries
```

The compile's command says the same once it has written (not with `--check`), and `manifest.json`
holds the reason of each route (`private`, `unshelled`) and of each component that is no shared child
(`unshared`). `next dev` and `reactive dev` say nothing, and nor does a build with sharing off. See
[What a build says of the
routes](../../packages/reactive-state/README.md#what-a-build-says-of-the-routes-it-renders-for-each-request).

### Turning sharing off

`share: false` in `withReactiveState`, or `--no-share` on the compile, shares nothing: no route's
view, no shell, no child. Every root and child renders for its own session. Use it while you are
unsure which pages read the session, or where every page is private anyway. The fixtures of Drizzle
tables turn it off.

Sharing needs Next.js's Cache Components (`cacheComponents: true`): the compile writes the children
it shares as a `'use cache'` component. The build adapter turns it on where your config leaves it
unset; a config that wraps itself in `withReactiveState` without the adapter must set it, and is
told so.

## Prefetching roots

`prefetch` renders each per-request root inside Next.js's private cache (`'use cache: private'`), so
that a `<Link>`'s prefetch carries the root and the page shows it at once on navigation, then follows
it live from there.

```ts title="next.config.ts"
import { withReactiveState } from '@arkorlab/reactive-state/next/config';

export default withReactiveState(
  { cacheComponents: true, partialPrefetching: true },
  { prefetch: '30/60/300' }, // a cacheLife profile of the config, or stale/revalidate/expire in seconds
);
```

Unless set, no root is cached. The lifetime is held to what a prefetch needs: `stale` of 30 seconds
at least, `revalidate` above none and no later than `expire`, `expire` of 300 at least. A profile the
config does not define is refused when the config loads. See [Prefetchable
roots](../../packages/reactive-state/README.md#prefetchable-roots).

## Keeping roots in the deployment's cache

`prefetchCache: 'remote'` keeps those renders in the deployment's cache too (`'use cache: remote'`),
keyed by the reader's session, so a reload, a new tab or a prefetch is answered from the cache. It
needs both `prefetch` and your own `session` source: it is refused with the demo's sessions. A miss
waits for the cache lookup before the authority renders.

> [!CAUTION]
> A cache hit can serve the previous render after the reader's access changed. Before you turn on
> remote caching for roots behind access checks, call `expireKeptRootsOfUser(userId)` (the `user`
> your session source asserts) from `@arkorlab/reactive-state/next`, in a Server Action or a route
> handler of your Next.js server, on **every** path that changes someone's access, including changes
> made by another user or a background job. Where you cannot, keep caching private.

What expires kept roots by itself:

- an operation of the reader's that ran (at once, before its page renders again);
- a page's refresh for a session that ended, changed, or was refused;
- a notice that a view of the reader's changed, which the page answers by expiring its own session's
  roots;
- your own Server Actions that call `expireKeptRoots()` (from `@arkorlab/reactive-state/next`), for
  the acting session.

A root of a route, or of a persistent state, stays private whatever this says. See [Roots kept in the
deployment's cache](../../packages/reactive-state/README.md#roots-kept-in-the-deployments-cache).

## Choosing

| You have                                            | Use                                                      |
| --------------------------------------------------- | -------------------------------------------------------- |
| Private pages only, and want the simplest model     | `share: false`                                           |
| Public pages that show live data                    | the default sharing; keep the session out of their roots |
| Fast navigations between private pages              | `prefetch`                                               |
| Fast reloads too, and you control every access path | `prefetch` + `prefetchCache: 'remote'` + `session`       |

Where no authority runs, there is nothing to share or keep: see [A build without an
authority](../guides/no-authority.md).
