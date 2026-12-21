import type { Core, Metrics } from './model.ts';
import type { Presented } from './personal-answer.ts';
import { type Entry, RECENT_MS } from './personal-entry.ts';
import type { PersonalFresh } from './personal-fresh.ts';

/**
 * Why a kept render (`RootRequest.kept`) is not answered of what the authority keeps, and is
 * evaluated in its turn (`keptRender`): the first condition of the answer (`personalAnswer`) that
 * does not hold, in the order the answer asks them, each named as its count is (`Stats`) — counts
 * alone, of no user, session, root or fence:
 *
 * - `personalEvaluatedDemo`: the session is none of the application's own, the demo's, whose
 *   render keeps nothing and is answered of nothing kept;
 * - `personalEvaluatedUnkept`: no view of the root is kept for its user — its first ask, or one let
 *   go of: the bounds, the budget, its seven days unused, a refusal, its third fault, an evaluation
 *   that may be kept no more;
 * - `personalEvaluatedDirty`: the view is dirty, and the pump has not evaluated it since — a commit
 *   or a read of a store's log marked it, an expiry (`expireKept`), a check that faulted, a let-go
 *   the storage refused, or a new build took it of the last one's;
 * - `personalEvaluatedAhead`: it was evaluated after now, by the authority's clock: one set back;
 * - `personalEvaluatedUnfenced`: the render presents no fence (`kept: true`), and the view is
 *   `UNFENCED.mostMs` old or older;
 * - `personalEvaluatedFence`: it was kept under another fence than the render presents — a new
 *   deployment's, the user's made anew a day on, or of the user's tag expired;
 * - `personalEvaluatedAged`: it is `RECENT_MS` old or older;
 * - `personalEvaluatedStale`: it read a table through a store, and neither a read of the logs that
 *   counted nor its own evaluation began after its user's holds and of late
 *   (`PersonalFresh.current`): the read its answer waited for failed, was late, or began before an
 *   operation's hold;
 * - `personalEvaluatedBodiless`: its body could not be read of its row.
 *
 * A view's age is that of the oldest of what it shows (`Entry.rendered`). Of these, the session's,
 * whether a view is kept and its body, which the answer reads last, are the answer's to tell
 * (`personalAnswer`); the rest, of the view kept, are this module's (`unanswerable`).
 */

/** Why a kept render was evaluated in its turn: the name of its count (`Stats`). */
export type Unanswered = Extract<keyof Metrics, `personalEvaluated${string}`>;

/**
 * How old a view a render of no fence (`kept: true`) is answered of may be at most: what an answer
 * was bounded by before a fence let it be `RECENT_MS` old — of a root the host keeps private, whose
 * entry renders inside `'use cache: private'`, in which Next.js nests no remote cache to read the
 * fence of.
 */
const UNFENCED = { mostMs: 30_000 } as const;

/**
 * Why `entry` may not be answered, at `now`, to a render that presented `presented`, of its age and
 * its fence: evaluated after now; of a render of no fence, `UNFENCED.mostMs` old or older; of one of
 * a fence, kept under another, or `RECENT_MS` old or older — the one place the age of an answer is
 * bounded. None where it may be.
 */
function agedOf(now: number, entry: Entry, presented: Presented): Unanswered | undefined {
  const age = now - entry.rendered;
  if (age < 0) return 'personalEvaluatedAhead';
  if (presented === true) return age < UNFENCED.mostMs ? undefined : 'personalEvaluatedUnfenced';
  if (entry.fence !== presented.fence) return 'personalEvaluatedFence';
  return age < RECENT_MS ? undefined : 'personalEvaluatedAged';
}

/**
 * Whether `entry` may be answered to a render that presented `presented` of its age and its fence:
 * kept under the fence it presents, and evaluated within `RECENT_MS` of now, as of the oldest of
 * what it shows; of a render of no fence, within `UNFENCED.mostMs`.
 */
export function young(core: Core, entry: Entry, presented: Presented): boolean {
  return agedOf(core.clock(), entry, presented) === undefined;
}

/**
 * Why `entry`, a view kept, may not be answered now to a render that presented `presented`: it is
 * dirty; its age or its fence (`agedOf`); or it read a table through a store, and is not current
 * (`PersonalFresh.current`). None where it may be, of what its row holds aside.
 */
export function unanswerable(
  core: Core,
  fresh: PersonalFresh,
  entry: Entry,
  presented: Presented,
): Unanswered | undefined {
  if (entry.status !== 'ready') return 'personalEvaluatedDirty';
  const aged = agedOf(core.clock(), entry, presented);
  if (aged !== undefined) return aged;
  return entry.external && !fresh.current(entry) ? 'personalEvaluatedStale' : undefined;
}
