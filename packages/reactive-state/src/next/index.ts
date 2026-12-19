import { createElement, type ReactNode, type ReactPortal } from 'react';

import { AUTHORITY_UNAVAILABLE, type SessionId } from '../client/index.ts';
import {
  type FieldOperation,
  type FieldReceipt,
  type Frame,
  type Json,
  type RenderResult,
  REQUEST_LIMITS,
  type Result,
  type Value,
  type View,
  VIEW_LIMITS,
  type ViewRequest,
} from '../program.ts';
import { LiveRoot } from '../react/live-root.tsx';
import { toJsonRecord } from '../runtime/json.ts';
import type { ViewAnswer as RootAnswer } from '../runtime/view.ts';
import { HTTP_BAD_REQUEST } from '../status.ts';
import { authority, refused, requestSession, type SessionSource } from './authority.ts';
import { completedBy } from './deferred-part.ts';
import { projectionOf } from './generated-elements.ts';
import { isAsserted, sessionName } from './kept.ts';
import { refusedRender } from './refusals.ts';
import { type DeferredParts, type Elements, renderTree } from './render.ts';
import { renderRouteRoot } from './shared-root.ts';
import { renderShellRoot } from './shell-root.ts';
import { eventsUrl } from './site.ts';

/**
 * Reactive state in a Next.js application's server: what the files a compile writes call. A page
 * renders a root (`<Project projectId=… />`) as it renders any component; the root's entry asks the
 * authority to render it — the root and every reactive component it renders, at one revision — and
 * renders the tree it answers inside a `LiveRoot`, which keeps it current in the browser. The page
 * comes back through the compile's Server Functions: `viewRoot` renders the root again for the
 * sites the page shows; `updateField` writes a persistent state's setter's value; and `operate`
 * runs the application's own `'use server'` functions in the authority.
 */

export { authority, requestSession, routeSession, type SessionSource } from './authority.ts';
export {
  expireKeptRoots,
  expireKeptRootsOfUser,
  keptRootTag,
  keptSessionOf,
  keptUserTag,
} from './kept.ts';
export { endSession, sessionKey } from './server-calls.ts';
export { type AuthorityRefusal, authorityRefusal } from './refusals.ts';
export {
  operate,
  OperationError,
  type OperationPreparation,
  type OperationToPrepare,
  type SessionChange,
} from './operate.ts';
export { type OperationRefusal, operationRefusal } from '../runtime/outcome.ts';
export type { Elements } from './render.ts';
export { renderSharedChild } from './render.ts';

export { EVENTS_PATH } from './site.ts';
export {
  renderShellOuter,
  type ShellCounts,
  shellCounts,
  type ShellOuterRendering,
} from './shell-root.ts';
export type { ShellOuterProps } from './render.ts';

