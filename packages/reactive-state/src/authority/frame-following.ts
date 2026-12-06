import { type SubscriptionClaims, verifySubscription } from './bindings.ts';
import { isForbidden, signInFirst } from './errors.ts';
import type { Session } from './model.ts';

/** Who follows a frame's subscription, and what it claims (`followingOf`). */
export interface Following {
  readonly session: Session | undefined;
  readonly claims: SubscriptionClaims;
}

/**
 * Who follows the subscription of a frame of build `build`: the session the request names, where it
 * is active — of another viewer's subscription, refused (403) — or a visitor of none, where the
 * subscription is a visitor of none's: the request names no session, or one that ended, as a
 * public page rendered for a visitor of none goes on sending the cookie of one. Any other a
 * request of no active session presents is refused as one of no session always was (401); a
 * visitor of none's of another build, as a session's is (409).
 */
export function followingOf(
  secret: string,
  build: string,
  session: Session | undefined,
  subscription: unknown,
): Following {
  if (session !== undefined) {
    const claims = verifySubscription(secret, subscription, { build, session: session.id });
    return { claims, session };
  }
  try {
    const claims = verifySubscription(secret, subscription, { build, session: '' });
    return { claims, session: undefined };
  } catch (error) {
    throw isForbidden(error) ? signInFirst() : error;
  }
}
