import type { Frame } from '../program.ts';
import {
  countOf,
  FrameCounts,
  type PageCount,
  type Reading,
  readingOf,
  textOf,
} from './frame-counts.ts';

/**
 * What a page does with the notices its roots' event streams say of its user's views that changed
 * (`event: notice`, of the authority's `personal-notices.ts`): that a copy of a root the browser or
 * the deployment's cache keeps from before the change is old.
 *
 * Each notice of a view raises the floor of its root, by the key of its frames: a frame of it under
 * the revision told, or of that revision and another digest, is outdated (`outdated`), and shows
 * nothing at once — the page renders the root again first — so a copy kept from before the change
 * is never shown once the notice is read. The floors of 256 roots are kept, those told longest ago
 * let go of first, each into the floor of every root (`#general`): a frame under it is outdated.
 *
 * Each stream says the user's counts of notices as it opens (a bare notice), and in place of the
 * notices a slow reader was not sent: of every notice, and of those a page calls for (`changed`).
 * The page keeps the newest counts it read, and the life of them (`#mark`), which the authority
 * begins anew as it starts, or for a user whose count it let go of: its first bare notice the page
 * only takes — but where the frames it was given carry a count (`frame-counts.ts`), which seeds the
 * mark; a later one past that count, or a notice of another life, named or bare, says the page
 * missed some, of roots it cannot name: of another life, or past the page's `changed`, it raises the
 * floor of every root to its revision, and calls; past its count of every notice alone — views let
 * go of, roots kept again, which a page that read them calls nothing for — neither. A notice the
 * page read already, as each of its streams says it, is read once. A frame made before notices the
 * page never read — of a count under the one from which on it read every notice — is outdated, as a
 * frame under a floor is.
 *
 * Each new notice of a view the authority keeps past the page's `changed`, and each that says the
 * page missed one of those, has the page call the compile's `forget` Server Function — of a build
 * of `--prefetch-cache remote`, whatever roots it keeps, as `expire` is — which expires the
 * session's kept roots, and whose answer has Next.js let go of every page the browser prefetched
 * and render the route again: a second after the first notice of a spell,
 * ten seconds at least after the last call began, notices meanwhile folded into it and putting
 * nothing off (`NOTICE_CALLS`). One call at a time: a notice that comes during
 * one is called for after it. Not for a root the page shows now, whose own stream sets it right; nor
 * while the document is not visible: once it is shown again, at once but for the ten seconds; nor
 * once the store is revoked, or of another build than the authority's. A call that fails is tried
 * again at the ten seconds, twice at most. A notice of a view the authority keeps no more (the
 * digest `''`) — told of each view its bounds let go of, routinely — raises its root's floor and
 * calls nothing: a call has every visible link prefetched again, each of which keeps a view the
 * bounds may let another go for, so that a page of more such links than the bounds hold would
 * call on and on. A copy of such a root is held back by its floor alone, at a round trip's cost,
 * until the authority keeps it again — a link prefetched again — and tells so, of the kept view's
 * digest: that notice sets the floor to it and calls nothing either, as it is no change, and the
 * copy that prefetch made shows.
 */

/**
 * When the page calls `forget`: a second after the first new notice, ten seconds at least after
 * the last call began, and a call that failed tried twice more.
 */
const NOTICE_CALLS = { debounceMs: 1000, floorMs: 10_000, retries: 2 } as const;

/** The floors of how many roots the page keeps. */
const NOTICE_LIMITS = { roots: 256 } as const;

/** What a notice says of the view that changed: its root's key for the session, and its digest. */
interface Told {
  readonly rootKey: string;
  /**
   * The view's digest: `''` where the authority keeps no view of the root any more — its bounds,
   * its unuse or its faults let it go, the root refused it, its user was expired.
   */
  readonly digest: string;
}

/**
 * A notice, as the page reads it: none of a view of a bare one; none of `changed` of an older
 * authority's, which said it not.
 */
interface Notice extends PageCount {
  readonly revision: number;
  readonly told: Told | undefined;
}

/**
 * The floor of a root a notice told of: the revision, and the digest a frame of it shows there —
 * `''` of a view the authority keeps no more, until a notice of the root says a digest.
 */
