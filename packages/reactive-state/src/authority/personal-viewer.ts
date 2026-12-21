import type { Session } from './model.ts';

/**
 * A user with no live session, as a personal view evaluated behind a commit evaluates for one
 * (`personal-render.ts`): the application's guards and code run as the user — `requireUser()` and
 * `currentUser()` answer `{ id }`, as they do of any session of the user's — and nothing of the
 * render goes to any caller: no frame, no binding, no answer is made of it, and what it read is the
 * view the authority keeps of the user, answered to a session of the user alone, resolved and
 * framed for that session (`personal-answer.ts`).
 *
 * What makes one is the object itself, never a value it holds: `Sessions.current` lets through
 * only an object this module made (`isBackground`), which leaves it to the pump alone. A request
 * names its session by a value — an asserted session's fields, a demo session's id — which
 * `Sessions.resolve` reads into a new object of its own every time, so no request presents one:
 * its fields copied are no asserted session (an id of no record's shape, no `user`), and an id of
 * its is no demo session's. Its `id` is of no session's shape either (`\0background`), so that a
 * frame or a binding, were one ever signed of it, would be followed by no session.
 */

/** The id every background identity goes by: no session's — asserted or the demo's — is ever it. */
const BACKGROUND_ID = '\0background';

/** The identities this module made, by the object: what alone is let through as one. */
const BACKGROUND = new WeakSet<Session>();

/** A user with no live session, for a render no request asked for: of no expiry, no key. */
export function backgroundSession(user: string): Session {
  const session: Session = Object.freeze({
    expires: Infinity,
    id: BACKGROUND_ID,
    userId: user,
  });
  BACKGROUND.add(session);
  return session;
}

/** Whether `session` is an identity `backgroundSession` made, and no request's. */
export function isBackground(session: Session): boolean {
  return BACKGROUND.has(session);
}
