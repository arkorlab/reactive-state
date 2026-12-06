# Sharing and caching

By default the compiler shares what it can show renders alike for every visitor, and renders the rest
for each request. Two options add caching for prefetches. This page explains each and when to turn it
on or off.

## Per-request and shared renders

A component renders **for the request** when it, or anything it calls, reads the session
(`requireUser()`, `currentUser()` even when it answers `null`, a route middleware that reads it),
the clock, chance, the network, the request or its search params, or a library, or keeps state
between calls. Its frame is the session's own.

A component that reads none of these renders alike for every visitor. A route is shared only where
its page renders one reactive root of its params, and nothing that root, its children, the guards,
the page or a layout renders holds a state with a setter or a dynamic site. Such a route can be
answered with one **shared view**: the authority renders it once for each change of the
data it read (a _generation_), and every visitor is answered with that, rather than with a render of
their own. The fixture's public board is such a page:

```tsx title="src/app/boards/[projectId]/page.tsx"
import PublicBoard from '@/components/public-board.reactive';

// A normal page. No cookies, no session, no cache tags, no manual refresh.
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <PublicBoard projectId={projectId} />;
}
```

```tsx title="src/components/public-board.reactive.tsx"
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

The page follows the shared view, so a published change reaches every visitor.

Notes:

- A shared view uses nothing of the session. The session is read only to render the route for the
  request when it turns out not to be shared.
- Where the host's edge runs the build's route gate, the document itself is served as one artifact
  for every visitor. That is the host's to provide; without it, each request still renders the shared
  view, in the same round trip.
- An application with a Next.js proxy (`proxy.ts`, or `middleware.ts` by its older name, beside the
  `app` directory: `src/proxy.ts` with `src/app`) has no shared routes: the proxy runs ahead of every request and may change any response, so the compiler
  registers every route as the request's.

### Turning sharing off

`share: false` in `withReactiveState`, or `--no-share` on the compile, shares nothing: no route's
view, no child. Every root and child renders for its own session. Use it while you are unsure which
pages read the session, or where every page is private anyway.

Sharing needs Next.js's Cache Components (`cacheComponents: true`): the compile writes the children
it shares as a `'use cache'` component (`.reactive/shared-child.tsx`). The build adapter turns it on where your config leaves it unset; a config that wraps
itself in `withReactiveState` without the adapter must set it, and is told so.

## Prefetching roots

`prefetch` renders each per-request root inside Next.js's private cache (`'use cache: private'`), so
that a `<Link>`'s prefetch carries the root and the page shows it at once on navigation, then follows
it live from there.

```ts title="next.config.ts"
export default withReactiveState(
  { cacheComponents: true, cacheLife: { roots: { stale: 30, revalidate: 60, expire: 300 } } },
  { prefetch: 'roots' }, // a cacheLife profile of the config, or '30/60/300' in seconds
);
```

Unless set, no root is cached. A profile the config does not define is refused when the config loads.

## Keeping roots in the deployment's cache

`prefetchCache: 'remote'` keeps those renders in the deployment's cache too (`'use cache: remote'`),
keyed by the reader's session, so a reload, a new tab or a prefetch is answered from the cache. It
needs both `prefetch` and your own `session` source. A miss waits for the cache lookup before the
authority renders.

> [!CAUTION]
> A cache hit can serve the previous render after the reader's access changed. Before you turn on
> remote caching for roots behind access checks, call `expireKeptRootsOfUser(userId)` (the `user`
> your session source asserts) from `@arkorlab/reactive-state/next`, in a Server Action or a route
> handler of your Next.js server, on **every** path that changes someone's access, including changes
> made by another user or a background job. Where you cannot, keep caching private.

What expires kept roots by itself:

- an operation of the reader's that ran (at once, before its page renders again);
- a page's refresh for a session that ended, changed, or was refused;
- your own Server Actions that call `expireKeptRoots()` (from `@arkorlab/reactive-state/next`), for
  the acting session.

A root of a route, or of a persistent state, stays private whatever this says.

## Choosing

| You have                                            | Use                                                      |
| --------------------------------------------------- | -------------------------------------------------------- |
| Private pages only, and want the simplest model     | `share: false`                                           |
| Public pages that show live data                    | the default sharing; keep the session out of their roots |
| Fast navigations between private pages              | `prefetch`                                               |
| Fast reloads too, and you control every access path | `prefetch` + `prefetchCache: 'remote'` + `session`       |
