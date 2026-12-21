'use client';

import {
  createContext,
  Fragment,
  type ReactNode,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
} from 'react';

import type { Frame } from '../program.ts';
import { type Live, LiveContext } from './state.ts';

/**
 * The turn of the root's owner (`RootState['owner']`) a part of a session's own stands at: the
 * owner's, of a part rendered with the root or for the owner's session — the first, while the
 * root is nobody's yet, as a shell is before its first part — and of a part rendered for another
 * session (`session`), the next, which it is to take.
 */
function turnOf(owner: Live['owner'], session: string | undefined): number {
  if (owner === undefined) {
    return 0;
  }
  return session === undefined || session === owner.session ? owner.turn : owner.turn + 1;
}

/**
 * A part of a root (`renderTree`): what a `<Suspense>` holds, where the authority may defer a
 * component — framed alike whether it did or not, so that React keeps what the part holds of its
 * own as the root is rendered again. One that came after the rest (`RenderedDeferred`) is shown
 * inside the frame it came with (`frame`) — the whole render's, at the revision the rest was
 * rendered at — which its states read their fields from, and which completes the frame its root was
 * shown at: the root follows it from then on. Told the root before the part's sites tell it what
 * they show, so that they are found shown. One rendered with the rest is shown as it is.
 */
export function PartFrame({
  children,
  frame,
  own,
  session,
}: {
  readonly children?: ReactNode;
  readonly frame?: Frame;
  /**
   * Whether the part is the session's own, not a shared child, every visitor's (`ownPart`): none
   * says it is.
   */
  readonly own?: boolean | undefined;
  /**
   * The session a shell's part was rendered for (`Frame['shell']`), as `renderRoot` names one: the
   * shell is every visitor's, and names none.
   */
  readonly session?: string | undefined;
}): ReactNode {
  const live = use(LiveContext);
  useLayoutEffect(() => {
    if (frame !== undefined) {
      live?.complete?.(frame, session);
    }
  }, [frame, live, session]);
  // The root's own frame, once it is complete: the part's, or one newer than it.
  const value = useMemo(() => {
    if (frame === undefined || live?.frame.deferred !== true) {
      return live;
    }
    return session === undefined ? { ...live, frame } : { ...live, frame, session };
  }, [frame, live, session]);
  // A part of a session's own under the turn of the root's owner it stands at (`turnOf`), the key
  // the root's tree is rendered under for the owner: what one visitor's part held of its own is
  // never the next one's, not for a render, while the same visitor's renders of the root — the
  // shell's, its first part's, the route's — keep it. A shared child, every visitor's, under none,
  // whichever way it comes — but rendered for another session than the owner's, under the turn it
  // is to take, as that session's own parts are: what it holds in the page is the visitor's.
  const owner = live?.owner;
  const another = owner !== undefined && session !== undefined && session !== owner.session;
  return (
    <LiveContext value={value}>
      {own === false && !another ? (
        children
      ) : (
        <Fragment key={String(turnOf(owner, session))}>{children}</Fragment>
      )}
    </LiveContext>
  );
}

/** The fallback of the `<Suspense>` a shell's hole stands in (`ShellHole`). */
const HoleFallback = createContext<ReactNode>(null);

/**
 * A shell's hole, its part to come (`children`), and the fallback of the `<Suspense>` it stands in
 * where it is its boundary's first hole: what its part shows where it does not come (`PartResync`),
 * once however many of the boundary's do not. Every part a root renders inside a `<Suspense>` stands
 * in one (`render.ts`), of no fallback but a shell's: React finds the same element where a shell's
 * part was as the root is rendered again.
 */
export function ShellHole({
  children,
  fallback,
}: {
  readonly children?: ReactNode;
  readonly fallback?: ReactNode;
}): ReactNode {
  return <HoleFallback value={fallback}>{children}</HoleFallback>;
}

/**
 * A part its answer did not hold — the authority did not answer, or not in time — as the page shows
 * it: the boundary's fallback (`children`; a shell's hole's, where it is handed none), while the
 * root is rendered again, as it is now.
 */
export function PartResync({ children }: { readonly children?: ReactNode }): ReactNode {
  const live = use(LiveContext);
  const fallback = use(HoleFallback);
  useEffect(() => {
    live?.resync?.();
  }, [live]);
  return children === undefined ? fallback : children;
}

/**
 * A shell's part the visitor may see no more, as the authority answered its resume: nothing of it,
 * and the root hidden at once — in the commit that shows the part, before the browser paints it, as
 * a part's frame is completed (`PartFrame`): no part of another visitor's stands beside it — while
 * the route renders again for whoever the browser is now.
 */
export function PartDenied(): ReactNode {
  const live = use(LiveContext);
  useLayoutEffect(() => {
    live?.deny?.();
  }, [live]);
  return null;
}
