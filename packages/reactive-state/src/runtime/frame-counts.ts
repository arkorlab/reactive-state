import type { Frame, NoticeCount } from '../program.ts';

/**
 * What a page reads of its user's count of notices beside what its streams say (`notices.ts`): the
 * count the frames it was given carry (`Frame.count`), each as of its making — of every notice
 * (`seq`), and of those a page calls `forget` for (`changed`): a view whose digest or status
 * changed, not one the authority let go of (`''`), nor one it kept again after it.
 *
 * Before any stream of the page said a count, the frames it is given seed its mark: the lowest
 * count of them, as the oldest of what the page holds decides what it may have missed — of frames
 * of two lives, a mark of no life, which any count a stream says is past. A stream's first count
 * says what the page missed between the making of what it holds and the opening of its first
 * stream: of another life, anything; past the seed's `changed`, a notice it would have called for;
 * past its `seq` alone, notices it would have called for none of; the same count, none. A frame of
 * no count seeds nothing: the page reads its first stream's count as before, only taken.
 *
 * Once a stream said a count, the page remembers, of each life of the count, the count from which
 * on it read every notice (`#from`): the first its streams said, and past it the count of a bare
 * notice, or a named one past a gap, that stands in for notices the page never read. A frame of a
 * count under it, or of a life no stream of the page said, was made before notices the page never
 * read, and is outdated (`unread`) — a copy a link's prefetch made before the page's first stream
 * opened, or before notices a slow stream dropped, of the deployment's cache or the browser's: held
 * back as a copy under a raised floor is, and the root rendered again first. So is what a catch-up
 * answered under a count said after it was asked (`unreadSince`), which a root it shows asks for
 * again as it is shown, as of a floor raised since.
 */

/** The bounds of what a page reads of a count: the lives it remembers, the longest text it takes. */
const COUNT_LIMITS = { lives: 16, text: 128 } as const;

/** A life no stream says (`textOf` takes none empty): the mark of frames of two lives. */
const NO_LIFE = '';

/**
 * A count as the page holds it: of `changed` none where a notice said none — an older authority's —
 * which is judged as before the counts said it (`readingOf`).
 */
export interface PageCount {
  readonly life: string;
  readonly seq: number;
  readonly changed: number | undefined;
}

/** `value` as a text of a notice: at most `COUNT_LIMITS.text` long, and empty only where `empty`. */
export function textOf(value: unknown, empty: boolean): string | undefined {
  return typeof value === 'string' && value.length <= COUNT_LIMITS.text && (empty || value !== '')
    ? value
    : undefined;
}

/** `value` as a count or a revision of a notice: a safe integer, none under none. */
export function countOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/**
 * What a notice past the page's count says of what the page calls for (`Notices.noticed`):
 * - `legacy`: the page has no count yet, or the notice or the page's count says no `changed` — an
 *   older authority's: read as before the counts said it, a root's `''` floor deciding;
 * - `missed`: of another life; or `changed` moved otherwise than by the notice's own change — a
 *   bare one, a named one past a gap, one of no view (`''`) or of a root kept again, as streams say
 *   their notices in no order: a change of a root the page cannot name was skipped;
 * - `own`: named, of a digest, one past the page's count and one past its `changed` — the change of
 *   its own root, whatever that root's floor was;
 * - `quiet`: `changed` not moved — views let go of, roots kept again, which a page calls nothing
 *   for, read or missed.
 */
export type Reading = 'legacy' | 'missed' | 'own' | 'quiet';

/** What `notice`, of the digest `digest` where it is named, says past the page's count `before`. */
export function readingOf(
  before: PageCount | undefined,
  notice: PageCount,
  digest: string | undefined,
): Reading {
  if (before === undefined) return 'legacy';
  if (before.life !== notice.life) return 'missed';
  if (before.changed === undefined || notice.changed === undefined) return 'legacy';
  if (notice.changed <= before.changed) return 'quiet';
  const own =
    digest !== undefined &&
    digest !== '' &&
    notice.seq === before.seq + 1 &&
    notice.changed === before.changed + 1;
  return own ? 'own' : 'missed';
}

