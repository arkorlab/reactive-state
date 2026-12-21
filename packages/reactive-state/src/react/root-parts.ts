import {
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';

import type { Frame } from '../program.ts';
import { showsOtherwise } from '../runtime/follow.ts';
import type { ViewController } from '../runtime/view.ts';
import { type Ending, endingKey, endsStill } from './root-endings.ts';
import type { RootState, Shown } from './root-state.ts';

/**
 * How the parts a render deferred complete what a root shows (`LiveRoot`): the frame a part came
 * with — of the same root, or, of a shell's, every visitor's, the frame of the visitor's session of
 * the same shell — and a part that did not come, which has the root rendered again; and what takes
 * a newer revision a root's stream tells of meanwhile.
 */

/**
 * Whether `frame`, the one a deferred part came with, completes `shown`: a frame parts were still to
 * come of, of the same root — or, of a shell's (`Frame['shell']`), every visitor's, the frame of the
 * visitor's session of the same shell — at a revision no older.
 */
function completes(shown: Frame, frame: Frame): boolean {
  const same =
    frame.rootKey === shown.rootKey || (shown.shell !== undefined && frame.shell === shown.shell);
  return (
    shown.deferred === true && frame.deferred !== true && same && frame.revision >= shown.revision
  );
}

/**
 * The ending `endings` holds of `frame`, the frame a part of `session` came with, where it hides it
 * still (`endsStill`): a shell's part of a session whose stream said it ended, which the browser kept
 * and went back to.
 */
function endedBy(
  endings: ReadonlyMap<string, Ending>,
  frame: Frame,
  session: string | undefined,
): Ending | undefined {
  const ending = endings.get(endingKey(frame.rootKey, session));
  return ending !== undefined && endsStill(ending, frame, { session, status: 'rendered' })
    ? ending
    : undefined;
}

/**
 * The owner of a root's tree once it is `session`'s (`RootState['owner']`): the same, where it was
 * the session's; the session, where it was nobody's yet; and another turn, where it was another's.
 */
function ownedBy(state: Pick<RootState, 'owner'>, session: string): Pick<RootState, 'owner'> {
  const { owner } = state;
  if (owner === undefined) {
    return { owner: { session, turn: 0 } };
  }
  return { owner: owner.session === session ? owner : { session, turn: owner.turn + 1 } };
}

/**
 * The owner of a root's tree as the route renders it at `frame` (`RootState['owner']`): of a root
 * rendered for `session` itself, the session's; of a shell, every visitor's, the owner it had, whose
 * the shell's part tells it is (`complete`).
 */
export function routedOwner(
  state: Pick<RootState, 'owner'>,
  frame: Frame,
  session = '',
): Pick<RootState, 'owner'> {
  if (frame.shell === undefined) {
    return ownedBy(state, session);
  }
  return state.owner === undefined ? {} : { owner: state.owner };
}

/**
 * What a root's deferred parts tell it: the frame that completes the one it shows — of a shell, with
 * the session the part was rendered for — and that a part did not come. Of the frame `outer` alone,
 * where the caller names the frame it completes (`useCompleted`): the one shown when the call is
 * made, otherwise.
 */
export interface Parts {
  readonly complete: (frame: Frame, session?: string, outer?: Frame) => void;
  readonly resync: () => void;
}

/**
 * What a root's deferred parts tell it (`Live['complete']`, `Live['resync']`): the frame that
 * completes the one it shows (`latest`) — shown in its place, the tree the same, and told the
 * controller before the part's sites tell it what they show, so that they are found shown — and that
 * a part did not come: the root is rendered again, once for the frame it is shown at, whose render
 * answers for the frame that completes it as well. A frame after them asks again, as the root shown
 * anew does: what the controller had asked for was let go of with it.
 */
export function useParts(
  controller: ViewController<ReactNode> | null,
  {
    endings,
    latest,
  }: {
    /** The frame the root is shown at. */
    readonly latest: RefObject<Frame>;
    /** What the root's streams said ended (`RootState.endings`). */
    readonly endings: RefObject<ReadonlyMap<string, Ending>>;
  },
  setState: Dispatch<SetStateAction<RootState>>,
  refresh: () => void,
): Parts {
  // The frame the root was shown at when a part that did not come had it rendered again.
  const resynced = useRef<Frame | undefined>(undefined);
  // The frame the root was shown at when a part of a session that ended had it hidden.
  const hidden = useRef<Frame | undefined>(undefined);
  useEffect(() => {
    return () => {
      resynced.current = undefined;
      hidden.current = undefined;
    };
  }, [controller]);
  return useMemo(() => {
    return {
      complete: (frame: Frame, session?: string, outer = latest.current) => {
        if (latest.current !== outer || !completes(outer, frame)) {
          return;
        }
        // A frame of a session whose stream said it ended completes nothing: the root is hidden, as
        // one the route renders as it ended is (`routed`).
        const ending = endedBy(endings.current, frame, session);
        if (ending !== undefined) {
          setState((state) => (state.shown.frame === outer ? { ...state, ended: ending } : state));
          // And the route rendered again, once for the frame, for whoever the browser is now.
          if (hidden.current !== outer) {
            hidden.current = outer;
            refresh();
          }
          return;
        }
        controller?.show(frame);
        setState((state) => {
          if (state.shown.frame !== outer || !completes(outer, frame)) {
            return state;
          }
          const shown = { children: state.shown.children, frame };
          return session === undefined
            ? { ...state, shown }
            : { ...state, ...ownedBy(state, session), shown, viewer: session };
        });
      },
      // A part that did not come renders the root again, whenever the frame was completed: once,
      // however many parts say so, and whichever of them completed it.
      resync: () => {
        const shown = latest.current;
        const asked = resynced.current;
        if (asked !== undefined && (shown === asked || completes(asked, shown))) {
          return;
        }
        resynced.current = shown;
        // A shell's frame, every visitor's, names no subscription to render the root again by:
        // the route renders it again, for whoever the browser is.
        if (shown.subscription === '') {
          refresh();
        } else {
          controller?.force();
        }
      },
    };
  }, [controller, endings, latest, refresh, setState]);
}

/**
 * The parts' answer of the render the root shows (`shown.completed`), as it comes: it completes that
 * render's frame, or has the root rendered again, whether or not the page shows a part — one a tab
 * not shown holds, say, whose own frame never mounts. An answer of a render the root does not show
 * (`supplied`, another than the shown one's) completes nothing.
 */
export function useCompleted(
  shown: Shown,
  supplied: Promise<Frame | null> | undefined,
  parts: Parts,
  latest: RefObject<Frame>,
): void {
  const { completed, frame: outer } = shown;
  useEffect(() => {
    // A rejected route payload owns no displayed frame, including where its promise rejects.
    if (supplied !== undefined && supplied !== completed) {
      void supplied.catch(() => {
        // Its failure says nothing of the render the page kept.
      });
    }
    if (completed === undefined || outer.deferred !== true) {
      return;
    }
    let current = true;
    const take = async (): Promise<void> => {
      let frame: Frame | null = null;
      try {
        frame = await completed;
      } catch {
        // Nothing came: the root is rendered again.
      }
      if (!current || latest.current !== outer) {
        return;
      }
      if (frame !== null) {
        parts.complete(frame, undefined, outer);
      } else if (latest.current.deferred === true) {
        // Nothing came: the root is rendered again, where nothing completed its frame since.
        parts.resync();
      }
    };
    void take().catch(() => {
      // What the parts' answer tells the root throws nothing it could do anything about.
    });
    return () => {
      current = false;
    };
  }, [completed, latest, outer, parts, supplied]);
}

/**
 * What takes a newer revision a root's stream tells of, and the digest it names: told the
 * controller at once — the root asked for again where it names another digest at the revision the
 * frame shown is of (`showsOtherwise`) — but while parts are still to come of the frame shown
 * (`latest`) — whose render, asked for now, would come in their place, and whose digest is the
 * rest's alone — held until the frame they come with completes it, or a render of the root shows
 * in its place, and the digest held to that frame. One held for a root shown anew is let go of with
 * its controller.
 */
export function useNews(
  controller: ViewController<ReactNode> | null,
  frame: Frame,
  latest: RefObject<Frame>,
): (revision: number, forced?: boolean, digest?: string) => void {
  const held = useRef<
    | { readonly revision: number; readonly forced: boolean; readonly digest: string | undefined }
    | undefined
  >(undefined);
  useEffect(() => {
    return () => {
      held.current = undefined;
    };
  }, [controller]);
  useEffect(() => {
    const pending = held.current;
    if (pending !== undefined && frame.deferred !== true) {
      held.current = undefined;
      controller?.want(pending.revision);
      if (pending.forced || showsOtherwise(frame, pending.revision, pending.digest)) {
        controller?.force();
      }
    }
  }, [controller, frame]);
  return useCallback(
    (revision: number, forced = false, digest?: string) => {
      if (latest.current.deferred === true) {
        const prior = held.current;
        // The digest of the newest render told of: of that revision alone it says anything.
        const newest = prior === undefined || revision >= prior.revision;
        held.current = {
          digest: newest ? digest : prior.digest,
          forced: forced || prior?.forced === true,
          revision: Math.max(prior?.revision ?? revision, revision),
        };
      } else {
        controller?.want(revision);
        if (forced || showsOtherwise(latest.current, revision, digest)) controller?.force();
      }
    },
    [controller, latest],
  );
}