interface Floor {
  readonly revision: number;
  readonly digest: string;
  /**
   * The notice that raised it — its life and count — which a notice of the same revision replaces
   * only where it is later (`#replaces`): the streams of a page say the same count in no order.
   */
  readonly life: string;
  readonly seq: number;
  /** The page's count of notices read once the notice that raised it was (`Notices.heard`). */
  readonly told: number;
}

/** What a call of `forget` is made for: the roots told, and whether the page missed notices. */
interface Owed {
  readonly keys: readonly string[];
  readonly missed: boolean;
}

/** What the page tells its notices of itself, read as each call is due. */
export interface NoticeHost {
  /** The root keys the page shows now, whose own streams set them right. */
  readonly shown: () => ReadonlySet<string>;
  /** The compile's `forget` a root handed the page last; none of a build of a private cache. */
  readonly forget: () => (() => Promise<unknown>) | undefined;
  /** Whether nothing may be called: the store revoked, or of another build than the authority's. */
  readonly ended: () => boolean;
}

/** What a view that changed a notice names: of both its key and its digest, or neither. */
function toldOf(rootKey: unknown, digest: unknown): Told | undefined | null {
  if (rootKey === undefined && digest === undefined) {
    return undefined;
  }
  const key = textOf(rootKey, false);
  const shown = textOf(digest, true);
  return key === undefined || shown === undefined ? null : { digest: shown, rootKey: key };
}

/**
 * `value` as the count of the notices a page calls for that a notice says: none where it says none
 * — an older authority's, read as moved — and `null` of one that is no count.
 */
function changedOf(value: unknown): number | undefined | null {
  return value === undefined ? undefined : (countOf(value) ?? null);
}

/**
 * The notice an event's data parsed to —
 * `{ notice: { life, seq, changed?, revision, rootKey?, digest? } }` — and none of anything else: a
 * text past its bound, a number that is no safe integer, a key of no digest. A stream is the
 * application's route's, so what it says is checked, not trusted.
 */
function noticeOf(data: unknown): Notice | undefined {
  const notice = (data as { readonly notice?: unknown } | null | undefined)?.notice;
  if (typeof notice !== 'object' || notice === null) {
    return undefined;
  }
  const { changed, digest, life, revision, rootKey, seq } = notice as Partial<
    Record<string, unknown>
  >;
  const checked = { life: textOf(life, false), revision: countOf(revision), seq: countOf(seq) };
  const told = toldOf(rootKey, digest);
  const calls = changedOf(changed);
  if (
    told === null ||
    calls === null ||
    checked.life === undefined ||
    checked.revision === undefined ||
    checked.seq === undefined
  ) {
    return undefined;
  }
  return {
    changed: calls,
    life: checked.life,
    revision: checked.revision,
    seq: checked.seq,
    told,
  };
}

/** Whether `frame` is under `floor`: older, or of its revision and another digest. */
function under(frame: Pick<Frame, 'digest' | 'revision'>, floor: Floor): boolean {
  return (
    frame.revision < floor.revision ||
    (frame.revision === floor.revision && frame.digest !== floor.digest)
  );
}

/** Whether the document is shown: a page in the browser of no `document` is taken as one. */
function isVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

/**
 * A page's notices: the floors they raised, its count, and its calls of `forget`.
 *
 * Of the calls, it holds that no call begins sooner than ten seconds after the last one began, and
 * that at most one timer is armed at any time: every way a call comes due — a notice, the end of a
 * call one came due during, the document shown again, a call that failed — goes through `#arm`,
 * which arms the one timer for ten seconds at least after the last call began, and none while a
 * call that came due waits for the one under way to end; `#fire`, which that timer alone runs,
 * alone begins a call, and holds to the ten seconds itself.
 */
