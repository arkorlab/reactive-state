import { type ReactNode, type RefObject, useEffect, useRef } from 'react';

import type { RenderStatus } from '../program.ts';
import type { KeptRoot } from '../runtime/kept-roots.ts';
import type { Page } from '../runtime/page.ts';
import type { ViewController } from '../runtime/view.ts';
import type { Shown } from './root-state.ts';

/** What decides whether the page keeps a root's render as the root is let go of. */
interface Keeping {
  readonly prefetchable: boolean | undefined;
  readonly session: string | undefined;
  readonly status: RenderStatus;
}

/**
 * What the root shows as each render commits — its tree may change without its frame (`adopt`)
 * — for the page to keep as the root is let go of: where a link's prefetch may carry the root,
 * and the route rendered it for the session (its `status` is `rendered`). Another root key
 * shown in its place — a search parameter's navigation, which keeps the segment — lets the one
 * before go as an unmount would: what it showed is kept, as this commit shows the other.
 *
 * @returns What the root showed last, which it hands the page as it is let go of (`Page.detach`).
 */
export function useShowing(
  runtime: Page | null,
  root: string,
  current: Shown,
  keeping: Keeping,
): RefObject<KeptRoot<ReactNode> | undefined> {
  const { prefetchable, session, status } = keeping;
  const showing = useRef<KeptRoot<ReactNode> | undefined>(undefined);
  useEffect(() => {
    const before = showing.current;
    if (before !== undefined && before.frame.rootKey !== current.frame.rootKey) {
      runtime?.keep(root, before);
    }
    showing.current =
      prefetchable === true && status === 'rendered'
        ? { children: current.children, frame: current.frame, session }
        : undefined;
  }, [current, prefetchable, root, runtime, session, status]);
  return showing;
}

/**
 * What the page kept, shown at once, is asked for again as soon as the controller shows it: the
 * authority's answer as it is now — newer, or the root forbidden a reader whose access was taken
 * away, with no tree — takes its place a round trip later, as a catch-up's would have. Asked for
 * after it shows, not before: asked before, the page would wait for that answer as a catch-up
 * does, which what the page kept is there to spare it. Once for each render shown so.
 */
export function useAskedAgain(controller: ViewController<ReactNode> | null, current: Shown): void {
  const reasked = useRef<Shown | undefined>(undefined);
  useEffect(() => {
    if (controller !== null && current.kept === true && reasked.current !== current) {
      reasked.current = current;
      controller.force();
    }
  }, [controller, current]);
}
