import { type ExternalTail, READ_WAIT_MS } from './external-tail.ts';
import type { Entry } from './personal-entry.ts';

/**
 * Whether a personal view that read a table through a store is as current as an open page's would
 * be: a change of the store is a commit only once a read of its log tells of it, so such a view is
 * answered of what the authority keeps only where a read of the logs that counted
 * (`ExternalTail.currentSince`), or the view's own evaluation, began
 *
 * - after the last hold on every user an operation, or a field's write of a row, takes as it ends
 *   (`holdAll`): it may have written a store by the application's own SQL, which only the read
 *   after it tells of, and its receipt may go before that read is done;
 * - after the last hold on its user (`hold`), which the application's server asks for after a
 *   write of its own straight to its database (`expireKept`); and
 * - within `freshForMs` of now — two of the logs' intervals: the next read is due an interval after
 *   the last one ended, and an open page is told of a change within one and a read.
 *
 * Otherwise its answer waits for such a read, `READ_WAIT_MS` at most, outside the queue, and is
 * held to the same again (`read`). A user held, whose views `expireKept` marked dirty, has every
 * kept render wait for that read before it is evaluated, too (`held`): the expiry let the memo go
 * of the user's own renderings (`expiredUser`), but what the shared children — every visitor's —
 * kept of before the write would else be taken by the evaluation, and the reader shown the data of
 * before its own write; it lasts until a read that counted began after it,
 * whatever hold on every user an operation took since. The holds are the authority's memory alone:
 * one lost as it starts again holds nothing that a start does not, since no read has counted then
 * and the memo is empty.
 */

/**
 * How many users a hold is kept of, at most: past it, every user is held as each of them was
 * (`held`), until a read that counted began after.
 */
const HOLDS = { most: 10_000 } as const;

/** Waits for `work`, `ms` at most: what is not done then goes on, unwaited. */
async function within(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export class PersonalFresh {
  readonly #tail: ExternalTail;
  readonly #clock: () => number;
  /** How long after a read, or an evaluation, began a view is answered of it: two intervals. */
  readonly #freshForMs: number;
  /** The ticket of the hold on every user: 0 of none. */
  #all = 0;
  /** The ticket of each user's hold, where no read that counted began after it, at its taking. */
  readonly #held = new Map<string, number>();
  /** The ticket of a hold of every user's, as `hold` holds one, past `HOLDS.most` users: 0 of none. */
  #everyone = 0;

  constructor(tail: ExternalTail, clock: () => number, freshForMs: number) {
    this.#tail = tail;
    this.#clock = clock;
    this.#freshForMs = freshForMs;
  }

  /** The ticket of `user`'s hold (`hold`), or of every user's past `HOLDS.most`: 0 of none. */
  #heldSince(user: string): number {
    return Math.max(this.#held.get(user) ?? 0, this.#everyone);
  }

  /** The ticket a read must begin after for `user`'s views: of its hold, or every user's. */
  #since(user: string): number {
    return Math.max(this.#heldSince(user), this.#all);
  }

  /** A ticket of the logs' tail: what an evaluation as it begins is ordered by. */
  ticket(): number {
    return this.#tail.ticket();
  }

  /**
   * Holds every user's views to a read of the logs that begins after now: of an operation, or a
   * field's write of a row, that may have written a store by the application's own SQL, whose
   * read is the caller's to begin (`afterOperation`).
   */
  holdAll(): void {
    // A user's hold stays: it holds the user's renders before they evaluate too (`held`), which
    // this one does not.
    this.#all = this.#tail.ticket();
  }

  /**
   * Holds `user`'s kept renders to a read of the logs that begins after now, and begins one: of a
   * write the application's server made straight to its database (`expireKept`).
   */
  hold(user: string): void {
    this.#held.set(user, this.#tail.ticket());
    if (this.#held.size > HOLDS.most) {
      for (const [each, ticket] of this.#held) {
        // A read that counted began after it: it holds nothing more.
        if (this.#tail.currentSince(ticket, Infinity)) this.#held.delete(each);
      }
    }
    if (this.#held.size > HOLDS.most) {
      // Newer than each: every user is held as each was, until a read begins after it.
      this.#everyone = this.#tail.ticket();
      this.#held.clear();
    }
    this.#tail.readNow();
  }

  /**
   * Whether `user` is held (`hold`) — or every user is, past `HOLDS.most` — and no read that counted
   * began after it, whatever hold on every user an operation took since (`holdAll`).
   */
  held(user: string): boolean {
    const ticket = this.#heldSince(user);
    return ticket > 0 && !this.#tail.currentSince(ticket, Infinity);
  }

  /**
   * Whether `entry`, which read a table through a store, may be answered now: a read that counted,
   * or its own evaluation, began after every hold on its user and within `freshForMs` of now.
   */
  current(entry: Entry): boolean {
    const since = this.#since(entry.user);
    const own = entry.fresh;
    if (own !== undefined && own.ticket > since) {
      const age = this.#clock() - own.at;
      if (age >= 0 && age <= this.#freshForMs) return true;
    }
    return this.#tail.currentSince(since, this.#freshForMs);
  }

  /**
   * Waits, `READ_WAIT_MS` at most, for a read of the logs that may let `user`'s views be answered
   * (`current`): the one under way where it began after every hold on the user and of late, else
   * one after it. Whatever came of it, the caller asks `current` again.
   */
  async read(user: string): Promise<void> {
    await within(this.#tail.readSince(this.#since(user), this.#freshForMs), READ_WAIT_MS);
  }
}
