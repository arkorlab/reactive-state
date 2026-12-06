import type { Frame } from '../program.ts';
import { isApplicationCode } from '../refusal-codes.ts';
import { BUILD_MISMATCH } from '../status.ts';
import { type KeptRoot, KeptRoots } from './kept-roots.ts';
import { Refresher, type RefreshTarget } from './refresh.ts';
import { refuseRoot } from './revocation.ts';
import { PageStore, type StoreOptions } from './store.ts';

/**
 * A page in the browser: its store of pending operations, what its roots are told to render again
 * for, and what it keeps of the roots it shows no more. One per page, made the first time a root
 * renders in the browser and never on the server, where a module's state outlives the request — and
 * kept under a registered symbol, so that every copy of this package a bundle holds shares it.
 */

interface PageOptions extends Omit<
  StoreOptions,
  'onCommitted' | 'onOffline' | 'onRefused' | 'onRevoked'
> {
  /** The wait before a store that went offline sends again, unless a render says sooner. */
  readonly recoveryDelay?: number;
}

/** What a root shows, as it attaches it, and how it renders again. */
interface RootView extends RefreshTarget {
  readonly frame: Frame;
  /** The session it was rendered for, as `renderRoot` names it; one name for every root of it. */
  readonly session: string | undefined;
}

/**
 * A render of the route the page asked for: the renders it had asked for by then, and the newest
 * revision it knew of as it asked, which the authority renders the route at the least.
 */
interface Asked {
  readonly count: number;
  readonly newest: number;
}

const RECOVERY_DELAY_MS = 1000;
/**
 * The most answered catch-ups held for roots that did not show: a navigation let go of before it
 * ended. One still under way is held however many there are: its root waits on it.
 */
const MAX_CATCH_UPS = 16;

/** A catch-up a root waits on before it shows, and whether it has answered. */
interface CatchUp {
  readonly promise: Promise<unknown>;
  answered: boolean;
}
/**
 * The most roots the page remembers the newest shown revision of (`carriedFloor`), the least recent
 * let go: a carried frame, or a kept render, of a root let go of shows at once at no older a
 * revision than any root let go of showed at.
 */
const MAX_SHOWN_ROOTS = 256;

export class Page {
  readonly #refresher = new Refresher();
  readonly #recoveryDelay: number;
  #recovery: ReturnType<typeof setTimeout> | undefined;
  /** The newest revision the page was told of: by a frame a root showed, a commit, a stream. */
  #newest = -Infinity;
  /** The newest revision each root was shown at on the page, by its root key, the most recent last. */
  readonly #shown = new Map<string, number>();
  /** The newest revision of the roots `#shown` let go of: what it forgot showed no newer. */
  #forgotten = -Infinity;
  /** The newest revision a write of the page's own committed at. */
  #written = -Infinity;
  /**
   * What each root about to show an older frame waits for before it shows, by its frame: where the
   * page kept no render of it to show at once (`#kept`).
   */
  readonly #catchUps = new Map<string, CatchUp>();
  /** The renders of the route the page asked for, each for a session that ended (`refresh`). */
  #refreshes = 0;
  /** The newest render of the route the page asked for on each session's end, by its name. */
  readonly #asked = new Map<string | undefined, Asked>();
  /**
   * The session a root tells the store the end of, while it does (`revoked`): the store's first
   * word of an end is that session's, or the store's own, as a write it had refused tells of it.
   */
  #telling: { readonly session: string | undefined } | undefined;
  /** What the page showed of each root key a root showed and shows no more (`keep`, `kept`). */
  readonly #kept = new KeptRoots<unknown>();
  readonly store: PageStore;

  constructor(options: PageOptions = {}) {
    this.#recoveryDelay = options.recoveryDelay ?? RECOVERY_DELAY_MS;
    this.store = new PageStore({
      ...options,
      onCommitted: (revision) => {
        this.saw(revision);
        this.#written = Math.max(this.#written, revision);
        this.#refresher.want(revision);
      },
      // An operation whose outcome stayed unknown: the roots render again — which resumes the store
      // once one answers — and the store is resumed after a wait all the same, for a page whose
      // render does not answer.
      onOffline: () => {
        this.#refresher.force();
        clearTimeout(this.#recovery);
        this.#recovery = setTimeout(() => {
          this.#recovery = undefined;
          this.store.resume();
        }, this.#recoveryDelay);
      },
      onRefused: () => {
        this.#refresher.force();
      },
      // The session ended, or a root's own refusal stopped the page: the route renders again, for
      // whoever the browser is now, and the application draws a root's refusal in its place.
      onRevoked: () => {
        this.#refresh(this.#telling === undefined ? this.store.session : this.#telling.session);
      },
    });
  }

