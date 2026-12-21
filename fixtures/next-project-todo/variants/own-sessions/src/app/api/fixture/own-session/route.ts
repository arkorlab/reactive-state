import { endSession, keptRootTag } from '@arkorlab/reactive-state/next';
import { revalidateTag } from 'next/cache';

import { session } from '@/own-session';
import {
  cookieHeader,
  cookieValue,
  isPerson,
  signInFor,
  serverSecret,
  SIGN_IN_SECONDS,
} from '@/own-session-cookie';

/**
 * The fixture's own sign-in and sign-out, which the variant's buttons ask for in place of the
 * demo's (whose route answers 404 once the application names its own sessions).
 *
 * - `POST` with `{ "user": "alice" | "bob" | "carol" }` signs the browser in as that person, with no
 *   password: a fixture's, as the demo's buttons were — anyone may sign in as anyone. Not as anyone
 *   else's browser: a request whose `Origin` is not the application's own is refused, and the cookie
 *   is `HttpOnly` and `SameSite=Strict`. A sign-in the browser held before is ended first.
 * - `DELETE` signs the browser out: the sign-in its cookie carries is ended — at the authority, which
 *   ends each stream of it (`endSession`), and in the deployment's cache, whose roots kept for it are
 *   expired — and the cookie taken away.
 */

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_UNAVAILABLE = 503;
/** The most characters a sign-in's body may hold. */
const MAX_BODY = 256;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function refusal(status: number, code: string, error: string): Response {
  return Response.json({ code, error }, { headers: NO_STORE, status });
}

/**
 * The host the browser addressed: the one a proxy in front of the application was asked for, the
 * request's own otherwise.
 */
function hostOf(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-host')?.split(',', 1)[0]?.trim();
  return forwarded ?? request.headers.get('host') ?? new URL(request.url).host;
}

/** Whether the request came from the application's own pages, as a Server Action is held to. */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  return origin !== null && URL.canParse(origin) && new URL(origin).host === hostOf(request);
}

/** Whether the browser asked over https: the request's own, or the one a proxy says it used. */
function secureOf(request: Request): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',', 1)[0]?.trim();
  return (forwarded ?? new URL(request.url).protocol.replace(/:$/u, '')) === 'https';
}

/**
 * Ends the sign-in the request's cookie carries, where it carries one: at the authority first —
 * each stream of it — and then the roots the deployment's cache keeps of it, so that no request
 * between the two has the authority render it again for the cache to keep. An authority that could
 * not be told is logged, and the roots are expired all the same: the streams renew within five
 * minutes, and ask the application's server again.
 */
async function endHeld(): Promise<void> {
  const held = await session();
  if (held === null) return;
  try {
    await endSession(held.id);
  } catch (error) {
    // eslint-disable-next-line no-console -- the fixture has no logger: said where its stack logs
    console.error('own-session: the authority did not end the session', error);
  }
  revalidateTag(await keptRootTag(held), { expire: 0 });
}

/** Whether the request says it carries a body larger than a sign-in's. */
function saysTooLarge(request: Request): boolean {
  const length = Number(request.headers.get('content-length') ?? '0');
  return !Number.isSafeInteger(length) || length > MAX_BODY;
}

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) {
    return refusal(HTTP_FORBIDDEN, 'ORIGIN_REJECTED', 'The origin does not match.');
  }
  const held = serverSecret();
  if (held === undefined) {
    return refusal(HTTP_UNAVAILABLE, 'NOT_CONFIGURED', 'The server holds no secret to sign in by.');
  }
  if (saysTooLarge(request)) {
    return refusal(HTTP_PAYLOAD_TOO_LARGE, 'TOO_LARGE', 'The request is too large.');
  }
  // A body sent of no length is read whole, and held to the same.
  const text = await request.text();
  if (text.length > MAX_BODY) {
    return refusal(HTTP_PAYLOAD_TOO_LARGE, 'TOO_LARGE', 'The request is too large.');
  }
  let user: unknown;
  try {
    ({ user } = JSON.parse(text) as { readonly user?: unknown });
  } catch {
    return refusal(HTTP_BAD_REQUEST, 'BAD_REQUEST', 'The body is no JSON.');
  }
  if (!isPerson(user)) {
    return refusal(HTTP_BAD_REQUEST, 'UNKNOWN_PERSON', 'No such person signs in here.');
  }
  await endHeld();
  const value = await cookieValue(held, signInFor(user, Date.now()));
  return Response.json(
    { user },
    {
      headers: {
        ...NO_STORE,
        'Set-Cookie': cookieHeader(value, SIGN_IN_SECONDS, secureOf(request)),
      },
    },
  );
}

export async function DELETE(request: Request): Promise<Response> {
  if (!sameOrigin(request)) {
    return refusal(HTTP_FORBIDDEN, 'ORIGIN_REJECTED', 'The origin does not match.');
  }
  await endHeld();
  return Response.json(
    { user: null },
    { headers: { ...NO_STORE, 'Set-Cookie': cookieHeader('', 0, secureOf(request)) } },
  );
}
