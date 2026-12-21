import type { NoticeCount } from '../program.ts';

/**
 * Each user's count of the notices of the user's views (`personal-notices.ts`): an id made at random
 * as the count is made (`life`), and two counts under it — every notice told (`seq`), and those of
 * them a page that read it would call `forget` for, not knowing which root it shows (`changed`): a
 * view that changed, its digest or its status; not one let go of (`''`), nor one kept again after it,
 * which have a page call nothing. What each notice says, what a stream says as it opens, and what a
 * frame answered to a session of the application's own carries as of its making (`frameOf`,
 * `Frame.count`) — so that a page can tell that what it holds is behind the count its first stream
 * opens with, and whether what it missed would have had it call.
 *
 * The counts of the 10,000 users told, listened to or answered a frame last are kept, the others let
 * go of — but never the count of a user a stream of whose listens (`keepWhile`): past the bound,
 * the count used longest ago of a user none of whose streams listens goes, and where every one is
 * listened to, none does, the open streams bounding them (4,096 in all). So a page that listens
 * keeps its user's count whatever others' frames come meanwhile, and every frame of it is of the
 * life its streams said. A user let go of is counted anew from none, under another id, as every
 * user is in another life of the authority: a page whose count is of another id knows it may have
 * missed notices, and no value of one user's count is ever said to another. A frame makes its
 * user's count where none is kept, as a stream's opening does, so that a notice told after it moves
 * the count it carries.
 */

/** How many users' counts of notices are kept, at most, those used longest ago going first. */
const COUNTS = { users: 10_000 } as const;

/** A user's count of notices: the id it was made under, at random, and the two counts. */
interface Count {
  readonly id: string;
  seq: number;
  changed: number;
}

/** Each user's count of notices, of the user told, listened to or framed longest ago first. */
export class NoticeCounts {
  readonly #counts = new Map<string, Count>();
  /** Whether a user's count is kept whatever its use: a stream of the user's listens. */
  #listened: (user: string) => boolean = () => false;

  /**
   * Lets go of the counts used longest ago past the 10,000, of users none of whose streams listens:
   * one listened to is moved last, looked at once, and kept.
   */
  #letGo(): void {
    for (
      let looked = 0;
      this.#counts.size > COUNTS.users && looked < this.#counts.size;
      looked += 1
    ) {
      const oldest = this.#counts.entries().next();
      if (oldest.done === true) return;
      const [user, count] = oldest.value;
      this.#counts.delete(user);
      if (this.#listened(user)) this.#counts.set(user, count);
    }
  }

  /**
   * The user's count, now the one used last — made where none is kept, from none, under an id made
   * at random — and of the 10,000 kept, those used longest ago let go of past them (`#letGo`).
   */
  #of(user: string): Count {
    const count = this.#counts.get(user) ?? { changed: 0, id: crypto.randomUUID(), seq: 0 };
    this.#counts.delete(user);
    this.#counts.set(user, count);
    if (this.#counts.size > COUNTS.users) this.#letGo();
    return count;
  }

  /**
   * What says from now on whether a user's count is kept whatever its use: a user a stream of whose
   * listens (`PersonalNotices`), which knows its listeners.
   */
  keepWhile(listened: (user: string) => boolean): void {
    this.#listened = listened;
  }

  /** The user's count now, as a frame carries it and a stream says it as it opens. */
  of(user: string): NoticeCount {
    const { changed, id, seq } = this.#of(user);
    return { changed, life: id, seq };
  }

  /**
   * Counts a notice of the user's — one a page that read it would call for too, where `calls` —
   * and answers the count it is told at.
   */
  next(user: string, calls: boolean): NoticeCount {
    const count = this.#of(user);
    count.seq += 1;
    if (calls) count.changed += 1;
    return { changed: count.changed, life: count.id, seq: count.seq };
  }
}
