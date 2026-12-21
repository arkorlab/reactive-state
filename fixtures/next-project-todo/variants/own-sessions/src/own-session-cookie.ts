/**
 * The fixture's own sign-in, as an application that signs its people in itself keeps one: a cookie
 * that names the person, when the sign-in ends and an id of the sign-in's own, signed by the
 * application's server. It is a fixture's — anyone may sign in as any of its people, as the demo's
 * buttons let anyone — but it is read as an application's must be: a cookie that is missing, of
 * another shape, of a person the fixture does not have, signed otherwise or past its end is no
 * sign-in.
 *
 * Its two keys are derived (HKDF) from one secret of the server's, each for its own use: the
 * cookie's signature, and the key the session is asserted under (`sessionKey`), so that neither the
 * cookie nor the sign-in's id reaches the authority. An application derives them from a secret of
 * its sign-in's own; the fixture has none, and derives them from the deployment's internal token
 * (`REACTIVE_ENGINE_TOKEN`), which the application's server alone holds and each local run makes
 * anew. Web Crypto alone: the Function and the smoke's Node read it alike.
 */

/** The cookie the sign-in is carried in. */
export const OWN_SESSION_COOKIE = 'own_session';

/** The fixture's people: Alice owns both projects, Bob is a member of both who may edit, Carol of none. */
export const PEOPLE = ['alice', 'bob', 'carol'] as const;

export type Person = (typeof PEOPLE)[number];

/** How long a sign-in lasts, in seconds: an hour, well inside the thirty days the authority admits. */
export const SIGN_IN_SECONDS = 3600;

/** A sign-in as the cookie carries it: the person, its end (epoch milliseconds) and its own id. */
export interface SignIn {
  readonly person: Person;
  readonly expires: number;
  readonly id: string;
}

const MS_PER_SECOND = 1000;
/** The cookie's version, its first part. */
const VERSION = 'v1';
/** How many parts the cookie's value is of: the version, the person, the end, the id, the signature. */
const PARTS = 5;
/** An end as the cookie writes it: epoch milliseconds, in digits alone. */
const EXPIRES = /^\d{1,15}$/u;
/** The sign-in's id: 16 random bytes, base64url. */
const ID_BYTES = 16;
const ID = /^[\w-]{22}$/u;
/** The signature: an HMAC-SHA256, base64url. */
const SIGNATURE = /^[\w-]{43}$/u;
const KEY_BITS = 256;
const SALT = 'fixtures/next-project-todo/own-sessions';

/** `bytes` as base64url, unpadded. */
function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** The bytes of `text`, base64url: what `base64url` wrote, which the caller checked the shape of. */
function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (character) => character.codePointAt(0) ?? 0);
}

/** Whether `value` is one of the fixture's people. */
export function isPerson(value: unknown): value is Person {
  return PEOPLE.some((person) => person === value);
}

/**
 * The secret the sign-in's keys are derived from: the deployment's internal token, which the
 * application's server alone holds; none where it holds none, of which no sign-in is read or made.
 */
export function serverSecret(): string | undefined {
  const token = process.env['REACTIVE_ENGINE_TOKEN'];
  return token === undefined || token === '' ? undefined : token;
}

/** The key of `use`, derived from `secret`: 32 bytes. */
async function derived(
  secret: string,
  use: 'cookie' | 'session',
): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  const source = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      hash: 'SHA-256',
      info: encoder.encode(`${use}/v1`),
      name: 'HKDF',
      salt: encoder.encode(SALT),
    },
    source,
    KEY_BITS,
  );
  return new Uint8Array(bits);
}

/** The secret `sessionKey` is given, derived from `secret`: never the cookie's key. */
export async function sessionKeySecret(secret: string): Promise<string> {
  return base64url(await derived(secret, 'session'));
}

/** The cookie's signing key, derived from `secret`. */
async function cookieKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    await derived(secret, 'cookie'),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['sign', 'verify'],
  );
}

/** What the signature covers: every part of the cookie but itself. */
function signedPart({ expires, id, person }: SignIn): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode([VERSION, person, String(expires), id].join('.'));
}

/** A new sign-in of `person` at `now`, under a random id of its own. */
export function signInFor(person: Person, now: number): SignIn {
  const id = base64url(crypto.getRandomValues(new Uint8Array(ID_BYTES)));
  return { expires: now + SIGN_IN_SECONDS * MS_PER_SECOND, id, person };
}

/** The cookie's value of `signIn`, signed under `secret`. */
export async function cookieValue(secret: string, signIn: SignIn): Promise<string> {
  const signature = await crypto.subtle.sign('HMAC', await cookieKey(secret), signedPart(signIn));
  return [
    VERSION,
    signIn.person,
    String(signIn.expires),
    signIn.id,
    base64url(new Uint8Array(signature)),
  ].join('.');
}

/**
 * The sign-in `value` carries, read under `secret`: none for no value, one of another shape, of a
 * person the fixture does not have, signed otherwise, or past its end by `clock` — which is read of
 * a cookie whose signature holds alone: a page's render reads no clock for a request of none, which
 * Next.js refuses outside a cache as it prerenders.
 */
export async function signInOf(
  secret: string,
  value: string | undefined,
  clock: () => number,
): Promise<SignIn | null> {
  const parts = value?.split('.') ?? [];
  if (parts.length !== PARTS) return null;
  const [version = '', person = '', end = '', id = '', signature = ''] = parts;
  if (
    version !== VERSION ||
    !isPerson(person) ||
    !EXPIRES.test(end) ||
    !ID.test(id) ||
    !SIGNATURE.test(signature)
  ) {
    return null;
  }
  const signIn: SignIn = { expires: Number(end), id, person };
  const signed = await crypto.subtle.verify(
    'HMAC',
    await cookieKey(secret),
    bytesOf(signature),
    signedPart(signIn),
  );
  return signed && Number.isSafeInteger(signIn.expires) && signIn.expires > clock() ? signIn : null;
}

/**
 * The cookie that carries `value` for `seconds` — none, to take it away — on the application's own
 * origin: `HttpOnly`, `SameSite=Strict`, and `Secure` where the browser asked over https.
 */
export function cookieHeader(value: string, seconds: number, secure: boolean): string {
  const flags = ['Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${String(seconds)}`];
  if (secure) flags.push('Secure');
  return [`${OWN_SESSION_COOKIE}=${value}`, ...flags].join('; ');
}
