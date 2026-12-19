import type { KeptFence, RenderResult } from '../program.ts';
import { isAuthorityError } from './errors.ts';
import type { ExternalTail } from './external-tail.ts';
import { countedNow, resultOf } from './frames.ts';
import type { Core, Later, Session } from './model.ts';
import { answeredView, type Begun, type Entry } from './personal-entry.ts';
import type { PresentedFences } from './personal-fences.ts';
import type { PersonalFresh } from './personal-fresh.ts';
import type { PersonalJobs } from './personal-jobs.ts';
import { keptAnew, type PersonalNotices, told } from './personal-notices.ts';
import { type Unanswered, unanswerable, young } from './personal-reasons.ts';
import type { PersonalTrust } from './personal-trust.ts';
import type { PersonalViews } from './personal-views.ts';
import type { SharedChildren } from './shared-children.ts';
import type { Root, View } from './views.ts';

/**
 * A kept render (`RootRequest.kept`) answered of the user's view the authority keeps: outside the
 * queue, as the request comes, where the view is ready, kept under the fence the render presents
 * and young enough — no application code runs, and nothing is written — and otherwise in its turn,
 * where the root is evaluated as any render and the view kept again, under the render's fence
 * (`keptRender`). The session is resolved for each answer, its expiry and its end with it, and the
 * frame is made for it, at the database's revision now (`frameOf`): another session of the user
 * follows its own, and no session another user's.
 *
 * The answer outside the queue is sound because it is one synchronous section, as each commit is:
 * a commit marks every view that read what it changes dirty inside its own transaction
 * (`PersonalViews.committed`), so an answer comes before the commit or after the mark. Of a view
 * that read a table through a store, whose changes are a commit only once a read of its log tells
 * of them, that holds of what the logs told: such a view is answered only where a read of them, or
 * its own evaluation, began after the last hold and of late (`PersonalFresh`), and an answer that
 * waited for one is one synchronous section again once it is done — the session resolved again
 * with it, which may have ended meanwhile (`keptAnswer`).
 *
 * A view a commit made dirty is evaluated again behind it by the pump (`personal-jobs.ts`), and is
 * ready for the next answer. A ready view is answered whatever its age within `RECENT_MS` of the
 * oldest of what it shows (a returning reader is answered the
 * view kept for them), to the fence it was kept under alone: a value of the deployment's cache,
 * the user's, tagged by the user's bucket, which the application's server makes anew as it expires
 * that tag (`expireKeptRootsOfUser`, and `expireKeptRoots` where the authority could not be told),
 * whether or not the authority was told — so a revocation whose word to the authority failed is
 * shut out by the tag's expiry alone, for every session of the user.
 * A render of no fence (`kept: true`) — of a root the host keeps private, whose entry reads none —
 * is answered of a view no older than `UNFENCED.mostMs`, as before that decision. Of a view
 * answered, what the database holds is current in it by the commits' marks and, of a store's table,
 * the read of its log before the answer; what nothing notes — a module's own state, a service
 * binding's `fetch`, `Intl.DateTimeFormat().format()` — is as of its evaluation, which an answer
 * `CHECK.fromMs` after it or later has the pump evaluate again behind it, of no memo, and which the
 * page's stream, rendering the root for itself as it opens, tells the page of. Past `RECENT_MS` the
 * root is evaluated in its turn; so is a view whose check of that evaluation faulted, which the
 * fault marked dirty, its row too, rather than answered a day unchecked; so is a view a render of
 * another fence asks for, which is kept under that fence then. The pump, a check and an event
 * stream's render keep the view's fence (`PersonalViews.rerecord`). Each render evaluated in its
 * turn is counted by why it was not answered of what is kept (`personal-reasons.ts`).
 */

/**
 * When a view in use is checked: an answer of it `fromMs` after the oldest of what it shows was
 * evaluated, or later, has it evaluated again behind the answer, one check of it at a time, of no
 * memo (`PersonalJobs.verify`) — so that what nothing notes is read again behind the use that shows
 * it, and the view is young again; its reader never waits for it. A view not used is checked by
 * nothing: its next use past the lead asks.
 */
const CHECK = { fromMs: 20_000 } as const;