export class Notices {
  readonly #host: NoticeHost;
  /** The floor of each root told, by its key, the one told last last. */
  readonly #floors = new Map<string, Floor>();
  /** The floor of every root: what the page missed, and the floors let go of, said at the most. */
  #general = -Infinity;
  /** The page's count of notices read once the floor of every root was last raised. */
  #generalTold = 0;
  /** The notices the page has read, each counted as it is: what a catch-up notes as it asks. */
  #heard = 0;
  /** The newest count the page read, and the life of that count; none before the first. */
  #mark: PageCount | undefined;
  /** What the page's frames carry of the count: the mark's seed, and its streams' first counts. */
  readonly #counts = new FrameCounts();
  /** The roots told since the last call, which the next is made for. */
  readonly #owed = new Set<string>();
  /** Whether the page missed notices since the last call: a call is made for them all the same. */
  #missed = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** When the last call began, of `performance.now()`. */
  #started = -Infinity;
  #calling = false;
  /** Whether a call came due while one was under way: made as that one ends. */
  #due = false;
  /** The calls that failed in a row, of which `NOTICE_CALLS.retries` are tried again. */
  #failures = 0;
  /** What waits for the document to be shown, while a call that came due waits for it. */
  #shown: (() => void) | undefined;
  #disposed = false;

  constructor(host: NoticeHost) {
    this.#host = host;
  }

