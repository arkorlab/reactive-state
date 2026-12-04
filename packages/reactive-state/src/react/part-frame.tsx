'use client';

import { type ReactNode, use, useEffect, useLayoutEffect, useMemo } from 'react';

import type { Frame } from '../program.ts';
import { LiveContext } from './state.ts';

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
}: {
  readonly children?: ReactNode;
  readonly frame?: Frame;
}): ReactNode {
  const live = use(LiveContext);
  useLayoutEffect(() => {
    if (frame !== undefined) {
      live?.complete?.(frame);
    }
  }, [frame, live]);
  // The root's own frame, once it is complete: the part's, or one newer than it.
  const value = useMemo(
    () => (frame !== undefined && live?.frame.deferred === true ? { ...live, frame } : live),
    [frame, live],
  );
  return <LiveContext value={value}>{children}</LiveContext>;
}

/**
 * A part its answer did not hold — the authority did not answer, or not in time — as the page shows
 * it: the boundary's fallback (`children`), while the root is rendered again, as it is now.
 */
export function PartResync({ children }: { readonly children?: ReactNode }): ReactNode {
  const live = use(LiveContext);
  useEffect(() => {
    live?.resync?.();
  }, [live]);
  return children;
}