/** What a kept render presents (`RootRequest.kept`): its fence, or `true` of none. */
export type Presented = true | KeptFence;

/** The fence a view is kept under of a render that presented `presented`: `''` of none. */
function fenceOf(presented: Presented): string {
  return presented === true ? '' : presented.fence;
}

/** What a kept render is answered with: the core, the views kept, and how a root is evaluated. */
export interface Keeping {
  readonly core: Core;
  readonly personal: PersonalViews;
  /** Whether a view that read a table through a store is current, and the hold after a write. */
  readonly fresh: PersonalFresh;
  readonly tail: ExternalTail;
  readonly children: SharedChildren;
  readonly view: (session: Session, root: Root) => Promise<{ readonly view: View }>;
  /** What evaluates the views behind their marks and their uses (`personal-jobs.ts`). */
  readonly jobs: PersonalJobs;
  /** What writes the rows dirty behind a mark that could not be written (`personal-trust.ts`). */
  readonly trust: PersonalTrust;
  /** The fence each user's renders presented last (`personal-fences.ts`). */
  readonly fences: PresentedFences;
  /** What each user's open streams are told of the user's views that changed (`personal-notices.ts`). */
  readonly notices: PersonalNotices;
}

/**
 * Marks every view the authority keeps of `user` dirty, and lets the memo go of the user's
 * renderings (`Memo.evictUser`): what the application's server says of a user whose access or
 * data it changed itself (`expireKept`), so that the next render evaluates every component of the
 * user's, as of no rendering kept from before. A shared child's rendering, every viewer's, stays:
 * a commit alone makes it dirty — so the user's next kept renders are held to a read of the
 * stores' logs begun after now (`PersonalFresh.hold`), whose commit marks the children the write
 * changed, and which makes the other users' answers current with it.
 */
export function expiredUser({ core, fresh, personal }: Keeping, user: string): void {
  core.metrics.memoEvictions += core.memo.evictUser(user);
  personal.expire(user);
  fresh.hold(user);
}

/**
 * The user's view of `root`, for `session`, of what the authority keeps, to a render that presented
 * `presented`: where the session is the application's own, and the view ready, kept under the
 * fence and young enough (`young`) — one evaluated `CHECK.fromMs` ago or more has its check asked
 * for (`PersonalJobs.verify`) — and, of one that read a table through a store, current
 * (`PersonalFresh.current`); why not otherwise (`personal-reasons.ts`).
 */
// eslint-disable-next-line sonarjs/function-return-type -- the answer, or why none: a string, no object made on the answer's way.
export function personalAnswer(
  { core, fresh, jobs, personal, tail }: Keeping,
  session: Session | undefined,
  root: Root,
  presented: Presented,
): RenderResult | Unanswered {
  if (session?.key === undefined) return 'personalEvaluatedDemo';
  const entry = personal.find(session.userId, root);
  if (entry === undefined) return 'personalEvaluatedUnkept';
  const unanswered = unanswerable(core, fresh, entry, presented);
  if (unanswered !== undefined) return unanswered;
  const body = personal.body(entry);
  if (body === undefined) return 'personalEvaluatedBodiless';
  // Made first: an answer that throws — a subscription too long for its props (413) — is no use.
  const answer = resultOf(core, session, root, {
    view: answeredView(entry, body, core.db.revision()),
  });
  personal.used(entry);
  core.metrics.personalAnswers += 1;
  // Read again behind the answer, of what nothing notes: the view young again.
  if (core.clock() - entry.rendered >= CHECK.fromMs) jobs.verify(entry);
  // Of the logs' pace: a view used lately keeps them read (`PersonalViews.warm`).
  if (entry.external) tail.refreshLater();
  return answer;
}

/**
 * Whether a read of the logs may let `entry` be answered to what a render presented: ready, of a
 * table read through a store, kept under the fence and young enough (`young`), its body at hand —
 * no read helps a view of none of those.
 */
function readable(
  { core, personal }: Keeping,
  entry: Entry | undefined,
  presented: Presented,
): boolean {
  if (entry?.status !== 'ready' || !entry.external) return false;
  return young(core, entry, presented) && personal.body(entry) !== undefined;
}

