import type { Dependencies, RowChange } from './dependencies.ts';
import type { Output } from './skeleton.ts';

/**
 * What one component rendered, with what it and every component it renders read: the memo's entry
 * for the component, its props, the user and the build. It holds no field's value and no binding —
 * those are read and signed for each render, for its session — so one user's sessions share it;
 * but a row's value, which it read as it read anything else, and which goes with it.
 */
export interface MemoEntry {
  readonly output: Output;
  readonly dependencies: Dependencies;
  /** How many components it rendered, itself included, toward a render's limit. */
  readonly instances: number;
  /** Deepest descendant, in component edges from the memoized component. */
  readonly depth: number;
  /**
   * What it, or a component it renders, read that only the request answers (`Call.requestBound`),
   * where it read one: kept with it, for a render that takes it from the memo to be the request's as
   * the render that evaluated it was — never a view every visitor shares (`keptOf`).
   */
  readonly requestBound?: string | undefined;
  /**
   * What it, or a component it renders, read in a session's render that no commit announces the
   * change of (`Call.untracked`), by name, where it read one: kept with it, for a render that takes
   * it from the memo to be timed as the render that evaluated it was.
   */
  readonly untracked?: string | undefined;
  /**
   * The user it was rendered for (`Renderer.userId`), whose renderings the application's server may
   * have the memo let go of (`evictUser`).
   */
  readonly user?: string | undefined;
}

/**
 * How many components the memo keeps the rendering of: past it, those that expired are let go of
 * first, and then the least recently used.
 */
const MEMO_ENTRIES = 10_000;
/**
 * How long a rendering is kept, whatever commits: what a component read other than the database —
 * the clock, another service it asks — is read again at least this often.
 */
export const MEMO_TTL_MS = 30_000;

/**
 * What a render reads and writes the memo through (`Renderer.memo`): the memo itself, for a
 * request's render; for a render no request asked for — a personal view evaluated behind a commit
 * (`personal-render.ts`) — one that reads it and keeps nothing (`readingOnly`), or none at all
 * (`NO_MEMO`). A rendering such a render made would be one no reader asked for, and one that read a
 * table through a store would keep the stores' logs read for its while (`retains`).
 */
export type MemoUse = Pick<Memo, 'get' | 'set'>;

/** What keeps nothing a render hands it. */
function keepsNothing(): void {
  // A render no request asked for makes no rendering of the memo's.
}

/** `memo`, read as a render reads it — a rendering taken counts (`oldestTaken`) — and never written. */
export function readingOnly(memo: Memo): MemoUse {
  return { get: (key) => memo.get(key), set: keepsNothing };
}

/** No memo: every component evaluated, and nothing kept of it. */
export const NO_MEMO: MemoUse = Object.freeze({
  get: (): MemoEntry | undefined => undefined,
  set: keepsNothing,
});

/**
 * The renderings of components a commit has not changed what they read of, kept so that a render
 * of a page reads again only what a commit changed: each is let go of by the first commit that
 * changes a record one of its queries names, before or after (`Dependencies`), and once it is
 * `MEMO_TTL_MS` old, since a component may read what no commit says the change of.
 * A render runs alone in the authority's queue, so nothing commits while one is made.
 */
export class Memo {
  /** Each rendering, by its key, the least recently used first. */
  readonly #entries = new Map<string, { readonly entry: MemoEntry; readonly at: number }>();
  /**
   * When each rendering was made, by its key, the first made first: a read moves none, so by a clock
   * that goes forward those that expired lead, wherever a read since put them among `#entries`.
   */
  readonly #made = new Map<string, number>();
  readonly #clock: () => number;
  readonly #limit: number;
  readonly #ttlMs: number;
  /**
   * When the oldest rendering answered since `noteTaken()` was made, by the memo's clock: what a
   * render that took it shows is as old as that (`PersonalViews.record`). `Infinity` of none.
   */
  #oldestTaken = Infinity;
  /** The keys of each user's renderings, of those that name one (`MemoEntry.user`). */
  readonly #byUser = new Map<string, Set<string>>();
  /**
   * The users let go of since a turn of the queue last ended: what a render under way as they were
   * let go of keeps of them after is let go of too, as the turn ends (`turnEnded`).
   */
  readonly #evictedUsers = new Set<string>();

