import { isRouteParams, type RouteParams } from '../routing.ts';
import { BUILD_MISMATCH, HTTP_CONFLICT } from '../status.ts';
import { claimsOf, signed, TOKEN_VERSION } from './bindings.ts';
import { AuthorityError, denied } from './errors.ts';

/**
 * The tokens of a shared view, which the authority signs as it signs a binding: a view token, which
 * a page every visitor shares carries for its event stream — the route, its params and the build,
 * the generation it shows and the access epoch it was published in — and a generation token, which
 * the authority's own request for a generation's artifact carries, for the page's render to render
 * the generation the authority prepares rather than the one it serves.
 */

/** What each kind of token says it is. */
const VIEW = 'view';
const GENERATION = 'generation';
const SHELL = 'shell';

/**
 * The artifacts of a generation: the document, and the router's payload of it, of a view every
 * visitor shares; the shell, of a view the parts of which each visitor's resume renders.
 */
export type Profile = 'document' | 'rsc' | 'shell';

/** The profiles a generation token may name. */
const PROFILES: ReadonlySet<unknown> = new Set<Profile>(['document', 'rsc', 'shell']);

export interface ViewClaims {
  readonly route: string;
  readonly params: RouteParams;
  readonly build: string;
  readonly generation: number;
  readonly epoch: number;
}

export interface GenerationClaims {
  /** The view's key (`viewKeyOf`). */
  readonly view: string;
  readonly generation: number;
  readonly profile: Profile;
  readonly exp: number;
  /**
   * Of a shell's generation, the names of the parts it leaves to come, in order: what the page
   * renders a hole of each in place of, before its render asks the authority for the rest. Signed
   * with the rest, and read by no check of the authority's.
   */
  readonly parts?: readonly string[];
  /**
   * Of a shell's generation, the access epoch of its view: with the view and the generation, what
   * the shell's cached component is kept under (`shell-outer.tsx`) — a view let go of and taken in
   * again numbers its generations from the start, in an epoch of its own. Read by no check either.
   */
  readonly epoch?: number;
  /**
   * Of a shell's generation, the name of the one capture the token asks for, new for each: with the
   * rest, what the shell's cached component is kept under — so that no rendering kept of another
   * capture answers this one: a candidate a commit outran, whose number the next one takes, or an
   * attempt whose answer was lost. Read by no check either.
   */
  readonly capture?: string;
}

/** Whether `value` is a list of names: text, each of them. */
function isNames(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((name: unknown) => typeof name === 'string');
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function signView(secret: string, claims: ViewClaims): string {
  return signed(secret, VIEW, { ...claims });
}

/**
 * The claims of a view token this authority signed, for the build it runs; a refusal otherwise —
 * 403, or 409 for another build's page, which a reload brings up to this one, whatever version of
 * the claims its token holds.
 */
export function verifyView(secret: string, token: unknown, build: string): ViewClaims {
  const claims = claimsOf(secret, token);
  if (claims['t'] !== VIEW) {
    throw denied();
  }
  if (claims['build'] !== build) {
    throw new AuthorityError('The application was updated. Reload the page.', {
      code: BUILD_MISMATCH,
      status: HTTP_CONFLICT,
    });
  }
  const { epoch, generation, params, route } = claims;
  if (
    typeof route !== 'string' ||
    claims['v'] !== TOKEN_VERSION ||
    !isRouteParams(params) ||
    !isCount(generation) ||
    !isCount(epoch)
  ) {
    throw denied();
  }
  return { build, epoch, generation, params, route };
}

export function signGeneration(secret: string, claims: GenerationClaims): string {
  return signed(secret, GENERATION, { ...claims });
}

/**
 * The claims of a generation token this authority signed, before it expired; nothing for any other
 * token — a request that carries one is a visitor's like any other, and is served as one.
 */
export function generationOf(
  secret: string,
  token: unknown,
  now: number,
): GenerationClaims | undefined {
  let claims: Readonly<Partial<Record<string, unknown>>>;
  try {
    claims = claimsOf(secret, token);
  } catch {
    return undefined;
  }
  const { exp, generation, profile, view } = claims;
  if (
    typeof view !== 'string' ||
    !PROFILES.has(profile) ||
    claims['t'] !== GENERATION ||
    claims['v'] !== TOKEN_VERSION ||
    !isCount(generation) ||
    !isCount(exp) ||
    exp <= now
  ) {
    return undefined;
  }
  return { exp, generation, profile: profile as Profile, view };
}

/**
 * What the token a shell's resume carries says: the view and the generation of the shell the gate
 * answered, the access epoch it was answered in, the route and its params, the build and the
 * deployment of the site, the session it was answered to — a keyed digest of its id (`sessionTag`),
 * or `''` for a request of none — the revision the gate decided at, until when it holds, and a nonce
 * of its own.
 */
export interface ShellClaims {
  readonly view: string;
  /** The capture the shell is of (`GenerationClaims.capture`): of its cached component's key. */
  readonly capture: string;
  /** The names of the parts the shell left to come, in order: what the page renders a hole of. */
  readonly parts: readonly string[];
  readonly route: string;
  readonly params: RouteParams;
  readonly build: string;
  readonly deployment: string;
  readonly generation: number;
  readonly epoch: number;
  readonly session: string;
  readonly revision: number;
  readonly exp: number;
  readonly nonce: string;
}

export function signShell(secret: string, claims: ShellClaims): string {
  return signed(secret, SHELL, { ...claims });
}

/**
 * The claims of a shell's token this authority signed, before it expired; nothing for any other
 * token, which resumes nothing.
 */
export function shellOf(secret: string, token: unknown, now: number): ShellClaims | undefined {
  let claims: Readonly<Partial<Record<string, unknown>>>;
  try {
    claims = claimsOf(secret, token);
  } catch {
    return undefined;
  }
  const { build, deployment, epoch, exp, generation, nonce, params, revision, route, session } =
    claims;
  const { capture, parts, view } = claims;
  if (
    typeof view !== 'string' ||
    typeof capture !== 'string' ||
    typeof route !== 'string' ||
    typeof build !== 'string' ||
    typeof deployment !== 'string' ||
    typeof session !== 'string' ||
    typeof nonce !== 'string' ||
    !isNames(parts) ||
    claims['t'] !== SHELL ||
    claims['v'] !== TOKEN_VERSION ||
    !isRouteParams(params) ||
    !isCount(generation) ||
    !isCount(epoch) ||
    !isCount(revision) ||
    !isCount(exp) ||
    exp <= now
  ) {
    return undefined;
  }
  return {
    build,
    capture,
    deployment,
    epoch,
    exp,
    generation,
    nonce,
    params,
    parts,
    revision,
    route,
    session,
    view,
  };
}