/**
 * A kept render, as the request comes: answered of what the authority keeps where it may be at
 * once (`personalAnswer`); of a ready view that read a table through a store and is not current,
 * and of any view of a user held since a write of the application's (`PersonalFresh.held`), once
 * a read of the logs that may make it so is done (`PersonalFresh.read`) — the read's commit lets
 * go of what the memo kept of before the write, which an evaluation would take — the session the
 * request names resolved again (`resolve`) — one that ended or expired meanwhile is answered
 * nothing — and the view asked of again; none otherwise, which the render's turn answers.
 */
export async function keptAnswer(
  keeping: Keeping,
  resolve: () => Session | undefined,
  root: Root,
  presented: Presented,
): Promise<RenderResult | undefined> {
  const session = resolve();
  const answered = personalAnswer(keeping, session, root, presented);
  if (typeof answered !== 'string') return answered;
  if (session?.key === undefined) return undefined;
  const entry = keeping.personal.find(session.userId, root);
  if (!readable(keeping, entry, presented) && !keeping.fresh.held(session.userId)) return undefined;
  keeping.core.metrics.personalReads += 1;
  await keeping.fresh.read(session.userId);
  const again = personalAnswer(keeping, resolve(), root, presented);
  return typeof again === 'string' ? undefined : again;
}

/**
 * A kept render, in its turn: answered of what the authority keeps where a render queued before it
 * kept it since; evaluated otherwise, counted by why it was not answered (`personal-reasons.ts`),
 * and kept under the fence it presented — the oldest of it as old as the oldest rendering the memo
 * handed it, and current as of the evaluation's start where it took nothing kept from before it —
 * or, of a render refused, the view kept before let go of. The user's streams are told where that
 * changed the view kept before (`told`), and the answer's frame carries the user's count of notices
 * after it (`countedNow`): a page given it reads none it reflects as missed.
 */
export async function keptRender(
  keeping: Keeping,
  session: Session,
  root: Root,
  { later, presented }: { readonly later: Later; readonly presented: Presented },
): Promise<RenderResult> {
  const again = personalAnswer(keeping, session, root, presented);
  if (typeof again !== 'string') return again;
  const { children, core, personal } = keeping;
  core.metrics[again] += 1;
  // A fence the user's renders did not present last is of a tag expired since, which the authority
  // may not have been told of: what the memo holds of the user was made before it, and none of it
  // goes into a view kept under the new one — of this root, kept under another fence, or of one
  // never kept.
  if (presented !== true && keeping.fences.changed(session.userId, presented.fence)) {
    core.metrics.memoEvictions += core.memo.forgetUser(session.userId);
  }
  core.memo.noteTaken();
  children.noteTaken();
  const began: Begun = { at: core.clock(), ticket: keeping.fresh.ticket() };
  const expiries = personal.expiries;
  // What the user's view of the root was before, which a notice is told against: none of a session
  // of no user's.
  const before = session.key === undefined ? undefined : personal.find(session.userId, root);
  let rendered: { readonly view: View };
  try {
    rendered = await keeping.view(session, root);
  } catch (error) {
    // A refusal of the root — an application's `refuse()` — leaves no view of it.
    if (isAuthorityError(error)) {
      personal.drop(session, root);
    }
    throw error;
  }
  // Made first: a view is kept of an answer that goes out alone, which one that throws as it is
  // made does not — a subscription too long for its props (413).
  const answer = resultOf(core, session, root, rendered);
  // The user was expired as it was evaluated (`expireKept`): it may show what the expiry was of.
  if (personal.expiredSince(session.userId, expiries)) {
    personal.drop(session, root);
  } else {
    // Anything the memo handed it, whenever it was made, or a shared child's kept rendering, is as
    // current as the last read of the logs that would have marked it, and no more.
    const taken = Number.isFinite(core.memo.oldestTaken) || children.taken;
    personal.record(session, root, rendered.view, {
      fence: fenceOf(presented),
      fresh: taken ? undefined : began,
      later,
      rendered: Math.min(began.at, core.memo.oldestTaken),
    });
    if (before === undefined) {
      keptAnew(keeping, session.userId, root);
    } else {
      told(keeping, before);
    }
  }
  // Of the user's count as the keep told it: the frame reflects its own notice too.
  return countedNow(core, session, answer);
}
