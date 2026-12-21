import { afterEach, beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from 'vitest';

import type { Frame } from '../src/program.ts';
import { Page } from '../src/runtime/page.ts';
import { type Deferred, deferred, frameAt } from './support/page.ts';

/**
 * What a page does with the notices its event streams say of its user's views that changed
 * (`event: notice`): it raises the floor of each root told — a frame of it under the revision told,
 * or of that revision and another digest, is outdated, and shows nothing at once — and calls the
 * compile's `forget` Server Function, which expires the session's kept roots and has Next.js let go
 * of what the browser prefetched: a second after the first new notice, ten seconds at least after
 * the last call began, one at a time, for a visible document alone, and for no root the page shows
 * now, which its own stream sets right. A bare notice past the page's count, or of another life of
 * the authority, says the page missed some: the floor of every root rises to its revision, and the
 * page calls all the same.
 */

const LIFE = 'life-one';
const SESSION = 'session:alice';

/** A document whose visibility the test sets, as the browser's says it. */
class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';

  /** The tab hidden or shown, as `visibilitychange` says it. */
  set(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

/** A notice of a view of `rootKey` that changed, as a stream's data says it. */
function named(seq: number, revision: number, rootKey: string, digest: string): unknown {
  return { notice: { digest, life: LIFE, revision, rootKey, seq } };
}

/** A notice of `root:b` as `named` says it, of the life `life`. */
function namedOfLife(life: string): unknown {
  return { notice: { digest: 'digest:b', life, revision: 5, rootKey: 'root:b', seq: 2 } };
}

/** A bare notice: the user's count, as a stream says it as it opens or in place of dropped ones. */
function bare(seq: number, revision: number, life = LIFE): unknown {
  return { notice: { life, revision, seq } };
}

/**
 * A bare notice of both counts, as a stream of this build says it: of every notice (`seq`), and of
 * those a page calls for (`changed`).
 */
function counts(seq: number, changed: number, revision: number, life = LIFE): unknown {
  return { notice: { changed, life, revision, seq } };
}

/** The notice of `root:b`, of `digest:b` at revision 13 and the count 4, `changed` of them. */
function namedOfB(changed: number): unknown {
  return {
    notice: { changed, digest: 'digest:b', life: LIFE, revision: 13, rootKey: 'root:b', seq: 4 },
  };
}

/** A notice of `rootKey`'s view at `revision`, of `digest`, of the counts `seq` and `changed`. */
function namedOf(
  rootKey: string,
  [seq, changed]: readonly [number, number],
  revision: number,
  digest: string,
): unknown {
  return { notice: { changed, digest, life: LIFE, revision, rootKey, seq } };
}

/** A frame of `rootKey` at `revision`, of `digest`. */
function frameOf(rootKey: string, revision: number, digest: string): Frame {
  return { ...frameAt(revision, {}, { rootKey }), digest };
}

/**
 * `frame`, of the user's count `seq` of `life`, `changed` of them notices a page calls for, as the
 * authority answers one (`Frame.count`).
 */
function counted(frame: Frame, seq: number, changed: number, life = LIFE): Frame {
  return { ...frame, count: { changed, life, seq } };
}

/** A page, let go of when the test ends. */
function opened(): Page {
  const page = new Page();
  onTestFinished(() => {
    page.dispose();
  });
  return page;
}

/** Shows `rootKey` on `page` at `revision`, as a root `root` of it attaches, handing `forget`. */
function show(page: Page, root: string, frame: Frame, forget?: () => Promise<unknown>): void {
  page.attach(root, {
    force: vi.fn(),
    frame,
    ...(forget !== undefined && { forget }),
    refresh: vi.fn(),
    session: SESSION,
    want: vi.fn(),
  });
}

/** A call of `forget` that is answered at once. */
async function answered(): Promise<void> {
  await Promise.resolve();
}

/**
 * A `forget` whose calls each take what `takes` says of the call's index, of the fake clock, and
 * the starts of its calls, from the test's start.
 */
function timed(takes: (call: number) => number): {
  readonly forget: Mock<() => Promise<unknown>>;
  readonly starts: number[];
} {
  const started = performance.now();
  const starts: number[] = [];
  const forget = vi.fn(async () => {
    const index = starts.length;
    starts.push(performance.now() - started);
    await new Promise((resolve) => {
      setTimeout(resolve, takes(index));
    });
  });
  return { forget, starts };
}

/** The gaps between `starts`, in order. */
function gapsOf(starts: readonly number[]): number[] {
  return starts.slice(1).map((start, index) => start - (starts[index] ?? 0));
}

/** Lets the timers and the page's microtasks run for `ms`. */
async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/**
 * A page that shows `root:shown` at revision 4, of a build whose roots the deployment's cache keeps
 * (`forget`), and whose streams said the user's count as they opened (`seq` 1).
 */
function following(forget: Mock<() => Promise<unknown>> = vi.fn(answered)): {
  readonly page: Page;
  readonly forget: Mock<() => Promise<unknown>>;
} {
  const page = opened();
  show(page, 'shown', frameAt(4, {}, { rootKey: 'root:shown' }), forget);
  page.noticed(bare(1, 4), SESSION);
  return { forget, page };
}

/**
 * The page shows `root:shown` at revision 10, its frame of the counts `seq` and `changed`, no stream
 * open.
 */
function seeded(seq: number, changed: number): ReturnType<typeof following> {
  const forget = vi.fn(answered);
  const page = opened();
  show(page, 'shown', counted(frameAt(10, {}, { rootKey: 'root:shown' }), seq, changed), forget);
  return { forget, page };
}

/** A copy of `root:b` a link's prefetch carried, at `revision`, of the count `seq` of `life`. */
function copy(seq: number, life = LIFE, revision = 12): Frame {
  return counted(frameOf('root:b', revision, 'digest:b'), seq, 0, life);
}

/**
 * The page, its counts read from 3 of 1, and a catch-up of `root:b` answered at the count 3 —
 * of its revision 12 and its old digest — that the page noted as it showed it.
 */
async function answeredBeforeTheDrop(): Promise<{
  readonly page: Page;
  readonly answer: Frame;
}> {
  const { page } = seeded(3, 1);
  page.noticed(counts(3, 1, 12), SESSION);
  const answer = counted(frameOf('root:b', 12, 'digest:old'), 3, 1);
  const asked = page.heard;
  await page.catchUp(
    'root:b@12',
    () => Promise.resolve(answer),
    (each) => each,
  );
  page.caughtUpAt(answer, asked);
  return { answer, page };
}

describe('a page’s notices', () => {
  let visible: FakeDocument;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    visible = new FakeDocument();
    vi.stubGlobal('document', visible);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe('the floor a notice raises', () => {
    it('raises the carried floor of the root told, and of no other', () => {
      const page = opened();
      show(page, 'a', frameAt(4, {}, { rootKey: 'root:a' }));
      page.noticed(bare(1, 3), SESSION);
      page.noticed(named(2, 9, 'root:b', 'digest:b'), SESSION);

      expect(page.carriedFloor('root:b')).toBe(9);
      expect(page.carriedFloor('root:a')).toBe(4);
      expect(page.carriedFloor('root:c')).toBe(-Infinity);
      // Notices tell the page nothing newer of the roots it shows.
      expect(page.newest).toBe(4);
    });

    it('outdates a frame older than told, or of its revision and another digest', () => {
      const page = opened();
      show(page, 'a', frameAt(1, {}, { rootKey: 'root:a' }));
      page.noticed(named(1, 9, 'root:b', 'digest:b'), SESSION);

      expect(page.outdated(frameOf('root:b', 8, 'digest:b'))).toBe(true);
      expect(page.outdated(frameOf('root:b', 9, 'digest:old'))).toBe(true);
      expect(page.outdated(frameOf('root:b', 9, 'digest:b'))).toBe(false);
      expect(page.outdated(frameOf('root:b', 10, 'digest:newer'))).toBe(false);
      expect(page.outdated(frameOf('root:c', 1, 'digest:c'))).toBe(false);
    });

    it('refuses a kept render the notice outdated', () => {
      const page = opened();
      show(page, 'a', frameAt(1, {}, { rootKey: 'root:a' }));
      const shown = frameOf('root:b', 9, 'digest:before');
      page.keep('b', { children: 'before', frame: shown, session: SESSION });

      expect(page.kept('root:b')?.frame).toBe(shown);

      page.noticed(named(1, 9, 'root:b', 'digest:after'), SESSION);

      expect(page.kept('root:b')).toBeUndefined();
    });

    it('keeps 256 roots’ floors, one let go of joining the floor of every root', () => {
      const page = opened();
      show(page, 'a', frameAt(1, {}, { rootKey: 'root:a' }));
      page.noticed(named(1, 40, 'root:first', 'digest:first'), SESSION);
      for (let each = 0; each < 256; each += 1) {
        page.noticed(named(each + 2, 1, `root:${String(each)}`, 'digest'), SESSION);
      }

      expect(page.carriedFloor('root:never')).toBe(40);
      expect(page.outdated(frameOf('root:never', 39, 'digest:never'))).toBe(true);
      expect(page.outdated(frameOf('root:never', 40, 'digest:never'))).toBe(false);
    });

    it('asks anew for a catch-up answered before it that no root took', async () => {
      const { page } = following();
      const before = vi.fn<() => Promise<string>>().mockResolvedValue('as it was');
      await page.catchUp('subscription:b@6', before);
      page.noticed(named(2, 7, 'root:b', 'digest:b'), SESSION);
      const after = vi.fn<() => Promise<string>>().mockResolvedValue('as it is');

      await expect(page.catchUp('subscription:b@6', after)).resolves.toBe('as it is');
      expect(after).toHaveBeenCalledTimes(1);
    });
  });

  describe('when a notice has the page call forget', () => {
    it('calls once for three notices within a second, a second after the first', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 5, 'root:b', 'digest:b'), SESSION);
      await advance(300);
      page.noticed(named(3, 6, 'root:c', 'digest:c'), SESSION);
      await advance(300);
      page.noticed(named(4, 7, 'root:d', 'digest:d'), SESSION);
      await advance(399);

      expect(forget).not.toHaveBeenCalled();

      await advance(1);

      expect(forget).toHaveBeenCalledExactlyOnceWith();

      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('calls at 1, 11 and 21 s of a notice each second, ten seconds at least apart', async () => {
      const started = performance.now();
      const calls: number[] = [];
      const { page } = following(
        vi.fn(async () => {
          calls.push(performance.now() - started);
          await answered();
        }),
      );
      for (let second = 0; second < 30; second += 1) {
        page.noticed(named(second + 2, second + 5, `root:${String(second)}`, 'digest'), SESSION);
        await advance(1000);
      }

      expect(calls).toStrictEqual([1000, 11_000, 21_000]);

      await advance(1000);

      expect(calls).toStrictEqual([1000, 11_000, 21_000, 31_000]);
    });

    it('begins no call within ten seconds of the last, of a call longer than them', async () => {
      // A sequence: the first call takes 11.5 s, notices come during it and after it.
      const { forget, starts } = timed((call) => (call === 0 ? 11_500 : 2000));
      const { page } = following(forget);
      for (let half = 0; half < 60; half += 1) {
        page.noticed(named(half + 2, half + 5, `root:${String(half)}`, 'digest'), SESSION);
        await advance(500);
      }
      await advance(30_000);

      // The second as the first ends — a timer of no wait, which the clock counts a millisecond.
      expect(starts[0]).toBe(1000);
      expect(starts[1]).toBeGreaterThanOrEqual(12_500);
      expect(starts[1]).toBeLessThanOrEqual(12_501);
      expect(gapsOf(starts).every((gap) => gap >= 10_000)).toBe(true);
    });

    it('calls once after a call of 25 s with notices all through it', async () => {
      const { forget, starts } = timed((call) => (call === 0 ? 25_000 : 0));
      const { page } = following(forget);
      for (let second = 0; second < 30; second += 1) {
        page.noticed(named(second + 2, second + 5, `root:${String(second)}`, 'digest'), SESSION);
        await advance(1000);
      }

      // Ended at 26 s: one call then, and the next ten seconds after it.
      expect(starts).toHaveLength(2);
      expect(starts[1]).toBeGreaterThanOrEqual(26_000);
      expect(starts[1]).toBeLessThanOrEqual(26_001);

      await advance(10_000);

      expect(starts).toHaveLength(3);
      expect(gapsOf(starts).every((gap) => gap >= 10_000)).toBe(true);
    });

    it('waits out the ten seconds of a tab shown 3 s after a call began', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 5, 'root:b', 'digest:b'), SESSION);
      await advance(1000);
      visible.set('hidden');
      page.noticed(named(3, 6, 'root:c', 'digest:c'), SESSION);
      // The call began at 1 s; the tab is shown at 4 s.
      await advance(3000);
      visible.set('visible');
      await advance(6999);

      expect(forget).toHaveBeenCalledTimes(1);

      await advance(1);

      expect(forget).toHaveBeenCalledTimes(2);
    });

    it('calls once more after a call under way, for a notice that came during it', async () => {
      const calls: Deferred<undefined>[] = [];
      const forget = vi.fn<() => Promise<unknown>>(async () => {
        const call = deferred<undefined>();
        calls.push(call);
        return call.promise;
      });
      const { page } = following(forget);
      page.noticed(named(2, 5, 'root:b', 'digest:b'), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);

      page.noticed(named(3, 6, 'root:c', 'digest:c'), SESSION);
      await advance(14_000);

      // One at a time: the call under way still is.
      expect(forget).toHaveBeenCalledTimes(1);

      calls[0]?.resolve(undefined);
      await advance(0);

      expect(forget).toHaveBeenCalledTimes(2);

      calls[1]?.resolve(undefined);
      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(2);
    });

    it('calls nothing while the tab is hidden, and once as it is shown', async () => {
      const { forget, page } = following();
      visible.set('hidden');
      page.noticed(named(2, 5, 'root:b', 'digest:b'), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      // Its floors rise all the same.
      expect(page.carriedFloor('root:b')).toBe(5);

      visible.set('visible');
      await advance(0);

      expect(forget).toHaveBeenCalledTimes(1);

      visible.set('hidden');
      visible.set('visible');
      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('calls a tab hidden as its call was due once it is shown, at once', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 5, 'root:b', 'digest:b'), SESSION);
      await advance(1000);
      visible.set('hidden');
      page.noticed(named(3, 6, 'root:c', 'digest:c'), SESSION);
      // Due at 11 s, the floor of the call at 1 s.
      await advance(14_000);

      expect(forget).toHaveBeenCalledTimes(1);

      visible.set('visible');
      await advance(0);

      expect(forget).toHaveBeenCalledTimes(2);
    });

    it('calls nothing for a root it shows now, whose floor rises all the same', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 9, 'root:shown', 'digest:shown'), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:shown')).toBe(9);

      page.noticed(named(3, 10, 'root:shown', 'digest:shown:10'), SESSION);
      page.noticed(named(4, 10, 'root:other', 'digest:other'), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('calls once for the same notice of three streams', async () => {
      const { forget, page } = following();
      for (let stream = 0; stream < 3; stream += 1) {
        page.noticed(named(2, 5, 'root:b', 'digest:b'), SESSION);
      }
      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
    });
  });

  describe('a notice of a view the authority keeps no more', () => {
    it('raises its root’s floor, and arms no call', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 9, 'root:b', ''), SESSION);

      expect(page.carriedFloor('root:b')).toBe(9);
      expect(page.outdated(frameOf('root:b', 9, 'digest:b'))).toBe(true);
      expect(page.outdated(frameOf('root:b', 10, 'digest:b'))).toBe(false);
      expect(vi.getTimerCount()).toBe(0);

      await advance(11_000);

      expect(forget).not.toHaveBeenCalled();

      visible.set('hidden');
      page.noticed(named(3, 10, 'root:c', ''), SESSION);
      visible.set('visible');
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
    });

    it('is called for once beside a notice of a view kept, in the same second', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 9, 'root:b', ''), SESSION);
      await advance(500);
      page.noticed(named(3, 10, 'root:c', 'digest:c'), SESSION);
      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
      expect(page.carriedFloor('root:b')).toBe(9);
    });
  });

  describe('a bare notice', () => {
    it('past the page’s count says some were missed: a call, and every root’s floor', async () => {
      const { forget, page } = following();
      page.noticed(bare(4, 12), SESSION);

      expect(page.carriedFloor('root:never')).toBe(12);
      expect(page.outdated(frameOf('root:never', 11, 'digest'))).toBe(true);
      // Strict: a change of 12 no commit made is not held back.
      expect(page.outdated(frameOf('root:never', 12, 'digest'))).toBe(false);

      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('of another life of the count says the same', async () => {
      const { forget, page } = following();
      page.noticed(bare(0, 15, 'life-two'), SESSION);

      expect(page.carriedFloor('root:never')).toBe(15);

      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('is matched by a notice of a view of another life, its root’s floor raised too', async () => {
      const { forget, page } = following();
      // Its root's floor and every root's, at once; one call; and its life the page's from then on.
      page.noticed(
        {
          notice: { digest: 'digest:b', life: 'life-two', revision: 15, rootKey: 'root:b', seq: 1 },
        },
        SESSION,
      );

      expect(page.outdated(frameOf('root:b', 15, 'digest:old'))).toBe(true);
      expect(page.carriedFloor('root:never')).toBe(15);
      expect(page.outdated(frameOf('root:never', 14, 'digest'))).toBe(true);

      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);

      page.noticed(
        {
          notice: { digest: 'digest:b', life: 'life-two', revision: 15, rootKey: 'root:b', seq: 1 },
        },
        SESSION,
      );
      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);

      page.noticed(
        {
          notice: { digest: 'digest:c', life: 'life-two', revision: 16, rootKey: 'root:c', seq: 2 },
        },
        SESSION,
      );
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(2);
    });

    it('is adopted as the page’s first, and is nothing at the page’s count', async () => {
      const forget = vi.fn(answered);
      const page = opened();
      show(page, 'shown', frameAt(4, {}, { rootKey: 'root:shown' }), forget);
      page.noticed(bare(7, 20), SESSION);
      page.noticed(bare(7, 21), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(-Infinity);
    });
  });

  describe('which notice a root’s floor is of', () => {
    it('is the named one of a count a bare notice of another stream said first', () => {
      const { page } = following();
      page.noticed(named(3, 9, 'root:b', 'digest:one'), SESSION);
      // One stream was not reading: it says the count bare; the other says the notice named.
      page.noticed(bare(5, 9), SESSION);
      page.noticed(named(5, 9, 'root:b', 'digest:two'), SESSION);

      expect(page.outdated(frameOf('root:b', 9, 'digest:two'))).toBe(false);
      expect(page.outdated(frameOf('root:b', 9, 'digest:one'))).toBe(true);
    });

    it('is not moved by the same notice read again, which arms nothing more', async () => {
      const { forget, page } = following();
      page.noticed(named(5, 9, 'root:b', 'digest:two'), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);

      page.noticed(named(5, 9, 'root:b', 'digest:two'), SESSION);

      expect(vi.getTimerCount()).toBe(0);
      expect(page.outdated(frameOf('root:b', 9, 'digest:two'))).toBe(false);

      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('is not put back by an earlier notice read after it', () => {
      const { page } = following();
      page.noticed(named(5, 9, 'root:b', 'digest:two'), SESSION);
      page.noticed(named(4, 9, 'root:b', 'digest:earlier'), SESSION);

      expect(page.outdated(frameOf('root:b', 9, 'digest:two'))).toBe(false);
      expect(page.outdated(frameOf('root:b', 9, 'digest:earlier'))).toBe(true);
    });

    it('is replaced by a notice of another life, the page’s now', () => {
      const { page } = following();
      page.noticed(named(5, 9, 'root:b', 'digest:two'), SESSION);
      page.noticed(
        {
          notice: {
            digest: 'digest:new',
            life: 'life-two',
            revision: 9,
            rootKey: 'root:b',
            seq: 1,
          },
        },
        SESSION,
      );

      expect(page.outdated(frameOf('root:b', 9, 'digest:new'))).toBe(false);
      expect(page.outdated(frameOf('root:b', 9, 'digest:two'))).toBe(true);
    });

    it('is of no view where a bare notice said its count first, and kept again calls nothing', async () => {
      const { forget, page } = following();
      page.noticed(named(3, 9, 'root:b', 'digest:one'), SESSION);
      page.noticed(bare(5, 9), SESSION);
      page.noticed(named(5, 9, 'root:b', ''), SESSION);

      expect(page.outdated(frameOf('root:b', 9, 'digest:one'))).toBe(true);

      // The call the bare notice's miss owed.
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);

      page.noticed(named(6, 9, 'root:b', 'digest:kept'), SESSION);

      expect(page.outdated(frameOf('root:b', 9, 'digest:kept'))).toBe(false);
      expect(vi.getTimerCount()).toBe(0);

      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
    });
  });

  describe('a root kept again after a notice of it of no view', () => {
    it('is told by a notice of its digest, which sets its floor and calls nothing', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 9, 'root:b', ''), SESSION);
      page.noticed(named(3, 9, 'root:b', 'digest:kept'), SESSION);

      expect(page.outdated(frameOf('root:b', 9, 'digest:kept'))).toBe(false);
      expect(page.outdated(frameOf('root:b', 9, 'digest:other'))).toBe(true);
      expect(page.outdated(frameOf('root:b', 8, 'digest:kept'))).toBe(true);
      expect(page.carriedFloor('root:b')).toBe(9);
      expect(vi.getTimerCount()).toBe(0);

      await advance(1000);

      expect(forget).not.toHaveBeenCalled();

      await advance(10_000);

      expect(forget).not.toHaveBeenCalled();
    });

    it('is no notice of a root whose floor says a digest, which calls as any', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 9, 'root:b', 'digest:first'), SESSION);
      await advance(1000);
      page.noticed(named(3, 10, 'root:b', 'digest:second'), SESSION);
      await advance(10_000);

      expect(forget).toHaveBeenCalledTimes(2);
    });
  });

  describe('what a catch-up’s answer tells the floor', () => {
    it('settles nothing of a root kept no more, though asked after the notice', () => {
      const { page } = following();
      page.noticed(named(2, 9, 'root:b', ''), SESSION);
      const asked = page.heard;

      // Shown, as made after the notice; but no view of it is kept, and nothing is told of it.
      expect(page.staleAnswer(frameOf('root:b', 9, 'digest:now'), asked)).toBe(false);
      expect(page.outdated(frameOf('root:b', 9, 'digest:now'))).toBe(true);
    });

    it('is stale of a root kept no more where asked before the notice', () => {
      const { page } = following();
      const asked = page.heard;
      page.noticed(named(2, 9, 'root:b', ''), SESSION);

      expect(page.staleAnswer(frameOf('root:b', 9, 'digest:any'), asked)).toBe(true);
      expect(page.staleAnswer(frameOf('root:b', 10, 'digest:any'), asked)).toBe(false);
    });

    it('is stale of a floor told after it was asked, and of none told before', () => {
      const { page } = following();
      const before = page.heard;
      page.noticed(named(2, 9, 'root:b', 'digest:b'), SESSION);
      const after = page.heard;

      expect(page.staleAnswer(frameOf('root:b', 9, 'digest:other'), before)).toBe(true);
      expect(page.staleAnswer(frameOf('root:b', 9, 'digest:b'), before)).toBe(false);
      expect(page.staleAnswer(frameOf('root:b', 10, 'digest:newer'), before)).toBe(false);
      expect(page.staleAnswer(frameOf('root:b', 9, 'digest:other'), after)).toBe(false);

      page.noticed(bare(5, 12), SESSION);

      expect(page.staleAnswer(frameOf('root:c', 11, 'digest:c'), after)).toBe(true);
    });
  });

  describe('the notices of another session', () => {
    it('are none of the page’s while it shows another', async () => {
      const { forget, page } = following();
      page.noticed(named(2, 5, 'root:b', 'digest:b'), 'session:bob');
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:b')).toBe(-Infinity);
    });

    it('are counted anew once the page shows that session', async () => {
      const { forget, page } = following();
      page.noticed(named(50, 5, 'root:b', 'digest:b'), SESSION);
      await advance(60_000);
      // The browser signed in as Bob, whose count is his own.
      page.attach('bob', {
        force: vi.fn(),
        frame: frameAt(70, {}, { rootKey: 'root:bob' }),
        refresh: vi.fn(),
        session: 'session:bob',
        want: vi.fn(),
      });
      page.noticed(bare(3, 70), 'session:bob');
      page.noticed(named(4, 71, 'root:bob:other', 'digest:other'), 'session:bob');
      await advance(10_000);

      expect(forget).toHaveBeenCalledTimes(2);
    });
  });

  describe('the count the page’s frames carry', () => {
    it('seeded at 3, opening at 5 of `seq` alone: no call, no floor, a copy of 3 or 4 held back until its catch-up, one of 5 shown', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(5, 1, 12), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(-Infinity);

      const copies = [3, 4, 5].map((seq) => copy(seq));

      expect(copies.map((each) => page.behind(each))).toStrictEqual([true, true, false]);

      // Its catch-up answered, of a later count: shown as it is.
      const answer = counted(frameOf('root:b', 12, 'digest:b:now'), 6, 1);
      page.caughtUpAt(answer, page.heard);

      expect(page.behind(answer)).toBe(false);
    });

    it('seeded at 3 of 1 changed, opening at 5 of 2: one call, every floor, copies before it held back', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(5, 2, 12), SESSION);

      expect(page.carriedFloor('root:never')).toBe(12);

      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
      // Of the revision of every root's floor, which holds back none of it: the count alone does.
      expect([3, 4, 5].map((seq) => page.outdated(copy(seq)))).toStrictEqual([true, true, false]);

      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('seeded at 3, opening at 3: no call, and nothing held back', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(-Infinity);
      expect(page.outdated(copy(3, LIFE, 1))).toBe(false);
    });

    it('seeded in one life, opening in another: some were missed, of whatever kind', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(0, 0, 12, 'life-two'), SESSION);

      expect(page.carriedFloor('root:never')).toBe(12);

      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
      // A copy of the life before, made before the page's first stream: held back.
      expect(page.outdated(copy(9))).toBe(true);
      expect(page.outdated(copy(0, 'life-two'))).toBe(false);
    });

    it('seeded with nothing, by a frame of no count, is the page as before: its first count only taken (pin)', async () => {
      const forget = vi.fn(answered);
      const page = opened();
      show(page, 'shown', frameAt(10, {}, { rootKey: 'root:shown' }), forget);
      page.noticed(counts(5, 2, 12), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(-Infinity);
      expect(page.outdated(frameOf('root:b', 1, 'digest:b'))).toBe(false);
    });

    it('calls nothing of a hidden tab seeded behind its opening, and once as it is shown', async () => {
      const { forget, page } = seeded(3, 1);
      visible.set('hidden');
      page.noticed(counts(5, 2, 12), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(12);

      visible.set('visible');
      await advance(0);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('is seeded by the lowest of the frames given before the first notice, and by none after it', async () => {
      const { forget, page } = seeded(5, 2);
      show(page, 'second', counted(frameAt(10, {}, { rootKey: 'root:second' }), 3, 1));
      page.noticed(counts(4, 2, 12), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);

      // Given after the first notice: no seed, though under the page's count.
      show(page, 'third', counted(frameAt(12, {}, { rootKey: 'root:third' }), 1, 0));
      page.noticed(counts(4, 2, 12), SESSION);
      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('is seeded by frames of two lives as missed, whatever the opening says', async () => {
      const { forget, page } = seeded(3, 1);
      show(page, 'second', counted(frameAt(10, {}, { rootKey: 'root:second' }), 3, 1, 'life-two'));
      page.noticed(counts(3, 1, 12, 'life-two'), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an empty life', { changed: 1, life: '', seq: 3 }],
      ['a life too long', { changed: 1, life: 'l'.repeat(129), seq: 3 }],
      ['a count under none', { changed: 1, life: LIFE, seq: -1 }],
      ['a count of no integer', { changed: 1, life: LIFE, seq: 2.5 }],
      ['no count of what calls', { life: LIFE, seq: 3 }],
      ['a count of what calls under none', { changed: -1, life: LIFE, seq: 3 }],
      ['no object', 'life-one:3'],
    ])('is seeded by nothing of %s, nor held back by it', async (_what, count) => {
      const forget = vi.fn(answered);
      const page = opened();
      const frame = { ...frameAt(10, {}, { rootKey: 'root:shown' }), count } as unknown as Frame;
      show(page, 'shown', frame, forget);
      page.noticed(counts(5, 2, 12), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(
        page.outdated({ ...frameOf('root:b', 12, 'digest:b'), count } as unknown as Frame),
      ).toBe(false);
    });

    it('holds back a copy of a life no stream of the page said, once one said its count', () => {
      const { page } = seeded(3, 1);

      expect(page.outdated(copy(9, 'life-two'))).toBe(false);

      page.noticed(counts(3, 1, 12), SESSION);

      expect(page.outdated(copy(9, 'life-two'))).toBe(true);
      expect(page.outdated(copy(3))).toBe(false);
    });

    it('counts anew of a session the page shows next, seeded by its frames', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      page.attach('bob', {
        force: vi.fn(),
        frame: counted(frameAt(20, {}, { rootKey: 'root:bob' }), 7, 2, 'life-bob'),
        refresh: vi.fn(),
        session: 'session:bob',
        want: vi.fn(),
      });
      page.noticed(counts(9, 3, 20, 'life-bob'), 'session:bob');
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
      expect(page.carriedFloor('root:never')).toBe(20);
    });
  });

  describe('a stream’s notice past the page’s count, once a stream said one', () => {
    it('is a bare one of `seq` alone: no call, no floor, and what the page holds from before it held back', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      // A slow stream was not sent notices 4 to 6, none of a view that changed: the bare one.
      page.noticed(counts(6, 1, 14), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(-Infinity);
      expect([4, 5, 6].map((seq) => page.outdated(copy(seq, LIFE, 14)))).toStrictEqual([
        true,
        true,
        false,
      ]);
    });

    it('is a bare one past the page’s `changed`: one call, and every floor, as before', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      page.noticed(counts(6, 2, 14), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
      expect(page.carriedFloor('root:never')).toBe(14);
    });

    it("is one of a root kept again, of no change, which calls nothing though the page never read its `''`", async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      page.noticed(namedOfB(1), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      // Its floor rises all the same: a copy of another digest there waits.
      expect(page.outdated(frameOf('root:b', 13, 'digest:old'))).toBe(true);
    });

    it('is one of a view that changed, past the page’s `changed`: the call, as before', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      page.noticed(namedOfB(2), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
    });

    it('is read as moved where it says no `changed`, as an older authority’s: a bare one past the count calls (pin)', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      page.noticed(bare(6, 14), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
      expect(page.carriedFloor('root:never')).toBe(14);
    });
  });

  describe('a catch-up answered before notices a slow stream dropped', () => {
    it('is behind once a bare notice of `seq` alone says the page missed some after it', async () => {
      const { answer, page } = await answeredBeforeTheDrop();

      expect(page.behind(answer)).toBe(false);

      // `''` of `root:b` (4) and `root:b` kept again of a new digest (5): dropped, `changed` unmoved.
      page.noticed(counts(5, 1, 14), SESSION);

      expect([page.outdated(answer), page.behind(answer)]).toStrictEqual([true, true]);

      // Its catch-up asked again answers at the count 5: shown as it is, asked for no more.
      const again = counted(frameOf('root:b', 14, 'digest:new'), 5, 1);
      page.caughtUpAt(again, page.heard);

      expect(page.behind(again)).toBe(false);
    });

    it('is asked for anew where no root took it, once such a notice came', async () => {
      const { page } = await answeredBeforeTheDrop();
      page.noticed(counts(5, 1, 14), SESSION);
      const render = vi.fn(() =>
        Promise.resolve(counted(frameOf('root:b', 14, 'digest:new'), 5, 1)),
      );

      await page.catchUp('root:b@12', render, (each) => each);

      expect(render).toHaveBeenCalledTimes(1);
    });
  });

  describe('a named notice, by the counts', () => {
    it("calls for a change of a root whose floor is `''`, the counts saying it is one", async () => {
      const forget = vi.fn(answered);
      const page = opened();
      show(page, 'shown', counted(frameAt(4, {}, { rootKey: 'root:shown' }), 0, 0), forget);
      page.noticed(counts(0, 0, 4), SESSION);
      // `root:r` let go of: its floor `''`, no call.
      page.noticed(namedOf('root:r', [1, 0], 5, ''), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(-Infinity);
      expect(page.outdated(frameOf('root:r', 5, 'digest:r'))).toBe(true);

      // The stream dropped `root:r` kept again (2), and opens again of it: no call, no floor.
      page.noticed(counts(2, 0, 6), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(-Infinity);

      // A change of `root:r` (3, 1), off the page: called for, though its floor was `''`.
      page.noticed(namedOf('root:r', [3, 1], 7, 'digest:r7'), SESSION);
      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);
      expect(page.outdated(frameOf('root:r', 7, 'digest:r6'))).toBe(true);
      expect(page.outdated(frameOf('root:r', 7, 'digest:r7'))).toBe(false);
    });

    it('sets the floor of a root kept again to its digest, and raises no other', () => {
      const { page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      page.noticed(namedOf('root:r', [4, 1], 13, ''), SESSION);
      page.noticed(namedOf('root:r', [5, 1], 13, 'digest:r'), SESSION);

      expect(page.outdated(frameOf('root:r', 13, 'digest:r'))).toBe(false);
      expect(page.outdated(frameOf('root:r', 13, 'digest:old'))).toBe(true);
      expect(page.carriedFloor('root:never')).toBe(-Infinity);
    });

    it('says a change was skipped where `changed` moved past a notice of no change: one call, the late one read once', async () => {
      const { forget, page } = seeded(3, 1);
      page.noticed(counts(3, 1, 12), SESSION);
      // One stream says `''` of `root:r` (5), past the change (4) another says late.
      page.noticed(namedOf('root:r', [5, 2], 14, ''), SESSION);

      expect(page.carriedFloor('root:never')).toBe(14);

      await advance(1000);

      expect(forget).toHaveBeenCalledTimes(1);

      page.noticed(namedOf('root:c', [4, 2], 13, 'digest:c'), SESSION);
      await advance(60_000);

      expect(forget).toHaveBeenCalledTimes(1);
      expect(page.outdated(frameOf('root:c', 13, 'digest:old'))).toBe(true);
    });

    it("is judged by the `''` floor where it says no `changed`, as an older authority’s (pin)", async () => {
      const { forget, page } = following();
      page.noticed(named(2, 5, 'root:r', ''), SESSION);
      page.noticed(named(3, 6, 'root:r', 'digest:r'), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.outdated(frameOf('root:r', 6, 'digest:r'))).toBe(false);
    });
  });

  describe('the frames of a session the page no longer shows', () => {
    it('seed nothing of the session it shows', async () => {
      const forget = vi.fn(answered);
      const page = opened();
      show(page, 'shown', counted(frameAt(4, {}, { rootKey: 'root:alice' }), 3, 1), forget);
      // The browser signed in as Bob; a root of Alice's, mounted still, shows her older frame.
      page.attach('bob', {
        force: vi.fn(),
        frame: counted(frameAt(20, {}, { rootKey: 'root:bob' }), 7, 2, 'life-bob'),
        refresh: vi.fn(),
        session: 'session:bob',
        want: vi.fn(),
      });
      show(page, 'shown', counted(frameAt(5, {}, { rootKey: 'root:alice' }), 3, 1));
      page.noticed(counts(7, 2, 20, 'life-bob'), 'session:bob');
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:never')).toBe(-Infinity);
    });
  });

  describe('the lives of the count the page remembers', () => {
    it('are the 16 its streams said last: a frame of one let go of is unread', () => {
      const { page } = seeded(0, 0);
      for (let life = 0; life < 17; life += 1) {
        page.noticed(counts(0, 0, 12, `life-${String(life)}`), SESSION);
      }

      expect(page.outdated(copy(0, 'life-0'))).toBe(true);
      expect(page.outdated(copy(0, 'life-1'))).toBe(false);
      expect(page.outdated(copy(0, 'life-16'))).toBe(false);
    });
  });

  describe('what has the page call nothing more', () => {
    it('tries a call that fails again at the floor, twice, then leaves it', async () => {
      const started = performance.now();
      const calls: number[] = [];
      const { page } = following(
        vi.fn(async () => {
          calls.push(performance.now() - started);
          await answered();
          throw new Error('The Server Function could not be reached.');
        }),
      );
      page.noticed(named(2, 5, 'root:b', 'digest:b'), SESSION);
      await advance(120_000);

      expect(calls).toStrictEqual([1000, 11_000, 21_000]);
    });

    it.each([
      [
        'revoked',
        (page: Page): void => {
          page.store.revoke();
        },
      ],
      [
        'mismatched',
        (page: Page): void => {
          page.store.mismatched();
        },
      ],
    ])('calls nothing of a store %s', async (_what, end) => {
      const { forget, page } = following();
      end(page);
      page.noticed(named(2, 5, 'root:b', 'digest:b'), SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
    });

    it.each([
      ['no notice', { frame: { revision: 5 } }],
      ['no object', { notice: 'root:b' }],
      ['a count of no integer', named(2.5, 5, 'root:b', 'digest:b')],
      ['a count under none', named(-1, 5, 'root:b', 'digest:b')],
      ['a count past a safe integer', named(2 ** 53, 5, 'root:b', 'digest:b')],
      [
        'a revision of text',
        { notice: { digest: 'd', life: LIFE, revision: '5', rootKey: 'r', seq: 2 } },
      ],
      ['an empty life', namedOfLife('')],
      ['a life too long', namedOfLife('l'.repeat(129))],
      ['a root key too long', named(2, 5, 'r'.repeat(129), 'digest:b')],
      ['a digest too long', named(2, 5, 'root:b', 'd'.repeat(129))],
      [
        'a root key of no digest',
        { notice: { life: LIFE, revision: 5, rootKey: 'root:b', seq: 2 } },
      ],
      ['a digest of no root key', { notice: { digest: 'd', life: LIFE, revision: 5, seq: 2 } }],
    ])('ignores a notice of %s', async (_what, data) => {
      const { forget, page } = following();
      page.noticed(data, SESSION);
      await advance(60_000);

      expect(forget).not.toHaveBeenCalled();
      expect(page.carriedFloor('root:b')).toBe(-Infinity);
      expect(page.carriedFloor('r'.repeat(129))).toBe(-Infinity);
    });
  });
});
