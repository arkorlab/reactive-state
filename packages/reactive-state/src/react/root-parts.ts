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
import type { ViewController } from '../runtime/view.ts';
import type { RootState, Shown } from './root-state.ts';

/**
 * Whether `frame`, the one a deferred part came with, completes `shown`: a frame parts were still to
 * come of, of the same root, at a revision no older.
 */
function completes(shown: Frame, frame: Frame): boolean {
  return (
    shown.deferred === true &&
    frame.deferred !== true &&
    frame.rootKey === shown.rootKey &&
    frame.revision >= shown.revision
  );
}

interface Parts {
  readonly complete: (frame: Frame, outer?: Frame) => void;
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
  latest: RefObject<Frame>,
  setState: Dispatch<SetStateAction<RootState>>,
): Parts {
  // The frame the root was shown at when a part that did not come had it rendered again.
  const resynced = useRef<Frame | undefined>(undefined);
  useEffect(() => {
    return () => {
      resynced.current = undefined;
    };
  }, [controller]);
  return useMemo(() => {
    return {
      complete: (frame: Frame, outer = latest.current) => {
        if (latest.current !== outer || !completes(outer, frame)) {
          return;
        }
        controller?.show(frame);
        setState((state) => {
          return state.shown.frame === outer && completes(outer, frame)
            ? { ...state, shown: { children: state.shown.children, frame } }
            : state;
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
        controller?.force();
      },
    };
  }, [controller, latest, setState]);
}

/**
 * The parts' answer, as it comes (`completed`): it completes the frame the root is shown at, or has
 * the root rendered again, whether or not the page shows a part — one a tab not shown holds, say,
 * whose own frame never mounts.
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
        parts.complete(frame, outer);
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
 * What takes a newer revision a root's stream tells of: told the controller at once, but while
 * parts are still to come of the frame shown (`latest`) — whose render, asked for now, would come in
 * their place — held until the frame they come with completes it, or a render of the root shows in
 * its place. One held for a root shown anew is let go of with its controller.
 */
export function useNews(
  controller: ViewController<ReactNode> | null,
  frame: Frame,
  latest: RefObject<Frame>,
): (revision: number, forced?: boolean) => void {
  const held = useRef<{ readonly revision: number; readonly forced: boolean } | undefined>(
    undefined,
  );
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
      if (pending.forced) controller?.force();
    }
  }, [controller, frame]);
  return useCallback(
    (revision: number, forced = false) => {
      if (latest.current.deferred === true) {
        held.current = {
          forced: forced || held.current?.forced === true,
          revision: Math.max(held.current?.revision ?? revision, revision),
        };
      } else {
        controller?.want(revision);
        if (forced) controller?.force();
      }
    },
    [controller, latest],
  );
}