export interface RenderRootOptions {
  /** The root's component id: its path in the application, without `.reactive.tsx`. */
  readonly component: string;
  /**
   * The props the page renders it with: JSON, an `undefined` prop left out. Typed as the component
   * declares them — an interface as well as a type literal, which no index signature takes — and
   * checked as JSON here.
   */
  // eslint-disable-next-line @typescript-eslint/no-restricted-types -- see above
  readonly props: Readonly<Record<string, Json>> | object;
  readonly elements: Elements;
  /** The compile's `update` Server Function, which the root's setters write through. */
  readonly update: (input: unknown) => Promise<Result<FieldReceipt>>;
  /** The compile's `view` Server Function, which renders the root again for what the page shows. */
  readonly view: (input: unknown) => Promise<Result<ViewAnswer>>;
  /**
   * The route whose page renders the root of its params, as the compile registered it: the root is
   * rendered as the route's shared view where the authority finds it one.
   */
  readonly route?: string | undefined;
  /** The generated entry's proof that its registered route is unshared. */
  readonly sharedRoute?: boolean | undefined;
  /**
   * Whether the entry renders the root inside a private cache (`'use cache: private'`), for a link's
   * prefetch to carry it, or the deployment's (`'use cache: remote'`): its page shows the frame it
   * holds at once, and follows it from there (`LiveRoot`). Its render defers nothing, so that the
   * cached answer is whole.
   */
  readonly prefetchable?: boolean | undefined;
  /**
   * The session the root is rendered for, where its entry read it (`requestSession`) — `null` for a
   * request of none: the root then reads no cookie, as nothing inside `'use cache: remote'` may,
   * and no session source again — a kept root's entry, which read it inside its private cache,
   * hands it whether it keeps the root or not. Left out, the root reads the request's own.
   */
  readonly session?: SessionId | undefined;
  /**
   * The compile's `expire` Server Function, of a build whose roots the deployment's cache keeps
   * (`prefetchCache: 'remote'`): the root's `LiveRoot` calls it in place of the router's refresh,
   * the session's kept roots expired and the route rendered again in its answer.
   */
  readonly expire?: (() => Promise<unknown>) | undefined;
  /**
   * The compile's `forget` Server Function, of a build of `prefetchCache: 'remote'`, whatever roots
   * it keeps, as `expire` is: the root's `LiveRoot` hands it to the page, which calls it once a
   * notice of a view of the user's that changed tells of a root the page does not show — the
   * session's kept roots expired, and what the browser prefetched let go of.
   */
  readonly forget?: (() => Promise<unknown>) | undefined;
  /**
   * The fence of the user's kept views, of a root the deployment's cache keeps: what the entry read
   * of that cache (`keptFence`), by the session's user alone and tagged by the user's bucket
   * (`keptUserTag`), the same for every session of the user, made anew where that tag was expired.
   * Sent with the ask (`KeptFence`): the authority answers a view it keeps to the same fence alone. Left out — a root kept private, whose entry reads no fence — the ask is
   * `kept: true`, answered of a view thirty seconds old at most.
   */
  readonly fence?: string | undefined;
}

/**
 * A root rendered again for the view a page shows (`viewRoot`): the tree as React elements, rendered
 * here as `renderRoot` renders them, and the frame it was rendered at.
 */
export type ViewAnswer = RootAnswer<ReactNode>;

/** A JSON object: what a prop of data holds where it holds an object. */
type JsonObject = Readonly<Record<string, Json>>;

/**
 * Whether a prop typed `T` holds React's nodes: an element is assignable to it, alone or in a list,
 * where a JSON object — which a prop of data takes, typed `unknown` or `object` as well — is not.
 */
type HoldsNodes<T> = [ReactPortal] extends [T]
  ? [JsonObject] extends [T]
    ? false
    : true
  : [ReactPortal[]] extends [T]
    ? [JsonObject[]] extends [T]
      ? false
      : true
    : false;

/** The props of `P` TypeScript types as React's nodes. */
type NodePropsOf<P> = {
  [K in keyof P]-?: HoldsNodes<NonNullable<P[K]>> extends true ? K : never;
}[keyof P];

/**
 * What a page renders a root with, of a component whose parameter names the type of its props —
 * `Card({ header }: CardProps)` — rather than writing it, a type literal, which the compile reads:
 * `P` without the props TypeScript types as React's nodes, nor those the compile read (`Read`), each
 * member of a union apart. A page hands a root JSON alone, the props that hold nodes none of its own.
 */
export type RootProps<P, Read extends PropertyKey = never> = P extends unknown
  ? Omit<P, NodePropsOf<P> | Read>
  : never;

/** Why a write's outcome is unknown, as the page shows it while it sends the write again. */
const UNCONFIRMED = 'Whether the change was saved cannot be confirmed yet.';
/** Why a page is not brought up to date yet, as it asks again. */
const UNREFRESHED = 'The page could not be brought up to date yet.';

/** The parts a render deferred, which come after it on the same call, and the frame they complete. */
function deferredOf(result: RenderResult): {
  readonly completed: Promise<Frame | null> | undefined;
  readonly parts: DeferredParts | undefined;
} {
  const { parts } = result;
  return parts === undefined
    ? { completed: undefined, parts: undefined }
    : { completed: completedBy(parts), parts: { answer: parts } };
}