  /**
   * The route renders again, every root of it: one more render the page asked for, on the end of
   * `session`.
   */
  #refresh(session: string | undefined): void {
    this.#refreshes += 1;
    this.#asked.set(session, { count: this.#refreshes, newest: this.#newest });
    this.#refresher.refresh();
  }

  /** Notes that the root `rootKey` was shown at `revision`, as its most recent. */
  #showed(rootKey: string, revision: number): void {
    const before = this.#shown.get(rootKey) ?? -Infinity;
    this.#shown.delete(rootKey);
    this.#shown.set(rootKey, Math.max(before, revision));
    for (const [oldest, shown] of this.#shown) {
      if (this.#shown.size <= MAX_SHOWN_ROOTS) {
        break;
      }
      this.#forgotten = Math.max(this.#forgotten, shown);
      this.#shown.delete(oldest);
    }
  }

  /**
   * A root shows `view.frame`: the first time it renders, and each time a render brings one. What
   * the root kept of that root key, it shows again, and it is kept no more. A frame that takes the
   * page to another session forgets every render kept of the one before: shown, a frame of it newer
   * than the page's newest of this one would take the page back, and drop this one's operations.
   */
  attach(root: string, view: RootView): void {
    const { force, refresh, want } = view;
    this.saw(view.frame.revision);
    this.#showed(view.frame.rootKey, view.frame.revision);
    const before = this.store.session;
    this.store.attach(root, view.frame, view.session);
    if (this.store.session === before) {
      this.#kept.shownAgain(root, view.frame.rootKey);
    } else {
      this.#kept.forget();
    }
    this.#refresher.attach(root, { force, refresh, want });
  }

  /** The newest revision the page was told of; none before a root has shown. */
  get newest(): number {
    return this.#newest;
  }

  /**
   * The oldest revision a frame of the root `rootKey` — its props, its session — that a link's
   * prefetch carried, or a render the page kept of that root (`kept`), shows at once at: the newest
   * the page showed that root at, or at most showed a root it let go of the memory of; and the
   * newest a write of the page's own committed at, which an older frame would show undone. None,
   * and any frame does.
   */
  carriedFloor(rootKey: string): number {
    return Math.max(this.#shown.get(rootKey) ?? this.#forgotten, this.#written);
  }

  /**
   * What a root about to show a frame of the root `rootKey` older than `carriedFloor` — a route the
   * router kept, gone back to — shows at once in its place, and asks for again as it shows: the
   * render the page kept of that root as a root showed it no more (`keep`), where it is as new as
   * anything the page showed of the root since and as a write of the page's own (`carriedFloor`),
   * and of the session the page shows. None while the store is revoked — the session ended, or a
   * root's own refusal holds it — nor once the page's build is not the authority's.
   */
  kept(rootKey: string): KeptRoot<unknown> | undefined {
    // The store's status, read as a root asks rather than listened to: a write the authority
    // refused ends the session, or asks for a reload, inside the store, which tells the page of no
    // reload asked for — and nothing kept is shown but through here, so a read here misses neither.
    const { mismatched, revoked } = this.store.getStatus();
    if (revoked || mismatched) {
      this.#kept.forget();
      return undefined;
    }
    const kept = this.#kept.of(rootKey);
    if (kept === undefined || kept.session !== this.store.session) {
      return undefined;
    }
    return kept.frame.revision >= this.carriedFloor(rootKey) ? kept : undefined;
  }

  /** The authority is at `revision` at least: a frame showed it, a commit or a stream told of it. */
  saw(revision: number): void {
    this.#newest = Math.max(this.#newest, revision);
  }

  /**
   * What a root waits for before it shows a frame older than one the page showed since — a route
   * the router kept, gone back to — where the page kept no render of it to show at once (`kept`):
   * `render`'s answer, asked for once for `key`: each render that waits is handed the same promise,
   * as React's `use` asks, until the root has shown (`settled`).
   */
  catchUp<T>(key: string, render: () => Promise<T>): Promise<T> {
    const kept = this.#catchUps.get(key);
    if (kept !== undefined) {
      return kept.promise as Promise<T>;
    }
    const promise = render();
    const made: CatchUp = { answered: false, promise };
    const answered = (): void => {
      made.answered = true;
    };
    void promise.then(answered).catch(answered);
    this.#catchUps.set(key, made);
    // Only an answered one is let go of: a root waits on one under way, and a root that has not
    // shown asks again on each render — let go of, it would ask anew, and let go of another's.
    for (const [stale, each] of this.#catchUps) {
      if (this.#catchUps.size <= MAX_CATCH_UPS) {
        break;
      }
      if (each.answered) {
        this.#catchUps.delete(stale);
      }
    }
    return promise;
  }

  /** The root that waited for the catch-up `key` has shown. */
  settled(key: string): void {
    this.#catchUps.delete(key);
  }

  /**
   * Keeps `shown`, what the root `root` showed of a root key it shows no more — let go of, or
   * another root key shown in its place — where it was rendered for the session the page shows
   * (`kept`).
   */
  keep(root: string, shown: KeptRoot<unknown>): void {
    if (shown.session === this.store.session) {
      this.#kept.keep(root, shown);
    }
  }

  /**
   * A root the page shows no more — unmounted, or hidden with its route — which showed `shown` as
   * it was let go of: kept (`keep`).
   */
  detach(root: string, shown?: KeptRoot<unknown>): void {
    this.store.detach(root);
    this.#refresher.detach(root);
    if (shown !== undefined) {
      this.keep(root, shown);
    }
  }

  /**
   * A root's stream says no more: the session ended — the one the root was rendered for
   * (`ending.session`), where the root says it: a stream of a session the page shows no more says
   * nothing to it — and nothing more is sent; or the page's build is not the authority's, and it is
   * asked to reload; or the root `root`, which heard it, was refused its render by the application,
   * with a code of its own (`refuse(code)`): nothing is sent until that root is gone or shows
   * another frame, and the page shows a frame of the session it did not show then (`Revocation`),
   * for which every root renders again, as the route does. Nothing kept is shown again.
   */
  revoked(
    message: string | undefined,
    code?: string,
    root?: string,
    ending?: { readonly session: string | undefined },
  ): void {
    if (code !== BUILD_MISMATCH && ending !== undefined && ending.session !== this.store.session) {
      return;
    }
    this.#kept.forget();
    if (code === BUILD_MISMATCH) {
      this.store.mismatched();
      return;
    }
    if (root !== undefined && isApplicationCode(code)) {
      // Told of a root refused anew, every root renders again, not the route alone: one showing a
      // site the page opened, of the newest revision already, takes no render of the route's, which
      // does not cover its view, and asks for nothing newer — its frame, shown as the hold began,
      // would hold the page for good once the refused root is gone. A session's end forces none:
      // each root's request would be refused, and render the route once more.
      if (refuseRoot(this.store, root, message)) {
        this.#refresher.force();
      }
      return;
    }
    this.#telling = { session: ending === undefined ? this.store.session : ending.session };
    try {
      this.store.revoke(message);
    } finally {
      this.#telling = undefined;
    }
  }

  /**
   * The renders of the route the page has asked for so far: what a root notes as the route renders
   * it, to tell whether the page asked for another since (`refresh`).
   */
  get refreshes(): number {
    return this.#refreshes;
  }

  /**
   * A root's stream says its session ended, or refused what it showed, the route having rendered
   * the root once the page had asked for `seen` renders of it: the route renders again — once for
   * the page, however many of its roots say so. Not where the page asked since for one on the end
   * of the root's `session`, rendered after it — at `before` at least, as a root whose key every
   * visitor shares asks, which the page knew of as it asked — as the store does on its first word
   * of an end; nor where the page's build is not the authority's, which a reload brings up to date
   * rather than a render of the route.
   */
  refresh(seen: number, session: string | undefined, before?: number): void {
    const asked = this.#asked.get(session);
    const rendersIt =
      asked !== undefined && asked.count > seen && asked.newest >= (before ?? asked.newest);
    if (rendersIt || this.store.getStatus().mismatched) {
      return;
    }
    this.#refresh(session);
  }

  dispose(): void {
    clearTimeout(this.#recovery);
    this.store.dispose();
    this.#refresher.dispose();
  }
}

const PAGE: unique symbol = Symbol.for('arkorlab.reactive-state.page');

interface Holder {
  [PAGE]?: Page | undefined;
}

/** The page's runtime, made the first time it is asked for. Browser only. */
export function page(): Page {
  const holder = globalThis as Holder;
  const existing = holder[PAGE];
  if (existing !== undefined) {
    return existing;
  }
  const made = new Page();
  holder[PAGE] = made;
  return made;
}

/**
 * Forgets the page's runtime, as a page that is unloaded does: its pending operations, its roots.
 * The next root to render makes another.
 */
export function resetPage(): void {
  const holder = globalThis as Holder;
  holder[PAGE]?.dispose();
  holder[PAGE] = undefined;
}
