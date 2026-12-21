import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { cache, createElement, type ReactNode, Suspense } from 'react';

import { AUTHORITY_UNAVAILABLE, type SessionId } from '../client/index.ts';
import type { Json, Rendered, Result } from '../program.ts';
import { LiveRoot, type LiveRootProps } from '../react/live-root.tsx';
import { PartDenied, PartFrame, PartResync } from '../react/part-frame.tsx';
import {
  GENERATION_HEADER,
  NOT_A_SHELL,
  RESUME_TOKEN_HEADER,
  type ShellResumeAnswer,
  type ShellResumeRequest,
} from '../routing.ts';
import { authority, deploymentId, requestSession, type SessionSource } from './authority.ts';
import { invokedForCapture, invokedWith } from './invocation.ts';
import { sessionName } from './kept.ts';
import { ownPart } from './own-parts.ts';
import {
  deferredPartsOf,
  type Elements,
  renderPart,
  renderTree,
  type ShellOuterProps,
} from './render.ts';
import { eventsUrl, siteShape } from './site.ts';

/**
 * A shell route's root (`ShellRegistration`), as its page renders it for the platform's two requests
 * of a shell: the authority's capture of a generation, and a visitor's resume of it. Which one a
 * request is, the platform's own headers of the request the Function was invoked with say — read
 * from its request context, which no visitor's header reaches and which reading leaves the render
 * as static as it is — and nothing a visitor sends.
 *
 * A capture renders the generation the authority asked for inside the compile's cached component
 * of the shell (`ShellOuter`, `'use cache'`): its own render asks the authority for the root's tree,
 * every visitor's — a request a prerender waits for there, and nowhere else — and each part the tree
 * left to come is a hole (`ShellPart`), made outside it, that reads the session, which a prerender
 * never knows: the part is left to the resume. The prerender's state keeps the cached component's
 * rendering, to resume with. A resume renders the same cached component, of the same generation,
 * which the state answers as it was captured — nothing of the shell is rendered again, nor asked
 * for — and each hole renders the part the authority answers the visitor's resume with, inside the
 * frame of the visitor's session, or has the page render the root again where the shell is no more
 * current, or hides the root where the visitor may see it no more. The names of the holes are the
 * token's, as the authority signed them, either way: the cached component's key is the same for
 * the capture and every resume of it. Any other request renders the root as the fifth version did.
 */

/** What renders a shell's root inside its cached component: the root's own functions. */
export interface ShellOuterRendering {
  readonly elements: Elements;
  readonly update: LiveRootProps['update'];
  readonly view: LiveRootProps['view'];
}

export interface ShellRootOptions {
  readonly route: string;
  readonly props: Readonly<Record<string, Json>>;
  readonly elements: Elements;
}

/** What the host counts of shells, across the layers of one isolate. */
export interface ShellCounts {
  /** Captures rendered: the authority's requests for a generation's shell. */
  captures: number;
  /** Runs of the cached component's body: a shell's rendering made, not taken from the state. */
  outerRenders: number;
  /** Resumes asked of the authority, and of their answers: parts, moved, denied. */
  resumes: number;
  resumedParts: number;
  resumesMoved: number;
  resumesDenied: number;
}

const COUNTS: unique symbol = Symbol.for('arkorlab.reactive-state.shells.counts');

/** The counts, one object for every layer of the isolate, as `sharedChildCounts` keeps its own. */
export function shellCounts(): ShellCounts {
  const held = globalThis as typeof globalThis & { [COUNTS]?: ShellCounts };
  const counts = held[COUNTS] ?? {
    captures: 0,
    outerRenders: 0,
    resumedParts: 0,
    resumes: 0,
    resumesDenied: 0,
    resumesMoved: 0,
  };
  held[COUNTS] = counts;
  return counts;
}

/**
 * What the host reads of a shell's token — a capture's generation token, a resume's — never checked
 * here: the view, its access epoch, the capture, the generation and the parts the shell leaves to
 * come.
 */
interface ShellClaims {
  readonly view: string;
  readonly epoch: number;
  readonly capture: string;
  readonly generation: number;
  readonly parts: readonly string[];
}

const BASE64URL = /^[\w-]*$/u;

/**
 * What a shell's token says of the shell (`ShellClaims`), read as the platform handed it to the
 * Function — which no visitor's header reaches — to render the shell's cached component; the
 * authority checks the token before it renders the shell, or any part of it.
 */
function claimsOf(token: string): ShellClaims | undefined {
  const [encoded = ''] = token.split('.', 1);
  if (!BASE64URL.test(encoded)) {
    return undefined;
  }
  let claims: unknown;
  try {
    const binary = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
    claims = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0)),
    );
  } catch {
    return undefined;
  }
  const { capture, epoch, generation, parts, view } = (claims ?? {}) as Partial<
    Record<string, unknown>
  >;
  return typeof view === 'string' &&
    typeof epoch === 'number' &&
    typeof capture === 'string' &&
    typeof generation === 'number' &&
    Array.isArray(parts) &&
    parts.every((part: unknown) => typeof part === 'string')
    ? { capture, epoch, generation, parts, view }
    : undefined;
}