  /**
   * Whether `notice` replaces `floor`, of the same root: of a newer revision; or of the same, a
   * notice later than the one that raised it — a later count of its life, or of another life, the
   * page's now. Not the same notice another stream says, nor an earlier one read after it: which
   * stream's word comes first is no order of the authority's, and a bare notice of the count read
   * first moves the page's mark past a named one it has yet to read, which sets the floor all the
   * same.
   */
  #replaces(floor: Floor, notice: Notice): boolean {
    if (notice.revision !== floor.revision) {
      return notice.revision > floor.revision;
    }
    return floor.life === notice.life ? notice.seq > floor.seq : notice.life === this.#mark?.life;
  }

  /**
   * Raises the floor of the root `told` names, where `notice` replaces what holds (`#replaces`):
   * whether it did.
   */
  #raise(told: Told, notice: Notice): boolean {
    const before = this.#floors.get(told.rootKey);
    if (before !== undefined && !this.#replaces(before, notice)) {
      return false;
    }
    const { life, revision, seq } = notice;
    this.#floors.delete(told.rootKey);
    this.#floors.set(told.rootKey, { digest: told.digest, life, revision, seq, told: this.#heard });
    if (this.#floors.size > NOTICE_LIMITS.roots) {
      const [oldest] = this.#floors;
      if (oldest !== undefined) {
        this.#floors.delete(oldest[0]);
        this.#general = Math.max(this.#general, oldest[1].revision);
        this.#generalTold = Math.max(this.#generalTold, oldest[1].told);
      }
    }
    return true;
  }

  /** Raises the floor of every root to `revision`, of notices the page missed: whether it did. */
  #missedAt(revision: number): boolean {
    this.#missed = true;
    if (revision <= this.#general) {
      return false;
    }
    this.#general = revision;
    this.#generalTold = this.#heard;
    return true;
  }

  /**
   * Whether `notice` is past `mark` — the page's count, or the seed of its frames' before any — or
   * of another life: taken as the page's then; `mark` the page's otherwise.
   */
  #past(notice: Notice, mark: PageCount | undefined): boolean {
    const past = mark?.life !== notice.life || notice.seq > mark.seq;
    this.#mark = past ? { changed: notice.changed, life: notice.life, seq: notice.seq } : mark;
    return past;
  }

  /**
   * Arms the call's one timer, where none is armed, none waits for the document, and no call that
   * came due waits for the one under way — whose end arms it: a second on (`debounced`), or at
   * once, and ten seconds at least after the last call began.
   */
  #arm(debounced: boolean): void {
    if (
      this.#disposed ||
      this.#timer !== undefined ||
      this.#shown !== undefined ||
      (this.#calling && this.#due)
    ) {
      return;
    }
    const now = performance.now();
    const after = debounced ? NOTICE_CALLS.debounceMs : 0;
    const wait = Math.max(after, this.#started + NOTICE_CALLS.floorMs - now);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#fire();
    }, wait);
  }

  /** What the call is made for, of the roots the page does not show now; none where nothing is. */
  #take(): Owed | undefined {
    const shown = this.#host.shown();
    const keys: string[] = [];
    for (const key of this.#owed) {
      if (!shown.has(key)) {
        keys.push(key);
      }
    }
    const missed = this.#missed;
    this.#owed.clear();
    this.#missed = false;
    return !missed && keys.length === 0 ? undefined : { keys, missed };
  }

  /**
   * The timer rang, a call due: made now — ten seconds at least after the last began — or after
   * the one under way, or once the document is shown.
   */
  #fire(): void {
    if (this.#disposed) {
      return;
    }
    if (this.#calling) {
      this.#due = true;
      return;
    }
    if (performance.now() < this.#started + NOTICE_CALLS.floorMs) {
      this.#arm(false);
      return;
    }
    if (!isVisible()) {
      this.#waitShown();
      return;
    }
    const forget = this.#host.forget();
    const owed = this.#take();
    if (forget === undefined || owed === undefined || this.#host.ended()) {
      return;
    }
    void this.#call(forget, owed).catch(() => {
      // A call's failure is its own (`#failed`): nothing else rejects.
    });
  }

  /** Waits for the document to be shown, what is owed kept: then the call comes due at once. */
  #waitShown(): void {
    if (this.#shown !== undefined) {
      return;
    }
    const shown = (): void => {
      if (!isVisible()) {
        return;
      }
      document.removeEventListener('visibilitychange', shown);
      this.#shown = undefined;
      this.#arm(false);
    };
    this.#shown = shown;
    document.addEventListener('visibilitychange', shown);
  }

  /** Calls `forget` for `owed`; one that fails is owed again, at the ten seconds. */
  async #call(forget: () => Promise<unknown>, owed: Owed): Promise<void> {
    this.#calling = true;
    this.#started = performance.now();
    let failed = false;
    try {
      await forget();
      this.#failures = 0;
    } catch {
      failed = true;
    } finally {
      this.#calling = false;
    }
    if (failed) {
      this.#failed(owed);
    }
    if (this.#due) {
      this.#due = false;
      this.#arm(false);
    }
  }

  /** A call failed: what it was made for is owed again, but past `NOTICE_CALLS.retries` in a row. */
  #failed(owed: Owed): void {
    this.#failures += 1;
    if (this.#failures > NOTICE_CALLS.retries) {
      this.#failures = 0;
      return;
    }
    for (const key of owed.keys) {
      this.#owed.add(key);
    }
    this.#missed ||= owed.missed;
    this.#arm(false);
  }

  /**
   * Arms what `notice`, past the page's count `before`, has the page call, as `reading` says
   * (`readingOf`): of a change it missed — another life, a `changed` moved past a gap or by no
   * change of the notice's own — the floor of every root, and the call; of its own root's change,
   * the call owed for that root; of what calls nothing — `changed` unmoved, the page's first count —
   * nothing. Of a notice that says no `changed`, an older authority's, as before the counts said it:
   * a bare one past the page's count, or one of another life, as missed; a named one of a root
   * whose floor is `''` — a root kept again — or of the digest `''` as nothing. Whether it raised
   * the floor of every root.
   */
  #called(
    reading: Reading,
    notice: Notice,
    before: PageCount | undefined,
    was: string | undefined,
  ): boolean {
    const { told } = notice;
    if (reading === 'quiet') return false;
    const legacyMiss =
      reading === 'legacy' &&
      before !== undefined &&
      (told === undefined || before.life !== notice.life);
    if (reading === 'missed' || legacyMiss) {
      const missed = this.#missedAt(notice.revision);
      this.#arm(true);
      return missed;
    }
    if (told === undefined || told.digest === '' || (reading === 'legacy' && was === '')) {
      // The page's first count, only taken; a view the authority keeps no more — let go of by its
      // bounds, its unuse, its faults, a refusal — which its floor alone holds back: a call would
      // have every visible link prefetched again, each keeping a view the bounds may let go of
      // another for, and tell of it, on and on; or, said no `changed`, such a root kept again, of a
      // link prefetched again, whose copy that prefetch made shows now: no change.
      return false;
    }
    this.#owed.add(told.rootKey);
    this.#arm(true);
    return false;
  }

  /**
   * Reads what a stream said as `notice` (`data`, parsed): the floor of the root it names raised;
   * and, where it is new — past the page's count, or of another life — what it has the page call
   * (`#called`). Where it stands in for notices the page never read — past the page's first, or
   * past the count its frames seeded before any, a bare one, one past a gap, or one of another
   * life — what the page holds from before it is unread (`FrameCounts.unread`). Whether it changed
   * a floor, of its root or of every root — past the page's count or not, as the streams say their
   * notices in no order — or made what the page holds unread, which the answers of catch-ups under
   * it are let go of by (`Page.noticed`).
   */
  noticed(data: unknown): boolean {
    const notice = noticeOf(data);
    if (notice === undefined || this.#disposed) {
      return false;
    }
    this.#heard += 1;
    // Before any stream said a count, the frames the page was given seed it.
    const before = this.#mark ?? this.#counts.seed;
    const past = this.#past(notice, before);
    const { told } = notice;
    const reading = readingOf(before, notice, told?.digest);
    // Past the page's count, a bare notice, one past a gap, or one of another life stands in for
    // notices the page never read.
    const missing =
      past &&
      before !== undefined &&
      (told === undefined || before.life !== notice.life || notice.seq > before.seq + 1);
    const unread = this.#counts.said(notice.life, notice.seq, missing, this.#heard);
    const was = told === undefined ? undefined : this.#floors.get(told.rootKey)?.digest;
    const raised = told !== undefined && this.#raise(told, notice);
    const general = past && this.#called(reading, notice, before, was);
    return raised || general || unread;
  }

  /**
   * The page shows another session: the count of its user is not the last one's — a notice of it is
   * read anew, of the frames of it the page is given and the first its streams say — and nothing is
   * owed of the last one's.
   */
  switched(): void {
    this.#mark = undefined;
    this.#counts.reset();
    this.#owed.clear();
    this.#missed = false;
  }

  /** The page was given `frame`: the count it carries seeds the mark, while no stream said one. */
  given(frame: Pick<Frame, 'count'>): void {
    this.#counts.given(frame);
  }

  /** The revision under which a frame of `rootKey` is outdated: told of it, or of every root. */
  floor(rootKey: string): number {
    return Math.max(this.#floors.get(rootKey)?.revision ?? -Infinity, this.#general);
  }

  /**
   * Whether `frame` is a copy from before a change a notice told of: under the revision told of its
   * root, or of that revision and another digest, or under the floor of every root; or made before
   * notices the page never read, of a count under the first its streams said (`FrameCounts.unread`).
   */
  outdated(frame: Pick<Frame, 'count' | 'digest' | 'revision' | 'rootKey'>): boolean {
    if (frame.revision < this.#general) {
      return true;
    }
    const floor = this.#floors.get(frame.rootKey);
    return (floor !== undefined && under(frame, floor)) || this.#counts.unread(frame);
  }

  /** The notices the page has read: what a catch-up notes as it asks, for `stale`. */
  get heard(): number {
    return this.#heard;
  }

  /**
   * Whether `frame`, what a catch-up asked once the page had read `asked` notices answered, may be
   * of before a notice read since: under a floor told after it was asked — that of its root, or of
   * every root — or made before notices a stream said since the page never read
   * (`FrameCounts.unreadSince`): an answer of a count at or past them is not, so that what is asked
   * again settles. Of a floor of `''`, every answer of its revision or under it is, as no digest is
   * that floor's. It settles nothing: a catch-up is a render of the view the page shows, of which
   * the authority keeps nothing, so a floor of `''` stays so until a notice of the root says a
   * digest.
   */
  stale(frame: Pick<Frame, 'count' | 'digest' | 'revision' | 'rootKey'>, asked: number): boolean {
    if (this.#generalTold > asked && frame.revision < this.#general) {
      return true;
    }
    const floor = this.#floors.get(frame.rootKey);
    return (
      (floor !== undefined && floor.told > asked && under(frame, floor)) ||
      this.#counts.unreadSince(frame, asked)
    );
  }

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#shown !== undefined) {
      document.removeEventListener('visibilitychange', this.#shown);
      this.#shown = undefined;
    }
  }
}