/**
 * Of a life a stream of the page said: the count from which on the page read every notice of it,
 * and the page's count of notices read once it was said (`Notices.heard`).
 */
interface Read {
  readonly from: number;
  readonly told: number;
}

/**
 * The count `frame` carries, where it is well formed — a life not empty and of 128 characters at
 * most, both counts safe integers of none or more — and none otherwise, one of no `changed` too:
 * a frame is the application's server's render, so what it carries is checked, not trusted; and a
 * frame of no count leaves the page as it was before frames carried one.
 */
function carriedBy(frame: Pick<Frame, 'count'>): NoticeCount | undefined {
  const carried = frame.count as unknown;
  if (typeof carried !== 'object' || carried === null) return undefined;
  const { changed, life, seq } = carried as Partial<Record<string, unknown>>;
  const checked = { changed: countOf(changed), life: textOf(life, false), seq: countOf(seq) };
  return checked.life === undefined || checked.seq === undefined || checked.changed === undefined
    ? undefined
    : { changed: checked.changed, life: checked.life, seq: checked.seq };
}

/** What a page reads of the counts its frames carry: its seed, and what its streams said of each. */
export class FrameCounts {
  /** The lowest count of the frames given before any stream said one; of no life, of two lives. */
  #seed: NoticeCount | undefined;
  /** Of each life its streams said, the count from which on the page read every notice (`Read`). */
  readonly #from = new Map<string, Read>();

  /** The mark a stream's first count is read against: the seed, while no stream said a count. */
  get seed(): NoticeCount | undefined {
    return this.#from.size === 0 ? this.#seed : undefined;
  }

  /** The page was given `frame`: its count seeds the mark, while no stream said one. */
  given(frame: Pick<Frame, 'count'>): void {
    const count = this.#from.size === 0 ? carriedBy(frame) : undefined;
    if (count === undefined) return;
    const seed = this.#seed;
    if (seed === undefined || (seed.life === count.life && count.seq < seed.seq)) {
      this.#seed = count;
    } else if (seed.life !== count.life) {
      this.#seed = { changed: 0, life: NO_LIFE, seq: 0 };
    }
  }

  /**
   * A stream said the count `seq` of `life`, the page having read `heard` notices with it: from it
   * on, the page reads every notice of a life it said none of before; and where it stands in for
   * notices the page never read (`missing`), from it on of its life, past what the page read from
   * before. Whether it moved that, of a notice that stands in for some: what the page held from
   * before it is unread since (`unreadSince`).
   */
  said(life: string, seq: number, missing: boolean, heard: number): boolean {
    const read = this.#from.get(life);
    if (read !== undefined && !(missing && seq > read.from)) return false;
    if (read === undefined && this.#from.size >= COUNT_LIMITS.lives) {
      const [oldest] = this.#from.keys();
      if (oldest !== undefined) this.#from.delete(oldest);
    }
    this.#from.set(life, { from: seq, told: heard });
    return missing;
  }

  /**
   * Whether `frame` was made before notices the page never read: of a count under the one from
   * which on it read every notice of its life, or of a life none of its streams said, once one said
   * a count. None of a frame of no count, nor before any stream said one.
   */
  unread(frame: Pick<Frame, 'count'>): boolean {
    if (this.#from.size === 0) return false;
    const count = carriedBy(frame);
    if (count === undefined) return false;
    const read = this.#from.get(count.life);
    return read === undefined || count.seq < read.from;
  }

  /**
   * Whether `frame`, what a catch-up asked once the page had read `asked` notices answered, was made
   * before notices the page never read, of a count it said since: under the count from which on the
   * page read every notice of its life, said after `asked` — the first of the life, or a bare
   * notice in place of some dropped. Nothing of a life none of its streams said, which no time
   * places.
   */
  unreadSince(frame: Pick<Frame, 'count'>, asked: number): boolean {
    const count = carriedBy(frame);
    const read = count === undefined ? undefined : this.#from.get(count.life);
    return read !== undefined && count !== undefined && read.told > asked && count.seq < read.from;
  }

  /** The page shows another session: its user's count is read anew, of its frames first. */
  reset(): void {
    this.#seed = undefined;
    this.#from.clear();
  }
}
