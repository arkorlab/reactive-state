# Live updates

Every root a page shows stays current by itself. You write nothing for it: no subscription, no
cache tag, no refresh call.

## Frames and revisions

The authority keeps one **revision** number, which every commit advances. A **frame** is one
confirmed view of a root: the rendered tree, the value of every field it binds, the revision they were
read at, the operations of this session it already reflects, and a digest of what it shows. A page
adopts a frame whole: it never shows one field from one revision beside another from an older one.

## Following a root

`LiveRoot` opens an event stream for each root (`GET /api/reactive-state/events?subscription=…`) with
the signed subscription that came with the frame. After a commit:

1. The authority finds the open roots that read a record the commit changed, or ran a query whose
   answer it may change.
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

The authority notes, while it renders, every record a component read (`get`, a field it binds) and
every query it ran (`findMany`, `count`, with their `where`). A change to a record any of those name,
or would name now, renders the component again. Nothing to declare: read with `db`, and the
dependency follows.

For a [Drizzle schema](../guides/drizzle.md), the unit is the table: the authority notes the tables
each statement read, and your tables' triggers log each statement that changed them.

## Pending writes

Between a write and its confirmation, the page shows the written value on top of the frame. When the
frame that includes the write arrives (the frame lists the operations it reflects), the pending value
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
- Your own database's change log is read every `externalPollMs` (a second unless set) while a
  stream follows. On the Durable Object, the change log of public fields is also posted to your app's
  internal changes route `deliveryDelayMs` after a commit (a second unless set), with the commits
  within it together.