/**
 * A root, as the session the request names sees it — or the session its entry read and hands it:
 * the authority renders it — and each reactive component it renders — at one revision, and the tree
 * is rendered inside a `LiveRoot` with the frame it was rendered at. A root the session may not see
 * renders nothing inside its `LiveRoot`, which keeps following it, to render it once the session
 * may. A registered root proved unshared stays empty when its client answers `503
 * AUTHORITY_UNAVAILABLE`. Other failures are thrown for, as is a refusal to render the root at all,
 * for the route's error boundary to show. A session's render may defer the parts inside a
 * `<Suspense>` it is not ready with: the rest is rendered at once, and the parts — asked for as soon
 * as it answers — stream in after it.
 */
export async function renderRoot(options: RenderRootOptions): Promise<ReactNode> {
  const { component, elements, expire, forget, route, update, view } = options;
  const prefetchable = options.prefetchable === true;
  const props = toJsonRecord(options.props, `The props ${component} is rendered with`);
  const live = async (result: RenderResult, session: SessionId): Promise<ReactNode> => {
    const { frame, status, tree } = result;
    const { completed, parts } = deferredOf(result);
    return createElement(
      LiveRoot,
      {
        completed,
        events: eventsUrl(),
        ...(expire !== undefined && { expire }),
        ...(forget !== undefined && { forget }),
        frame,
        ...(prefetchable && { prefetchable }),
        session: await sessionName(session),
        status,
        update,
        view,
      },
      status === 'rendered' ? renderTree(tree, elements, parts) : null,
    );
  };
  if (route !== undefined && elements.shellOuter !== undefined) {
    // A shell route's root, as the platform's capture of its shell or a visitor's resume of it
    // renders it; any other request of it renders it as any route's root.
    const shelled = renderShellRoot({ elements, props, route });
    if (shelled !== undefined) {
      return shelled;
    }
  }
  if (route !== undefined) {
    const routed = await renderRouteRoot({
      component,
      elements,
      events: eventsUrl(),
      live,
      props,
      route,
      session: options.session,
      ...(options.sharedRoute !== undefined && { sharedRoute: options.sharedRoute }),
      prefetchable,
    });
    if (routed !== undefined) {
      return routed;
    }
  }
  // The session first: while the page's shell is prerendered it never resolves, which leaves the
  // root to the request — where the entry read it already, it reads nothing of the request.
  const session =
    options.session === undefined ? await requestSession(elements.session) : options.session;
  // What the authority keeps of the user's view may answer a root the deployment's cache keeps, of
  // the application's own session, whose page can call for the expiry.
  const kept = prefetchable && expire !== undefined && isAsserted(session);
  const result = await authority().render(session, {
    build: elements.build,
    component,
    props,
    // A direct anonymous render returns an empty, unauthenticated tree.
    ...(session !== null && projectionOf(elements)),
    // A session's render may defer what it is not ready with; one of no session defers nothing,
    // nor one a private cache keeps, which keeps its answer whole.
    ...(session !== null && !prefetchable && { defer: true }),
    ...(kept && { kept: options.fence === undefined ? true : { fence: options.fence } }),
  });
  if (!result.ok) {
    throw refusedRender(
      `The authority did not render ${component} (${String(result.status)} ${result.code}): ${result.message}`,
      result,
    );
  }
  return live(result.value, session);
}

function isRecord(value: Json): value is Readonly<Record<string, Json>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * What a view request holds, and nothing else a caller sent beside it: the frame's subscription,
 * and the inputs of each site the page shows — JSON, within the limits the authority reads a view
 * by (`VIEW_LIMITS`). Anyone can post to a Server Function, so what it is sent is checked, not
 * trusted.
 */
