import type { Frame, NoticeCount, PartsAnswer, RenderResult, Result } from '../program.ts';
import { HTTP_PAYLOAD_TOO_LARGE } from '../status.ts';
import { sessionTag, signSubscription, type SubscriptionClaims } from './bindings.ts';
import { digest } from './canonical.ts';
import { AuthorityError } from './errors.ts';
import type { Core, Session } from './model.ts';
import type { Root, View } from './views.ts';

/** Writes to fields a frame lists as reflected; older ones settle by their revision. */
const REFLECTED_OPERATIONS = 256;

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

/**
 * The key of `root`'s frames for `session` — a visitor of none's too — of the build: what a page
 * keeps the root's frames by, and what a notice of a view of the root names it by for the stream's
 * session (`personal-notices.ts`). It is made of the session's tag, so one session's key says
 * nothing of another's.
 */
export function rootKeyOf(
  core: Pick<Core, 'registry' | 'secret'>,
  session: Session | undefined,
  root: Root,
): string {
  const tag = session === undefined ? '' : sessionTag(core.secret, session.id);
  return rootKeyTagged(tag, root, core.registry.buildId);
}

/** The key of `root`'s frames for the session whose tag is `tag` (`sessionTag`), of `build`. */
export function rootKeyTagged(tag: string, { component, props }: Root, build: string): string {
  return digest([component, props, tag, build]);
}

/**
 * The count of the notices of the user's views a frame answered to `session` carries, now
 * (`Frame.count`): of a session of the application's own alone — none of a demo session's, whose
 * user anybody may sign in as, nor of a visitor's of none — and of its own user's.
 */
function countOf(core: Core, session: Session | undefined): NoticeCount | undefined {
  return session?.key === undefined ? undefined : core.noticeCounts.of(session.userId);
}

/**
 * The frame a page's render is shown at: the root's key for the session, the revision, the
 * fields' values, the session's writes it reflects, what it shows, and — where there is a
 * session to follow it — the subscription its event stream follows it by. A render that deferred
 * parts is shown at a frame that says so, which the frame its parts come with completes. Of a
 * session of the application's own, it carries the user's count of notices as it is made
 * (`countOf`): read once its subscription is signed, so that a frame refused as it is made — a
 * subscription too long for its props (413) — moves no count's place among those kept.
 */
export function frameOf(core: Core, session: Session | undefined, root: Root, view: View): Frame {
  const { buildId } = core.registry;
  // A visitor of no session follows the root too, as a visitor of none sees it.
  const followed = view.status !== 'unauthenticated';
  const subscription = followed
    ? subscriptionOf(core, session, {
        build: buildId,
        digest: view.digest,
        revision: view.revision,
        root,
        session: session?.id ?? '',
        view: view.named,
      })
    : '';
  const count = countOf(core, session);
  return {
    buildId,
    digest: view.digest,
    fields: view.assembly.fields,
    operations:
      session === undefined
        ? []
        : core.db.fieldOperations(session.id, view.revision, REFLECTED_OPERATIONS),
    revision: view.revision,
    rootKey: rootKeyOf(core, session, root),
    subscription,
    view: view.shown,
    ...(view.deferred !== undefined && { deferred: true }),
    ...(count !== undefined && { count }),
  };
}

/**
 * `answer`, made for `session` before what it showed was kept, of the user's count of notices now
 * (`Frame.count`): of a kept render evaluated in its turn, whose keep may have told the user of the
 * view — the frame reflects every notice told up to the count it carries, its own too.
 */
export function countedNow(
  core: Core,
  session: Session | undefined,
  answer: RenderResult,
): RenderResult {
  const count = countOf(core, session);
  return count === undefined ? answer : { ...answer, frame: { ...answer.frame, count } };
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
