import type { ReactNode } from 'react';

import type { Frame } from '../program.ts';
import type { Ending } from './root-endings.ts';

/**
 * What a root shows: the frame, and the tree it came with — and, of a render that deferred parts,
 * the frame its parts' answer completes it with (`completed`), and of a shell's, what completes it
 * beside the tree (`completion`), which belong to that render alone.
 */
export interface Shown {
  readonly completed?: Promise<Frame | null> | undefined;
  readonly completion?: ReactNode;
  readonly frame: Frame;
  readonly children: ReactNode;
  /** Whether it is what the page kept of the root, shown at once: asked for again as it shows. */
  readonly kept?: true;
}

/**
 * What a root shows, and what the route rendered it with last; and what its stream said ended since
 * (`ended`), which hides it — following nothing — until the route renders it otherwise than as it
 * ended (`routed`): another root, for whoever the browser is by then, the root as it is now, or the
 * route's refusal of it.
 */
export interface RootState {
  readonly shown: Shown;
  readonly given: Shown;
  readonly ended?: Ending;
  /** Endings remain associated with their root and session across another root's visit. */
  readonly endings: ReadonlyMap<string, Ending>;
  /**
   * The session a shell's part was rendered for, which completed its frame (`Live['complete']`): the
   * root's viewer from then on, where the route rendered it for none.
   */
  readonly viewer?: string;
  /**
   * Whose the root's tree is: the session the route rendered it for — or, of a shell, every
   * visitor's, the session whose part completed it last — and how many times since the first it was
   * another's than the last (`routedOwner`, `complete`), the key it is rendered under (`LiveRoot`):
   * what the page held of its own for one visitor is never the next one's, and a shell's first part,
   * which names the visitor the shell did not, renders nothing anew.
   */
  readonly owner?: { readonly session: string; readonly turn: number };
  /**
   * That a shell's part the visitor may see no more (`Live['deny']`): the root hidden until the
   * route renders it again, for whoever the browser is then — the shell is every visitor's, and
   * what one was denied says nothing of another.
   */
  readonly denied?: true;
}