  constructor(clock: () => number = Date.now, limit = MEMO_ENTRIES, ttlMs = MEMO_TTL_MS) {
    this.#clock = clock;
    this.#limit = limit;
    this.#ttlMs = ttlMs;
  }

  #letGo(key: string): void {
    const user = this.#entries.get(key)?.entry.user;
    this.#entries.delete(key);
    this.#made.delete(key);
    if (user === undefined) return;
    const keys = this.#byUser.get(user);
    keys?.delete(key);
    if (keys?.size === 0) this.#byUser.delete(user);
  }

  /** Lets go of every rendering of `user`: how many it let go of. */
  #letGoOfUser(user: string): number {
    const keys = [...(this.#byUser.get(user) ?? [])];
    for (const key of keys) {
      this.#letGo(key);
    }
    return keys.length;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** When the oldest rendering answered since `noteTaken()` was made: `Infinity` of none. */
  get oldestTaken(): number {
    return this.#oldestTaken;
  }

  /** Notes, from now on, when the oldest rendering answered was made (`oldestTaken`). */
  noteTaken(): void {
    this.#oldestTaken = Infinity;
  }

  /** Whether a live rendering still depends on one of `tables`; expired renderings are let go. */
  retains(tables: ReadonlySet<string>): boolean {
    let retained = false;
    const now = this.#clock();
    for (const [key, { at, entry }] of this.#entries) {
      if (now - at >= this.#ttlMs) {
        this.#letGo(key);
      } else if (entry.dependencies.reads(tables)) {
        retained = true;
      }
    }
    return retained;
  }

  get(key: string): MemoEntry | undefined {
    const kept = this.#entries.get(key);
    if (kept === undefined) {
      return undefined;
    }
    if (this.#clock() - kept.at >= this.#ttlMs) {
      this.#letGo(key);
      return undefined;
    }
    // The most recently used, last.
    this.#entries.delete(key);
    this.#entries.set(key, kept);
    this.#oldestTaken = Math.min(this.#oldestTaken, kept.at);
    return kept.entry;
  }

  set(key: string, entry: MemoEntry): void {
    const now = this.#clock();
    this.#letGo(key);
    this.#entries.set(key, { at: now, entry });
    this.#made.set(key, now);
    if (entry.user !== undefined) {
      let keys = this.#byUser.get(entry.user);
      if (keys === undefined) {
        keys = new Set();
        this.#byUser.set(entry.user, keys);
      }
      keys.add(key);
    }
    // What expired first, which no read answers: it holds no place a live rendering could hold.
    for (const [made, at] of this.#made) {
      if (now - at < this.#ttlMs) {
        break;
      }
      this.#letGo(made);
    }
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.#limit) {
        break;
      }
      this.#letGo(oldest);
    }
  }

  /** Lets go of every rendering a commit of `rows` changed what it read of: how many it let go. */
  evict(rows: readonly RowChange[]): number {
    if (rows.length === 0) {
      return 0;
    }
    let evicted = 0;
    for (const [key, { entry }] of this.#entries) {
      if (entry.dependencies.changedBy(rows)) {
        this.#letGo(key);
        evicted += 1;
      }
    }
    return evicted;
  }

  /**
   * Lets go of every rendering of `user`, whatever it read: what the application's server says of a
   * user whose access or data it changed itself (`expireKept`). Of the user's own renderings alone,
   * by their keys (`#byUser`), not of every rendering. What a render under way now keeps of the user
   * after this is let go of as its turn ends (`turnEnded`). How many it let go of.
   */
  evictUser(user: string): number {
    this.#evictedUsers.add(user);
    return this.#letGoOfUser(user);
  }

  /**
   * Lets go of every rendering of `user` made before now, and of no later one: what a render does
   * as its turn begins, before it evaluates, where it presents a fence the user's renders did not
   * present last (`keptRender`) — what it renders after is of after the fence, and kept. How many
   * it let go of.
   */
  forgetUser(user: string): number {
    return this.#letGoOfUser(user);
  }

  /**
   * A turn of the authority's queue ended: what its renders kept of a user let go of while it ran —
   * read, it may be, before the user was — is let go of too. How many it let go of.
   */
  turnEnded(): number {
    if (this.#evictedUsers.size === 0) return 0;
    let evicted = 0;
    for (const user of this.#evictedUsers) {
      evicted += this.#letGoOfUser(user);
    }
    this.#evictedUsers.clear();
    return evicted;
  }
}
