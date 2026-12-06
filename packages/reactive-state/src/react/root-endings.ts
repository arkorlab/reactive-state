import type { Frame, RenderStatus } from '../program.ts';
import { isApplicationCode } from '../refusal-codes.ts';
import { BUILD_MISMATCH } from '../status.ts';

/**
 * What a root's stream saying its session ended, or refusing what the root showed, ended: the root
 * of `rootKey` rendered for `session`, which a render of the route of the same root for the same
 * session shows no more — at or before the revision the stream was refused at (`before`), where the
 * key says nothing of a session, as every visitor's is the same; any, for a root of a session, whose
 * key names it: a render for whoever the browser is now is another root.
 */
export interface Ending {
  readonly rootKey: string;
  readonly session: string | undefined;
  readonly before?: number;
}

/**
 * Whether a stream's `revoked` of `code` ends what the root shows: the session's end, or another
 * refusal of the framework's. Not a build the authority does not serve, which asks for a reload and
 * keeps what is shown, nor a root's own refusal, a code of the application's (`refuse(code)`): that
 * holds the page while the root shows what it showed, and lets go once it is gone (`Page.revoked`).
 */
export function endsRoot(code: string | undefined): boolean {
  return code !== BUILD_MISMATCH && !isApplicationCode(code);
}

/** What the route rendered a root for: the session the request named, and what it may see. */
export interface Rendering {
  readonly session: string | undefined;
  readonly status: RenderStatus;
}

/**
 * What a root's stream of `rootKey` saying the root's `session` ended, or refusing what the root
 * showed, at `revision` — where it says one — ends (`Ending`): for a root of no session, a render of
 * it at or before that revision, or, where the stream says none, the newest the page knew of.
 */
export function endingOf(
  rootKey: string,
  session: string | undefined,
  revision: number | undefined,
  newest: number,
): Ending {
  return (session ?? '') === ''
    ? { before: revision ?? newest, rootKey, session }
    : { rootKey, session };
}

/** A root's ending belongs to the session the route rendered it for as well as its key. */
export function endingKey(rootKey: string, session: string | undefined): string {
  return JSON.stringify([rootKey, session]);
}

/**
 * Whether a render of the route at `frame` is what `ending` hides still: the same root, rendered
 * for the same session — one on its way as the session ended, for it — and, where its key says
 * nothing of a session, rendered at or before the stream was refused.
 */
export function endsStill(ending: Ending, frame: Frame, { session, status }: Rendering): boolean {
  return (
    status === 'rendered' &&
    frame.rootKey === ending.rootKey &&
    session === ending.session &&
    (ending.before === undefined || frame.revision <= ending.before)
  );
}