/** The holes of `names`, each made by `make`, in the order of their names: the cache's key's own. */
function holesOf(
  names: Iterable<string>,
  make: (name: string) => ReactNode,
): Readonly<Record<string, ReactNode>> {
  const holes: Record<string, ReactNode> = {};
  const sorted = [...names].toSorted((a, b) => (a < b ? -1 : Number(a > b)));
  for (const name of sorted) {
    Object.defineProperty(holes, name, { enumerable: true, value: make(name) });
  }
  return holes;
}

/**
 * The visitor's session, read once in a request however many holes it has: an application's own
 * source (`SessionSource`) answers a session object of its own each time it is read, which
 * `answered` would key a call of its own by.
 */
const visitorSession = cache(async (source?: SessionSource): Promise<SessionId> =>
  requestSession(source),
);

/**
 * The authority's answer to a visitor's resume, which each hole of the request is rendered of:
 * asked for once in a request, however many holes it has.
 */
const answered = cache(
  async (session: SessionId, request: ShellResumeRequest): Promise<Result<ShellResumeAnswer>> => {
    shellCounts().resumes += 1;
    return authority().shellResume(session, request);
  },
);

interface ShellPartProps {
  readonly name: string;
  readonly elements: Elements;
  /** The visitor's resume; none in a capture, which never gets past the session. */
  readonly resume?: ShellResumeRequest | undefined;
}

/**
 * The authority's answer to the visitor's resume, asked for in the visitor's own request alone
 * (`connection()`): not the runtime prerender Next.js renders beside a resumed page for its router
 * (Partial Prefetching), which knows the session, and which leaves the parts out. None where the
 * authority resumes nothing of the token — one that expired while a Function was slow to reach it,
 * say — which leaves the shell as the authority did not answer it: the root rendered again. Of any
 * other failure, the error a hole throws (`ShellPart`).
 */
async function resumedBy(
  session: SessionId,
  resume: ShellResumeRequest,
): Promise<ShellResumeAnswer | Error | undefined> {
  await connection();
  const result = await answered(session, resume);
  if (result.ok) {
    return result.value;
  }
  if (result.code === AUTHORITY_UNAVAILABLE || result.code === NOT_A_SHELL) {
    return undefined;
  }
  return new Error(
    `The authority did not resume the shell's parts (${String(result.status)} ${result.code}): ${result.message}`,
  );
}

/**
 * A part a shell left to come (see above): the session first, which a prerender never knows; then
 * the part the authority answers the visitor's resume with (`resumedBy`), inside the frame of the
 * visitor's session, which completes the shell's; the page's render of the root again, where the
 * shell is no more current or the authority did not answer (`PartResync`); the root hidden where the
 * visitor may see it no more (`PartDenied`).
 */
async function ShellPart({ elements, name, resume }: ShellPartProps): Promise<ReactNode> {
  const session = await visitorSession(elements.session);
  if (resume === undefined) {
    return null;
  }
  const value = await resumedBy(session, resume);
  if (value instanceof Error) {
    throw value;
  }
  const counts = shellCounts();
  if (value?.kind === 'denied') {
    counts.resumesDenied += 1;
    return createElement(PartDenied);
  }
  if (value?.kind !== 'parts' || !Object.hasOwn(value.parts, name)) {
    counts.resumesMoved += 1;
    return createElement(PartResync);
  }
  counts.resumedParts += 1;
  const rendered = value.parts[name] as Rendered;
  return createElement(
    PartFrame,
    { frame: value.frame, own: ownPart(rendered), session: await sessionName(session) },
    renderPart(rendered, elements),
  );
}

/**
 * What completes the shell's frame in the visitor's beside its tree (`LiveRootProps['completion']`),
 * whether or not the page shows a hole of it — one a tab not shown holds, say, whose part never
 * mounts — as the parts' answer of a root of a session's own does: of the same answer the holes are
 * rendered of, the frame of the visitor's session, rendering nothing; the page's render of the root
 * again, or the root hidden, as a hole would have it. Of a failure the holes throw for, the route's
 * render of the root again (`PartResync`) rather than the throw: a boundary of the page's or the
 * route's shows a hole's, and the shell, which shows none of it, is not left at its frame for good.
 */
async function ShellCompletion({
  elements,
  resume,
}: {
  /** What the root renders with: the application's session source among it (`Elements['session']`). */
  readonly elements: Elements;
  /** The visitor's resume; none in a capture, which never gets past the session. */
  readonly resume?: ShellResumeRequest | undefined;
}): Promise<ReactNode> {
  const session = await visitorSession(elements.session);
  if (resume === undefined) {
    return null;
  }
  const value = await resumedBy(session, resume);
  if (value instanceof Error) {
    // The route renders the root again for the visitor, by the router's payload, which no gate
    // decides and no shell answers: a fault that lasts meets the route's error boundary there.
    return createElement(PartResync);
  }
  if (value?.kind === 'parts') {
    return createElement(PartFrame, { frame: value.frame, session: await sessionName(session) });
  }
  return createElement(value?.kind === 'denied' ? PartDenied : PartResync);
}

