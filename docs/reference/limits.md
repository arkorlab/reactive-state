# Limits

Every bound the framework holds, where it is checked, and what happens past it. A limit is checked on
your Next.js server where it can be, before the authority is asked, and again by the authority. The
package README lists them with the rest of what the package does not do:
[Limits](../../packages/reactive-state/README.md#limits).

## Data

Your own database holds the constraints of your tables. The framework adds a few of its own to what a
state bound to a column writes ([Binding a row](../../packages/reactive-state/README.md#binding-a-row)):

| What                                    | Limit                                                                   | Past it                                                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A bound column of text                  | 2,000 UTF-16 units, well-formed, besides the database's own constraints | the write is refused (`INVALID_VALUE`)                                                                    |
| A bound column of a number              | a safe integer                                                          | the write is refused (`INVALID_VALUE`)                                                                    |
| A computed update of a row that changes | tried 3 times                                                           | refused (`ROW_CHANGED`)                                                                                   |
| A query a render reads                  | any SQL of your Drizzle                                                 | nothing is refused; a query whose rows no key condition names renders again for every change of its table |

## Renders

| What                                                                                         | Limit                                                                              | Past it                                                    |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Components one render renders                                                                | 2,000                                                                              | the render faults                                          |
| How deeply components render components                                                      | 64                                                                                 | the render faults                                          |
| How deeply JSON nests (a prop, a value)                                                      | 64 arrays and objects                                                              | refused                                                    |
| A root's props, for a shared render                                                          | 32,768 characters of JSON                                                          | the route is not shared: the root renders for each session |
| A root's props and a view's site inputs, as signed into the page's subscription and bindings | 4,096 characters of token (base64url of their JSON, with the token's other claims) | refused (`TOO_LARGE`)                                      |
| What one call to the authority may take                                                      | 5 seconds (a server operation awaits outside this)                                 | the call faults                                            |
| Renderings the authority remembers                                                           | 10,000, each for 30 seconds at most                                                | the expired, then the least recently used, are let go      |

## Dynamic sites (`VIEW_LIMITS`)

A dynamic site is a part of a component that the authority renders from a local state. When the page
changes such a state, it sends a view request, and the authority renders those sites again with the
new values. These limits bound one view request.

| Field          | Limit   | Bounds                                                                                                                                         |
| -------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `parts`        | 64      | parts of a root one view request names                                                                                                         |
| `sites`        | 16      | sites of each part                                                                                                                             |
| `bytes`        | 2,048   | bytes of the view's JSON, in UTF-8, in all                                                                                                     |
| `items`        | 16      | items the authority renders of a list site, each a rendering of its own                                                                        |
| `steps`        | 262,144 | work one call of a site's function may do: each call of a callback it hands to an array method counts, and so does the size of what it answers |
| `subscription` | 4,096   | characters of a view's subscription token                                                                                                      |

Past `parts`, `sites`, `bytes` or `subscription`, the request is refused (`INVALID_VIEW` or
`TOO_LARGE`). Past `items` or `steps`, the site's refusal is shown where the site stands, for the
error boundary around it, and the rest of the root renders as ever.

## Writes and operations (`REQUEST_LIMITS`)

| What                                    | Limit                                                                                     | Past it                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| An update's captured values             | 4,096 characters of JSON (`captures`)                                                     | refused (`TOO_LARGE`)                                                              |
| An operation's arguments, together      | 262,144 characters of JSON (`arguments`)                                                  | refused (`TOO_LARGE`)                                                              |
| An operation's arguments, in number     | 64                                                                                        | refused (`TOO_LARGE`)                                                              |
| A `FormData` argument                   | 64 entries, 16,384 bytes of names and values (React's `$ACTION_` fields aside); text only | the Server Action throws before any call (`RangeError`, or `TypeError` for a file) |
| An operation's id                       | 1 to 128 letters, digits, `_`, `:` or `-`                                                 | refused (`INVALID_OPERATION`)                                                      |
| A preparation's JSON (`PREPARED_LIMIT`) | 4,096 bytes                                                                               | the Server Action throws                                                           |
| A `changeSession` change                | 4,096 bytes of JSON, once per operation                                                   | `TypeError`                                                                        |
| A refusal's quoted message              | 500 characters                                                                            | cut                                                                                |
| A request body to the authority         | 1 MiB                                                                                     | refused (`TOO_LARGE`)                                                              |
| A route middleware's request body       | 4 MiB, read once for every envelope                                                       | refused (413)                                                                      |
| Writes in flight for one page           | 1, with 64 waiting; while offline a `set` waits, the newest of each run of one field's    | a new write is refused in the page                                                 |

## Concurrency

| What                                                                    | Limit                          | Past it                                                                            |
| ----------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------- |
| Server operations running at once beside the write queue, per authority | 64                             | `TOO_MANY_OPERATIONS`; the server resends while an earlier attempt may hold the id |
| Of those, per session                                                   | 16                             | `TOO_MANY_OPERATIONS`                                                              |
| Resends of an operation whose outcome is unknown                        | 3, waiting 200 ms and doubling | the outcome is reported `unknown`                                                  |

## Event streams

| What                                                     | Limit                                                                 | Past it                                                                                  |
| -------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Streams one session holds open                           | 16                                                                    | `TOO_MANY_STREAMS`                                                                       |
| Streams one user holds, over all their asserted sessions | 256                                                                   | `TOO_MANY_STREAMS`                                                                       |
| Streams the authority admits, all sessions together      | 4,096                                                                 | `TOO_MANY_STREAMS`                                                                       |
| Live streams one authority holds open at once            | 256, of which 128 for visitors without a session                      | `TOO_MANY_LIVE_STREAMS` (503); the page asks again after a wait                          |
| Shared views kept                                        | 1,000; one nobody follows is let go a day after it was last asked for | the least recently asked, unfollowed view is let go; `TOO_MANY_VIEWS` while all are held |
| Shared streams the authority follows                     | 999                                                                   | `TOO_MANY_SHARED_STREAMS` (503)                                                          |
| A shared view's artifact (its body and headers)          | 1 MiB                                                                 | the route is not shared: it renders for each request                                     |
| A stream of an asserted session, before it is renewed    | 5 minutes                                                             | the page asks your server again                                                          |

## Sessions

| What                                  | Limit                                        |
| ------------------------------------- | -------------------------------------------- |
| A demo session                        | 1 day                                        |
| An asserted session's `expires`       | at most 30 days ahead; later is read as none |
| An ended session key                  | refused for 30 days                          |
| An asserted session's `id` and `user` | 1 to 64 letters, digits, `_` or `-`          |
| A demo sign-in's body                 | 4,096 bytes                                  |

## Delivery (Durable Object)

| What                                     | Default | Option           |
| ---------------------------------------- | ------- | ---------------- |
| How often a followed store's log is read | 1 s     | `externalPollMs` |
