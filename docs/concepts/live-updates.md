# Live updates

Every root a page shows stays current by itself. You write nothing for it: no subscription, no
cache tag, no refresh call.

Where no authority runs, nothing follows your data: see [A build without an
authority](../guides/no-authority.md).

## Frames and revisions

The authority keeps one **revision** number, which every commit advances: a write of a page, a
server operation, or a change your database's log tells of. A **frame** is one confirmed view of a
root: the rendered tree, the value of every column it binds, the revision they were read at, the
writes of this session it already reflects, and a digest of what it shows. A page adopts a frame
whole: it never shows one value from one revision beside another from an older one.

## Following a root

`LiveRoot` opens an event stream for each root (`GET /api/reactive-state/events?subscription=…`) with
the signed subscription that came with the frame. After a commit:

1. The authority finds the open roots whose last render read what the commit changed: a row a
   statement's `where` named, or a table it read whole.
2. For each, it renders the root again for that root's session.
3. If the new frame's digest differs, it sends a `frame` event; the page fetches and shows it.

A frame is rendered for its viewer, with their access as it is now. Nothing reaches a page that its
components would not render for that session.

The stream ends with `revoked` when the session ended, when the subscription is not this session's,
when the page's build is no longer the authority's, or when the root's render is refused with a code
of your own (`refuse`). A stream of an asserted session says `renew` as the session's stream lifetime
ends, and the page opens it again. The page then stops sending and renders again
for whoever it is now.

## Dependencies are what the code read

The authority notes, while it renders, each statement of your Drizzle that a component ran: its
table, and the key columns of its `where`. A change to a row those name, or would name now, renders
the component again. Nothing to declare: read with `orm`, and the dependency follows.

Each table of your schema carries triggers that log every statement that changed it, whoever ran
it: your own operations, a job, a migration, `psql`. The authority reads that log, so a change made
outside the application renders the pages that read it as well.

A read by key renders again only what read those rows: a primary, foreign or unique key, an indexed
column, a boolean or an enum. A query whose rows another condition names (an `OR`, a range, a
subquery's value) is rendered again for every change of its table. See [What the authority says of
what it follows](../../packages/reactive-state/README.md#what-the-authority-says-of-what-it-follows)
for the counts it keeps.

## Pending writes

Between a write and its confirmation, the page shows the written value on top of the frame. When the
frame that includes the write arrives (the frame lists the writes it reflects), the pending value
is dropped in its favour. If the authority refused the write, the page drops it and renders again.

## Dynamic sites

When a local state that a reactive child reads changes, the page asks the authority to render that
site again (`viewRoot`), sending the site's inputs. The answer is a frame with the new subtree; other
sites keep theirs. The request sends only the local states the page has set. For a state the page
has not set, the authority uses its own current value.

## Status the page can show

`useReactiveStatus()` (from `@arkorlab/reactive-state/react`) answers the page's status, inside any
root:

```ts
interface StoreStatus {
  pending: number; // writes made and not yet in a frame, queued ones too
  error: string | null; // why the last one failed
  offline: boolean; // an outcome stayed unknown through every resend; sending waits
  revoked: boolean; // the session ended, or a root's own refusal stopped the page
  mismatched: boolean; // the page's code no longer matches the authority's: reload
  primary: string | undefined; // the root that speaks for the page
}
```

The first root a page attaches also draws a small notice ("Reconnecting…", a refusal, or that the
app was updated, with a **Reload** button) as `<p data-reactive-state="notice" role="alert">`. It is
unstyled: style `[data-reactive-state='notice']` in your CSS. See
[Errors and status](../guides/errors-and-status.md).

## Costs and bounds

- A frame is rendered per viewer. A page that many people watch costs one render each, per commit
  that changes what it read. For a page that renders alike for every visitor, see
  [Sharing and caching](sharing-and-caching.md).
- The authority bounds how many streams it keeps open (`TOO_MANY_STREAMS`, `TOO_MANY_LIVE_STREAMS`)
  and how large a view may be. See [Limits](../reference/limits.md).
- Your database's change log is read every second (`externalPollMs`) while a stream follows. In
  PostgreSQL the authority also listens for what commits, so a change shows sooner.
- The transport is server-sent events over HTTP: one stream for each `LiveRoot`, no WebSocket.