/** Whether `a` and `b` name the same parts, in the order the holes are named in. */
function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, index) => name === b[index]);
}

/** The generation token of the capture the Function was invoked for; none for any other request. */
function capturing(): string | undefined {
  return invokedForCapture() ? invokedWith(GENERATION_HEADER) : undefined;
}

/**
 * The rendering of a shell inside its cached component (`ShellOuter`): the root's tree as the
 * authority renders the generation the capture's token names, inside a `LiveRoot` at the shell's
 * frame — every visitor's, of no session — each part it left to come in its hole (`holes`), and
 * beside the tree, inside a `<Suspense>` of its own, what completes the frame in the visitor's
 * (`completion`). It runs once for each shell's capture: a resume takes its rendering from the state
 * the capture kept. A run for any other request, which no state answered, is refused: only a capture
 * renders a shell.
 */
export async function renderShellOuter(
  {
    build,
    capture,
    epoch,
    generation,
    props,
    route,
    shell,
  }: Omit<ShellOuterProps, 'completion' | 'holes'>,
  { completion, holes }: Pick<ShellOuterProps, 'completion' | 'holes'>,
  { elements, update, view }: ShellOuterRendering,
): Promise<ReactNode> {
  shellCounts().outerRenders += 1;
  const token = capturing();
  if (token === undefined || build !== elements.build) {
    throw new Error(
      `The shell ${shell} (generation ${String(generation)} of epoch ${String(epoch)}, capture ${capture}) of ${route} was not kept to resume with: only a capture renders one.`,
    );
  }
  const answer = await authority().renderShared(null, {
    build,
    generation: token,
    props,
    route,
    site: siteShape(),
  });
  if (!answer.ok) {
    if (answer.code === 'NOT_A_GENERATION') {
      notFound();
    }
    throw new Error(
      `The authority did not render the shell of ${route} (${String(answer.status)} ${answer.code}): ${answer.message}`,
    );
  }
  const { kind, result } = answer.value;
  const named = [...deferredPartsOf(result.tree)].toSorted((a, b) => (a < b ? -1 : Number(a > b)));
  if (kind !== 'shared' || result.frame.shell !== shell || !sameNames(named, Object.keys(holes))) {
    throw new Error(`The authority answered the capture of ${route} with another shell.`);
  }
  shellCounts().captures += 1;
  return createElement(
    LiveRoot,
    {
      completion: createElement(Suspense, { fallback: null }, completion),
      events: eventsUrl(),
      frame: result.frame,
      session: '',
      status: 'rendered',
      update,
      view,
    },
    renderTree(result.tree, elements, undefined, holes),
  );
}

/**
 * The shell `token` names — a capture's generation token, or a resume's — rendered through its
 * cached component, a hole for each part it leaves to come, made by `holeOf`, and what completes its
 * frame (`completion`).
 */
function shellOf(
  options: ShellRootOptions,
  token: string,
  holeOf: (name: string) => ReactNode,
  completion: ReactNode,
): ReactNode {
  const { elements, props, route } = options;
  const Outer = elements.shellOuter;
  const claims = claimsOf(token);
  if (claims === undefined || Outer === undefined) {
    throw new Error(`The platform asked for ${route}'s shell with no shell's token.`);
  }
  return createElement(Outer, {
    build: elements.build,
    capture: claims.capture,
    completion,
    epoch: claims.epoch,
    generation: claims.generation,
    holes: holesOf(claims.parts, holeOf),
    props,
    route,
    shell: claims.view,
  });
}

/**
 * A shell route's root, as the platform's request for its shell renders it (see above); nothing for
 * any other request, which renders the root as the fifth version did.
 */
export function renderShellRoot(options: ShellRootOptions): ReactNode | undefined {
  const { elements, props, route } = options;
  const capture = capturing();
  if (capture !== undefined) {
    const hole = (name: string): ReactNode => createElement(ShellPart, { elements, name });
    return shellOf(options, capture, hole, createElement(ShellCompletion, { elements }));
  }
  const resumed = invokedWith(RESUME_TOKEN_HEADER);
  if (resumed === undefined) {
    return undefined;
  }
  const deployment = deploymentId();
  const resume: ShellResumeRequest = {
    build: elements.build,
    props,
    route,
    token: resumed,
    ...(deployment !== undefined && { deployment }),
  };
  const hole = (name: string): ReactNode => createElement(ShellPart, { elements, name, resume });
  return shellOf(options, resumed, hole, createElement(ShellCompletion, { elements, resume }));
}
