import { type SessionSource, sessionKey } from '@arkorlab/reactive-state/next';
import { cookies } from 'next/headers';
import { cache } from 'react';

import { OWN_SESSION_COOKIE, serverSecret, sessionKeySecret, signInOf } from '@/own-session-cookie';

/**
 * The session the fixture's own sign-in vouches for (`withReactiveState({ session })`), on the
 * application's server alone: the key it is asserted under — of the sign-in's own id, never the
 * cookie — the person, and the sign-in's end, the same for every request of the sign-in, as a kept
 * root's cache key holds it. None for a request whose cookie is no sign-in (`signInOf`). It reads
 * the request's cookies, never `connection()`, and writes nothing; it reads the clock only of a
 * cookie whose signature holds, as a kept root's entry calls it outside any cache for a request of
 * no session, where Next.js refuses a read of the clock as it prerenders. React deduplicates its
 * calls in one render; a route's handler reads the cookie again.
 */
export const session: SessionSource = cache(async () => {
  const held = serverSecret();
  if (held === undefined) return null;
  const value = (await cookies()).get(OWN_SESSION_COOKIE)?.value;
  const signIn = await signInOf(held, value, () => Date.now());
  if (signIn === null) return null;
  return {
    expires: signIn.expires,
    id: await sessionKey(await sessionKeySecret(held), signIn.id),
    user: signIn.person,
  };
});
