# `own-sessions`: the project fixture with its own sessions

The project fixture as an application that signs its people in itself, whose roots a link's
prefetch carries are kept in the deployment's cache too, by the reader's session: the first fixture
of `@arkorlab/reactive-state`'s personal views (the package README's "The application's own
sessions", "Prefetchable roots", "Roots kept in the deployment's cache" and "Personal views"). Every
other fixture signs in the demo's sessions, which keep nothing.

What it lays over the fixture:

- `next.config.ts`: `withReactiveState` with the application's own session source
  (`session: '@/own-session#session'`), a prefetch lifetime (`30/3/300`: a `revalidate` of three
  seconds, so that a read a few seconds after the last misses the Function's copy and reaches the
  authority) and `prefetchCache: 'remote'`. The compile then writes `sessions = 'asserted'`, and the
  demo's sign-in route answers 404.
- `src/own-session.ts`, the session source, and `src/own-session-cookie.ts`, the sign-in's cookie:
  the person, the sign-in's end and an id of its own, signed by the application's server. A cookie
  that is missing, of another shape, of no person of the fixture's, signed otherwise or past its end
  is no session. The cookie's key and the key the session is asserted under (`sessionKey`) are
  derived from the deployment's internal token (`REACTIVE_ENGINE_TOKEN`), which the application's
  server alone holds and each local run makes anew: the fixture commits no secret.
- `src/app/api/fixture/own-session/route.ts`: the sign-in (`POST` with `{ "user": "alice" }`) and
  sign-out (`DELETE`), and `src/fixture/session-buttons.tsx`, the buttons that ask for them in place
  of the demo's. **Anyone may sign in as anyone** — Alice the owner, Bob a member who may edit,
  Carol a member of no project — with no password, as the demo's buttons let anyone: it is a
  fixture, never a sign-in to copy as it is. It refuses a request of another origin, and its cookie
  is `HttpOnly` and `SameSite=Strict`. A sign-out ends the sign-in at the authority (`endSession`)
  and expires the roots the deployment's cache keeps of it.
- `/summary/[projectId]`: `ProjectSummary`, the project's totals, rendered through a component of
  another file (`src/fixture/kept-summary.tsx`), so that no route registers it: a kept root. Its
  layout links to the overview, which the router keeps it hidden behind.
- `/overview/[projectId]`: the project's title (`ProjectHeading`, a root its route registers, kept
  private), whose stream hears the notices of its reader's views, and a layout's
  `<Link prefetch>` to the totals, which the page does not show.

Every page of the fixture is kept, and answers each person as before.

## Running it

A variant is laid over the fixture: its `src` over the fixture's `src`, then its `next.config.ts`.
The package's tests lay variants over a copy of the fixture's `src` with `variantApplication`
(`packages/reactive-state/test/fixtures/application.ts`); nothing of this one is run by a test or a
script of this repository, so run it by hand where a change could move it.

In a copy of `fixtures/next-project-todo` that resolves the workspace's packages, with this
variant's `src` laid over its own, compile by the options the variant's config gives
`withReactiveState`, as a build's adapter does:

```sh
node ../../packages/reactive-state/src/compiler/cli.ts src --out .reactive --app src/app \
  --session '@/own-session#session' --prefetch 30/3/300 --prefetch-cache remote
pnpm typecheck
```

The fixture's own `compile` script reads no config: it compiles with the demo's sessions.

## What to look for

- **A link's prefetch carries the totals.** From Alice's overview, a change of the totals that her
  page does not show (Bob completes a to-do) has her page call `forget` once; Next.js then
  prefetches the totals' page again, and a click shows the new totals from what the prefetch
  carried, never the old ones. The page's rule is that no two calls begin less than ten seconds
  apart (`NOTICE_CALLS`), however fast the commits come.
- **A change the totals do not show** (a title) has her page call nothing and prefetch nothing.
- **A change made while she has no page open** leaves the deployment's cache with a document from
  before it: its first paint shows the old totals, the page's first stream says it missed a change,
  and the page renders the root again and shows the new totals with no reload.
- **Carol**, of no project, is sent no notice and calls nothing.
- **A reload past the copy's `revalidate`** is answered of Alice's kept view, evaluating nothing:
  `personalAnswers` of the authority's stats moves.
