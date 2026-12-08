import type { Frame, PartsAnswer, RenderResult, Result } from '../program.ts';
import { HTTP_PAYLOAD_TOO_LARGE } from '../status.ts';
import { sessionTag, signSubscription, type SubscriptionClaims } from './bindings.ts';
import { digest } from './canonical.ts';
import { AuthorityError } from './errors.ts';
import type { Core, Session } from './model.ts';
import type { Root, View } from './views.ts';

/** Writes to fields a frame lists as reflected; older ones settle by their revision. */
const REFLECTED_OPERATIONS = 256;

/**
 * The frame a page's render is shown at: the root's key for the session, the revision, the
 * fields' values, the session's writes it reflects, what it shows, and — where there is a
 * session to follow it — the subscription its event stream follows it by. A render that deferred
 * parts is shown at a frame that says so, which the frame its parts come with completes.
 */
/**
 * The subscription a frame's page follows its root by, of the viewer the frame is: the session's —
 * refused where it would be too long to read back — or a visitor of none's, who follows the root
 * as a visitor of none sees it, where it is short enough: one of props too long for one is shown,
 * as it was before visitors of none followed any, and not followed.
 */
function subscriptionOf(
  core: Core,
  session: Session | undefined,
  claims: SubscriptionClaims,
): string {
  try {
    return signSubscription(core.secret, claims);
  } catch (error) {
    if (
      session === undefined &&
      error instanceof AuthorityError &&
      error.status === HTTP_PAYLOAD_TOO_LARGE
    ) {
      return '';
    }
    throw error;
  }
}

export function frameOf(core: Core, session: Session | undefined, root: Root, view: View): Frame {
  const { buildId } = core.registry;
  const tag = session === undefined ? '' : sessionTag(core.secret, session.id);
  // A visitor of no session follows the root too, as a visitor of none sees it.
  const followed = view.status !== 'unauthenticated';
  return {
    buildId,
    digest: view.digest,
    fields: view.assembly.fields,
    operations:
      session === undefined
        ? []
        : core.db.fieldOperations(session.id, view.revision, REFLECTED_OPERATIONS),
    revision: view.revision,
    rootKey: digest([root.component, root.props, tag, buildId]),
    subscription: followed
      ? subscriptionOf(core, session, {
          build: buildId,
          digest: view.digest,
          revision: view.revision,
          root,
          session: session?.id ?? '',
          view: view.named,
        })
      : '',
    view: view.shown,
    ...(view.deferred !== undefined && { deferred: true }),
  };
}

/**
 * A render's answer: the tree, the frame it is shown at, and the parts it deferred, where it
 * deferred any, as they come after it in its turn.
 */
export function resultOf(
  core: Core,
  session: Session | undefined,
  { component, props }: Root,
  {
    parts,
    view,
  }: { readonly view: View; readonly parts?: Promise<Result<PartsAnswer>> | undefined },
): RenderResult {
  return {
    frame: frameOf(core, session, { component, props }, view),
    status: view.status,
    tree: view.assembly.tree,
    ...(parts !== undefined && { parts }),
  };
}
