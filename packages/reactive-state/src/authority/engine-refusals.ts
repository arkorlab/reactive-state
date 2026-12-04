import { HTTP_BAD_REQUEST } from '../status.ts';
import { refusal, signInFirst } from './errors.ts';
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

/** A delivery cursor as a request hands it: a consumer's name, and a revision up to `last`. */
export function cursorOf(
  consumer: unknown,
  revision: unknown,
  last: number,
): { readonly consumer: string; readonly revision: number } {
  if (
    typeof consumer !== 'string' ||
    consumer === '' ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision > last
  ) {
    throw refusal(HTTP_BAD_REQUEST, 'INVALID_REVISION', 'The revision is not valid.');
  }
  return { consumer, revision };
}

/** A consumer's name: one without could never acknowledge, and would hold the log back for good. */
export function consumerOf(consumer: unknown): string {
  if (typeof consumer !== 'string' || consumer === '') {
    throw refusal(HTTP_BAD_REQUEST, 'INVALID_CONSUMER', 'Name the consumer.');
  }
  return consumer;
}
