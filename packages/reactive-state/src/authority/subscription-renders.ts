import type { View as PageView, RenderResult } from '../program.ts';
import { signInFirst } from './errors.ts';
import type { Following } from './frame-following.ts';
import { frameOf } from './frames.ts';
import type { Core, Watched } from './model.ts';
import type { Keeping } from './personal-answer.ts';
import { adoptionOf } from './personal-render.ts';
import { endedResource } from './sessions.ts';
import { viewOf } from './views.ts';

/**
 * What the renders of a frame's signed subscription answer, for the session that presents it
 * (`Following`): a page's render of the view it shows (`viewedOf`), and its event stream's check of
 * what the root shows and what a commit must change for it to show anything else (`watchedOf`),
 * which is taken as the user's view where the authority keeps one (`personal-render.ts`). Each runs
 * in its caller's turn of the authority's queue.
 */

/**
 * The root `following` names, rendered again for its session, for the view its page shows: each
 * part `requested` names with the sites it names, with the inputs it sends, and every other part as
 * the subscription names it, or at first, at one revision — and the frame of it.
 */
export async function viewedOf(
  core: Core,
  { claims, session }: Following,
  requested: PageView,
): Promise<RenderResult> {
  const view = await viewOf(core, session, claims.root, {
    bindings: true,
    view: { ...claims.view, ...requested },
  });
  return {
    frame: frameOf(core, session, claims.root, view),
    status: view.status,
    tree: view.assembly.tree,
  };
}

/**
 * The root `following` names, rendered for its session for an event stream: what it shows, and
 * what a commit must change for it to show anything else — a record or a query's answer it read, or
 * the session's end. A session the root no longer renders for is refused (401). Of a view of the
 * root kept for the session's user, at first, the render is taken as that view (`adoptionOf`): the
 * pump evaluates it no more.
 */
export async function watchedOf(
  core: Core,
  following: Following,
  keeping: Keeping,
): Promise<Watched> {
  const { claims, session } = following;
  const adopt = adoptionOf(keeping, following);
  const view = await viewOf(core, session, claims.root, {
    bindings: false,
    streamed: true,
    view: claims.view,
  });
  if (view.status === 'unauthenticated') {
    throw signInFirst();
  }
  adopt?.(view);
  // A visitor of no session follows what every visitor of none sees, which no sign-out ends.
  const ended = session === undefined ? undefined : endedResource(session);
  const { dependencies } = view;
  return {
    dependsOn: (event) => {
      const root = claims.root.component;
      return (
        (ended !== undefined && event.changed.includes(ended)) ||
        core.diagnostics.woken(root, dependencies, event.rows)
      );
    },
    digest: view.digest,
    issued: claims.digest,
    revision: view.revision,
    status: view.status,
  };
}
