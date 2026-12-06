# Error codes

Every refusal carries an HTTP status and a code. Where you read it:

- **A page, of a refused operation:** `operationRefusal(error)?.code`. An operation whose outcome is
  `unknown` (`operationOutcome(error)`), which covers every 5xx code below, carries no code to the
  page; your server's `OperationError` has it as `.code`.
- **A page, of a root:** the error's digest (see [Errors and status](../guides/errors-and-status.md)).
- **Your server:** `authorityRefusal(error)`.

These codes are the framework's. `refuse(code)` may not use them, nor any code starting with
`AUTHORITY_` or `OPERATION_`: those prefixes are reserved for codes the authority adds.

## Codes you will meet in an application

| Code                       | Status  | Meaning                                                                                            | What to do                                                                                                            |
| -------------------------- | ------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `UNAUTHENTICATED`          | 401     | there is no session, or it ended                                                                   | sign in; the page renders again for whoever it is now                                                                 |
| `FORBIDDEN`                | 403     | your code called `forbidden()`: the session may not see or do this                                 | show a message of access                                                                                              |
| `INVALID_VALUE`            | 422     | a written value is not what the field holds: too long, out of range, of another type               | validate before writing; check the field's limits                                                                     |
| `UNIQUE_VIOLATION`         | 409     | another record holds the same values of a `unique` group                                           | tell the user the value is taken                                                                                      |
| `NOT_FOUND`                | 404     | there is no such record                                                                            | show that it is not found                                                                                             |
| `TARGET_CHANGED`           | 409     | what a write was aimed at changed before it landed                                                 | the page renders again; the user may retry                                                                            |
| `ROW_CHANGED`              | 409     | a bound row of your own database went on changing while it was written                             | try again                                                                                                             |
| `BUILD_MISMATCH`           | 409     | the page's code is not the authority's build                                                       | reload; `useReactiveStatus().mismatched` is `true`                                                                    |
| `OPERATION_REJECTED`       | 422     | the operation threw an error of its own (not `refuse` or `forbidden`) before it wrote              | throw `refuse(code)` to give the refusal a code of yours                                                              |
| `OPERATION_FAILED`         | 500     | the operation committed, or may have written your own tables, and then threw                       | the change stands: show the page again                                                                                |
| `OPERATION_UNSETTLED`      | 500     | an earlier attempt of this operation never settled, so its outcome is unknown                      | show the page again before retrying                                                                                   |
| `TOO_LARGE`                | 413     | a request, an update's captures, an operation's arguments or a view is past its [limit](limits.md) | send less                                                                                                             |
| `TOO_MANY_OPERATIONS`      | 429     | too many operations are running, or this id is still finishing                                     | the server resends; otherwise retry shortly                                                                           |
| `TOO_MANY_STREAMS`         | 429     | the session, the user or the authority holds as many event streams as it may                       | close tabs; the page asks again                                                                                       |
| `TOO_MANY_LIVE_STREAMS`    | 503     | the authority holds as many live streams as it can                                                 | the page asks again after a wait                                                                                      |
| `TOO_MANY_SHARED_STREAMS`  | 503     | the authority follows as many shared streams as it can                                             | the page asks again shortly                                                                                           |
| `TOO_MANY_VIEWS`           | 503     | every shared view the authority keeps is being made or followed                                    | ask again shortly                                                                                                     |
| `AUTHORITY_UNAVAILABLE`    | 503     | the authority did not answer                                                                       | the outcome of a write is unknown; see [Server operations](../concepts/server-operations.md#retries-and-at-most-once) |
| `AUTHORITY_NOT_CONFIGURED` | 503     | no authority is bound, and `REACTIVE_ENGINE_URL` or `REACTIVE_ENGINE_TOKEN` is unset or empty      | start with `reactive dev`; see [Deployment](../guides/deployment.md)                                                  |
| `NO_DEMO_SESSIONS`         | 404     | the app signs its users in itself: the demo sign-in is off                                         | use your own sign-in                                                                                                  |
| `NO_ASSERTED_SESSIONS`     | 404     | `endSession` was called, but the authority admits the demo's sessions                              | name your `session` source                                                                                            |
| `INVALID_SESSION_KEY`      | 400     | `endSession` was given something that is no session key                                            | pass `sessionKey(secret, id)`'s answer                                                                                |
| `INVALID_USER`             | 400     | the demo sign-in was given a user other than `alice`, `bob` or `carol`                             | sign in as `alice`, `bob` or `carol`                                                                                  |
| `AUTHORITY_ERROR`          | as sent | the authority, or something in front of it such as a proxy, answered an error with no code         | look at what answered: the authority's log, or the proxy's                                                            |

## Codes of the protocol

These mean a request did not have the shape the framework sends. You should not see them from the
compile's own output; they guard against requests made by hand.

| Code                   | Status | Meaning                                                            |
| ---------------------- | ------ | ------------------------------------------------------------------ |
| `INVALID_JSON`         | 400    | the body is not a JSON object                                      |
| `INVALID_ID`           | 400    | a record's id is not 1 to 64 letters, digits, `_` or `-`           |
| `INVALID_ROOT`         | 400    | a render request does not name a component, JSON props and a build |
| `INVALID_OPERATION`    | 400    | an operation call is not valid: its id, its arguments, its form    |
| `INVALID_REVISION`     | 400    | a revision is not valid                                            |
| `INVALID_SUBSCRIPTION` | 400    | an event stream names no valid subscription                        |
| `INVALID_VIEW`         | 400    | a view request is not valid, or names more than its limits         |
| `INVALID_CONSUMER`     | 400    | a change-log consumer is not named                                 |
| `INVALID_ROUTE`        | 400    | a shared render's props are not a JSON object it takes             |
| `INVALID_GUARD`        | 400    | a route's guards are not asked of a route and a URL                |
| `INVALID_GATE`         | 400    | a gate is not asked with the request's headers                     |
| `INVALID_SITE`         | 400    | a site is not a base path and whether its paths end with a slash   |
| `UNKNOWN_COMPONENT`    | 404    | there is no such component in this build                           |
| `UNKNOWN_OPERATION`    | 404    | there is no such server operation                                  |
| `OPERATION_REUSED`     | 409    | an operation id was sent again for another operation               |
| `UNKNOWN_UPDATER`      | 400    | there is no such registered update of this state                   |
| `UNKNOWN_ROUTE`        | 404    | there is no such route                                             |
| `REQUEST_DEPENDENT`    | 401    | a shared render was asked of a root that reads the request         |
| `GENERATION_GONE`      | 409    | the shared view's generation asked for is gone                     |
| `NOT_A_GENERATION`     | 403    | the request names no generation                                    |
| `METHOD_NOT_ALLOWED`   | 405    | the route serves another method                                    |
| `ORIGIN_REJECTED`      | 403    | a request to the route came from another origin                    |
| `HOST_REJECTED`        | 403    | the Node authority was asked on another host than loopback         |
| `INTERNAL_ONLY`        | 403    | an internal route was asked without the internal token             |
| `INTERNAL_ERROR`       | 500    | the authority failed                                               |

## Your own codes

`refuse(code, message?)` in a server operation refuses it with 422 and your code: a capital letter,
then capitals, digits or `_`, 64 characters at most, and none of the codes above or their prefixes.

It refuses the operation only while nothing is written: thrown after `db.transaction` committed, or
after the operation may have written your own (Drizzle) tables, it fails the operation instead
(`OPERATION_FAILED`, outcome `unknown`). Check first, then write.

```ts
import { refuse } from '@arkorlab/reactive-state/server';

refuse('PROJECT_LIMIT', 'You can own 10 projects at most.');
```

```tsx
if (operationRefusal(error)?.code === 'PROJECT_LIMIT') {
  // ...
}
```
