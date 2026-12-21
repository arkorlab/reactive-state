import { signInFirst } from './errors.ts';
import type { Session } from './model.ts';
import type { Sessions } from './sessions.ts';

/** What the engine refuses of what a request hands it, before it does what the request asks. */

/** The session a request names, where it is active: of none, or one that ended, refused (401). */
export function activeSession(sessions: Sessions, id: unknown): Session {
  const session = sessions.resolve(id);
  if (session === undefined) {
    throw signInFirst();
  }
  return session;
}