function viewRequestOf(input: unknown, elements: Elements): ViewRequest | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const { subscription, view } = input as Partial<Record<string, unknown>>;
  if (
    typeof subscription !== 'string' ||
    subscription === '' ||
    subscription.length > VIEW_LIMITS.subscription
  ) {
    return undefined;
  }
  let copied: Readonly<Record<string, Json>>;
  try {
    copied = toJsonRecord(view, 'The view', VIEW_LIMITS.bytes);
  } catch {
    return undefined;
  }
  const parts = Object.values(copied);
  if (
    parts.length > VIEW_LIMITS.parts ||
    new TextEncoder().encode(JSON.stringify(copied)).byteLength > VIEW_LIMITS.bytes
  ) {
    return undefined;
  }
  for (const sites of parts) {
    if (
      !isRecord(sites) ||
      Object.keys(sites).length > VIEW_LIMITS.sites ||
      Object.values(sites).some((inputs) => !isRecord(inputs))
    ) {
      return undefined;
    }
  }
  return { subscription, view: copied as View, ...projectionOf(elements) };
}

/**
 * The root a frame's subscription names, rendered again for the view a page shows, as its
 * `LiveRoot` asks for it (the compile's `view` Server Function): the tree, rendered as `renderRoot`
 * renders it, and its frame. Answered as a `Result`, a refusal too, since an error thrown across
 * the RSC boundary loses its status, which the page reads to tell a session that changed from a
 * view refused, and either from an authority that did not answer. The route is not rendered again:
 * the answer is the root's, and the page shows it in its place.
 */
export async function viewRoot(input: unknown, elements: Elements): Promise<Result<ViewAnswer>> {
  const request = viewRequestOf(input, elements);
  if (request === undefined) {
    return refused(HTTP_BAD_REQUEST, 'INVALID_VIEW', 'The view is not valid.');
  }
  const result = await authority().view(await requestSession(elements.session), request);
  if (!result.ok) {
    return result.code === AUTHORITY_UNAVAILABLE ? { ...result, message: UNREFRESHED } : result;
  }
  const { frame, status, tree } = result.value;
  return {
    ok: true,
    value: { children: status === 'rendered' ? renderTree(tree, elements) : null, frame, status },
  };
}

function isValue(value: unknown): value is Value {
  return (
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

/**
 * The fields of a field operation the authority reads, and nothing else a caller sent beside them:
 * a `set` carries a value — `false`, `0` and `''` too — and an `apply` may carry what it captured,
 * never both. Anyone can post to a Server Function, so what it is sent is checked, not trusted.
 */
function fieldOperationOf(input: unknown): FieldOperation | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const { binding, captures, operationId, updaterId, value } = input as Partial<
    Record<string, unknown>
  >;
  if (
    typeof binding !== 'string' ||
    typeof operationId !== 'string' ||
    typeof updaterId !== 'string'
  ) {
    return undefined;
  }
  if (value !== undefined) {
    return captures === undefined && isValue(value)
      ? { binding, operationId, updaterId, value }
      : undefined;
  }
  if (captures === undefined) {
    return { binding, operationId, updaterId };
  }
  try {
    return {
      binding,
      captures: toJsonRecord(captures, 'The captured values', REQUEST_LIMITS.captures),
      operationId,
      updaterId,
    };
  } catch {
    return undefined;
  }
}

/**
 * One write to a field, as a persistent state's setter sends it (the compile's `update` Server
 * Function): answered as a `Result`, since an error thrown across the RSC boundary loses its status,
 * which the page's store reads to tell a refused write from one whose outcome is unknown.
 */
export async function updateField(
  input: unknown,
  session?: SessionSource,
): Promise<Result<FieldReceipt>> {
  const operation = fieldOperationOf(input);
  if (operation === undefined) {
    return refused(HTTP_BAD_REQUEST, 'INVALID_OPERATION', 'The operation is not valid.');
  }
  const result = await authority().update(await requestSession(session), operation);
  return result.ok || result.code !== AUTHORITY_UNAVAILABLE
    ? result
    : { ...result, message: UNCONFIRMED };
}
