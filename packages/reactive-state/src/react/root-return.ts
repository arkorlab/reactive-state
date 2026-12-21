import {
  type RefObject,
  use,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import type { Frame } from '../program.ts';
import type { Page } from '../runtime/page.ts';
import { caughtUp, type ViewFunction } from './root-instead.ts';
import type { Shown } from './root-state.ts';

/**
 * What a root does as its route shows it again with the state it held — a hidden `<Activity>`
 * shown, as Next.js keeps the routes left last — where a notice its page read meanwhile, of
 * another root's stream, told it that the frame it held is a copy from before a change
 * (`Page.behind`): what a root mounted from that frame would do (`insteadOf`), but for what its
 * tree holds. It suspends until the root is rendered again (`LiveRoot`), and then shows what that
 * answered, or, of no answer, the frame: an update that suspends has the Suspense boundary around
 * it show its fallback and hide what it showed, mounted still, so that what the tree's components
 * hold of their own — a draft typed there — stays, where a tree rendered as nothing would be
 * unmounted and lose it.
 *
 * A return is one decision. It asks once — and once more where a notice read while it asked
 * outdates the first answer (`caughtUpWith`), within the same five seconds — and shows what that
 * came to: the answer, the second answer, or the frame it had. It asks nothing more because of that
 * return, whatever notices came meanwhile: what comes after is the root's own stream's to set
 * right, open again as the root shows, as it is of any root on the page.
 */

/** What a root shown again does with the answer of its catch-up: shows it in place of its frame. */
type ShowCaught = (caught: Shown) => void;

/**
 * Where a root stands of its returns, which its layout effects' runs move between:
 * - `mounted`: before its first run, the mount's, whose wait was `insteadOf`'s decision, made;
 * - `shown`: the next reveal after the route leaves is a return, including a reveal after
 *   the route left during its previous catch-up;
 * - `deciding`: a return asked its catch-up, which the root waits on; a run meanwhile — the route
 *   hidden and shown again before the answer — decides nothing more;
 * - `decided`: its catch-up is in; the run that shows the root again, as the boundary around it
 *   ends the wait it suspended for, is that return's own and no return: it asks nothing;
 * - `settledAt`: the catch-up settled with the route's effects disconnected. A later notice
 *   can require a new catch-up. Notices heard during the previous decision are already counted.
 */
type Phase = 'decided' | 'deciding' | 'mounted' | 'shown' | { readonly settledAt: number };

/** A suspended primary can stay disconnected even after navigation back, until its answer shows. */
function needsCatchUp(phase: Phase, page: Page, frame: Frame): boolean {
  if (phase === 'shown') return page.behind(frame);
  return typeof phase === 'object' && page.staleAnswer(frame, phase.settledAt);
}

/**
 * A cleanup of the root's layout effects — the route hidden, or React's StrictMode, which in
 * development runs a mount's effects, cleans them up and runs them again at once — and whether it
 * outlasted the synchronous run it came in: a route hidden is shown again in another commit, after
 * the microtasks of the one that hid it, where StrictMode runs the effects again within the same.
 */
interface Hidden {
  outlasted: boolean;
}

/**
 * Suspends a root shown again until `returning` is in, where it shows its tree (`shows`): the
 * Suspense boundary around it hides the tree, mounted still. Nothing where it shows none — its
 * session ended, the root denied — which unmounts the tree as ever.
 */
export function useHeldWhileReturning(returning: Promise<void> | undefined, shows: boolean): void {
  if (returning !== undefined && shows) {
    use(returning);
  }
}

/** A cleanup that notes `hidden`, outlasting its synchronous run once a microtask passes. */
function noteHidden(hidden: RefObject<Hidden | undefined>): () => void {
  return () => {
    const note: Hidden = { outlasted: false };
    hidden.current = note;
    queueMicrotask(() => {
      note.outlasted = true;
    });
  };
}

/**
 * What the root waits for before it shows anything, its route shown again with a frame a notice
 * outdated meanwhile — from the moment its layout effects run again, before the browser paints
 * what it held, until its one decision is in and shown — or none. Whether a run of the effects is
 * a return is explicit state (`Phase`, `Hidden`): not the frame shown nor the notices read, of
 * which each of three findings found a run that was no return. The first run is the mount's, whose
 * wait `insteadOf` decided; a run within the synchronous run of a cleanup, StrictMode's, is the
 * same mount's; the run that ends a return's own wait is that return's; only a run after the route
 * was hidden and is shown again is a return, which asks where the root is behind (`Page.behind`).
 */
export function useReturning(
  runtime: Page | null,
  latest: RefObject<Frame>,
  view: ViewFunction,
  show: ShowCaught,
): Promise<void> | undefined {
  const [waiting, setWaiting] = useState<Promise<void> | undefined>(undefined);
  const phase = useRef<Phase>('mounted');
  const hidden = useRef<Hidden | undefined>(undefined);
  // Suspense hides the waiting tree's layout effects. Hiding the route's Activity also
  // disconnects its passive effects, even when the tree is already suspended.
  const routeActive = useRef(false);
  useEffect(() => {
    routeActive.current = true;
    return () => {
      routeActive.current = false;
      if (phase.current === 'decided') phase.current = 'shown';
    };
  }, []);
  const calls = useRef({ show, view });
  useInsertionEffect(() => {
    calls.current = { show, view };
  });
  useLayoutEffect(() => {
    const returned = hidden.current?.outlasted === true;
    hidden.current = undefined;
    const frame = latest.current;
    if (phase.current !== 'deciding') {
      if (
        returned &&
        runtime !== null &&
        frame.subscription !== '' &&
        needsCatchUp(phase.current, runtime, frame)
      ) {
        phase.current = 'deciding';
        ask(runtime, frame);
      } else {
        phase.current = 'shown';
      }
    }
    return noteHidden(hidden);
  }, [latest, runtime]);
  return waiting;

  /** Asks the catch-up a return decides by, and has the root wait for it, and then show it. */
  function ask(page: Page, frame: Frame): void {
    const { caught, key } = caughtUp(page, frame, calls.current.view);
    const decided = async (): Promise<void> => {
      try {
        const answer = await caught;
        if (answer !== undefined) {
          calls.current.show(answer);
        }
      } catch {
        // A catch-up answers nothing rather than reject (`caughtUpWith`).
      }
      page.settled(key);
      phase.current = routeActive.current ? 'decided' : { settledAt: page.heard };
      setWaiting(undefined);
    };
    setWaiting(decided());
  }
}
