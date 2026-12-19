import { isAuthorityError } from './errors.ts';
import type { Following } from './frame-following.ts';
import { NO_MEMO, readingOnly } from './memo.ts';
import type { Keeping } from './personal-answer.ts';
import type { Begun, Entry } from './personal-entry.ts';
import type { Job, JobOutcome } from './personal-jobs.ts';
import { told } from './personal-notices.ts';
import { backgroundSession } from './personal-viewer.ts';
import { type Root, type View, viewOf } from './views.ts';

/**
 * A personal view evaluated with no request: by the pump, behind the commit or the expiry that
 * marked it, a use 20 s or more after its evaluation (`CHECK.fromMs`), or a new build
 * (`rerendered`); or by an event stream of the user's, whose render after a commit is taken as the
 * view (`adoptionOf`).
 *
 * The pump evaluates as the user with no live session (`backgroundSession`): the application's
 * guards and code run as they run for a request of the user's, and what comes of it is the view
 * the authority keeps of the user, and nothing else — no frame, no binding, no answer to any call.
 * It keeps no rendering in the memo (`MemoUse`) — of a mark, it reads what the memo holds of the
 * user, as a request would; of a check or an expiry's mark, nothing of it — so that it makes no
 * rendering nobody asked for, and none that keeps the stores' logs read (`Memo.retains`); and it
 * moves no use of the view's (`Entry.observed`), which is a reader's. As a kept render does, it
 * takes a ticket of the logs' tail as it begins, and is current as of then only where it took
 * nothing kept from before it — of the memo, or a shared child (`Entry.fresh`); and an expiry of
 * the user's as it ran (`expiredSince`) keeps nothing of it, and has it evaluated again.
 *
 * An event stream's render (`watch`) is the root's at first where the subscription names no part
 * shown otherwise (`claims.view` of none): the same tree and digest, of no binding — a view of no
 * field, the only kind kept, has none — and what it read the stream's narrowing of a joined table's
 * reads by the rows that drive it (`reads.ts`), which holds of a kept view as of the stream. It is
 * taken as the user's view where one is kept, of an asserted session, by the same rules.
 *
 * Each such evaluation that keeps the view otherwise than it showed is told to the user's streams
 * (`told`, `personal-notices.ts`), and each view it lets go of, as any let-go is (`LettingGo`).
 */

/** As an evaluation of a view no request asked for begins: what it is held to as it ends. */
interface Beginning {
  readonly began: Begun;
  readonly expiries: number;
}

/** Notes what an evaluation that begins now takes, and when it began. */
function beginning({ children, core, fresh, personal }: Keeping): Beginning {
  core.memo.noteTaken();
  children.noteTaken();
  return { began: { at: core.clock(), ticket: fresh.ticket() }, expiries: personal.expiries };
}

/**
 * Keeps `view`, which an evaluation that began as `beginning` says evaluated of `entry`'s root, as
 * the user's view — unless the user was expired as it ran: whether it was kept.
 */
function kept(keeping: Keeping, entry: Entry, view: View, { began, expiries }: Beginning): boolean {
  const { children, core, personal } = keeping;
  if (personal.expiredSince(entry.user, expiries)) return false;
  // Anything the memo handed it, or a shared child's kept rendering, is as current as the last read
  // of the logs that would have marked it, and no more.
  const taken = Number.isFinite(core.memo.oldestTaken) || children.taken;
  personal.rerecord(entry, view, {
    fresh: taken ? undefined : began,
    rendered: Math.min(began.at, core.memo.oldestTaken),
  });
  return true;
}

/**
 * What a job's evaluation waits for, outside the queue: of a user `expireKept` held, a read of the
 * logs begun after the hold, a second at most, as the user's kept render waits for it
 * (`PersonalFresh.held`) — the memo and the shared children let go of what they held of before
 * the write only once a read's commit tells of it.
 */
export async function heldFor({ fresh }: Keeping, job: Job): Promise<void> {
  if (fresh.held(job.user)) await fresh.read(job.user);
}

/**
 * The pump's evaluation of `job`'s view, in its turn: as the user with no live session, kept as
 * the user's view where it may be (`PersonalViews.rerecord`) — of a check, counted, and counted
 * again where it shows otherwise though nothing marked the view between; let go of where the root
 * refused it, where it may be kept no more, and where no one used it for seven days. A view
 * evaluated meanwhile — by a request, or an event stream — took its job with it (`settled`).
 */
export async function rerendered(keeping: Keeping, job: Job): Promise<JobOutcome> {
  const { core, personal } = keeping;
  const entry = personal.byKey(job.key);
  if (entry === undefined) return 'done';
  if (personal.unused(entry)) {
    personal.dropKey(entry.key);
    return 'done';
  }
  // A job is let go of with the view it was of, which each evaluation kept since replaces.
  const checking = job.kind === 'verify' && entry.status === 'ready';
  const begun = beginning(keeping);
  const { metrics } = core;
  metrics.personalPumped += 1;
  let view: View;
  try {
    view = await viewOf(core, backgroundSession(entry.user), entry.root, {
      bindings: false,
      memo: job.whole ? NO_MEMO : readingOnly(core.memo),
    });
  } catch (error) {
    // A refusal of the root — an application's `refuse()` — leaves no view of it; any other fault
    // is the render's, told where it was met.
    if (isAuthorityError(error)) {
      personal.dropKey(entry.key);
      return 'done';
    }
    // A check's fault is given up for the view, which stays; a mark's counts towards its drop.
    if (checking) {
      metrics.personalCheckFaults += 1;
    } else {
      metrics.personalFaults += 1;
    }
    return 'fault';
  }
  const marked = entry.status !== 'ready';
  if (!kept(keeping, entry, view, begun)) return 'again';
  told(keeping, entry);
  if (checking) {
    metrics.personalVerified += 1;
    if (!marked && (view.digest !== entry.digest || view.status !== entry.shows)) {
      metrics.personalUnannounced += 1;
    }
  }
  return 'done';
}

/**
 * Whether the render of an event stream of `following` is taken as its user's view, and what takes
 * it once it is made: of an asserted session, of a subscription that names no part shown otherwise
 * than at first, where a view of the root is kept for the user. None otherwise.
 */
export function adoptionOf(
  keeping: Keeping,
  { claims, session }: Following,
): ((view: View) => void) | undefined {
  if (session?.key === undefined || Object.keys(claims.view).length > 0) return undefined;
  const { core, personal } = keeping;
  const root: Root = { component: claims.root.component, props: claims.root.props };
  const { userId } = session;
  const before = personal.find(userId, root);
  if (before === undefined) return undefined;
  const begun = beginning(keeping);
  return (view) => {
    const entry = personal.find(userId, root);
    if (entry !== undefined && kept(keeping, entry, view, begun)) {
      core.metrics.personalAdopted += 1;
      told(keeping, entry);
    }
  };
}
