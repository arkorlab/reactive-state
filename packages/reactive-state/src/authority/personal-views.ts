import type { RowChange } from './dependencies.ts';
import type { Report } from './error-hook.ts';
import { describeThrown } from './errors.ts';
import { MEMO_TTL_MS } from './memo.ts';
import type { Later, Metrics, Session } from './model.ts';
import {
  type Begun,
  type Body,
  bodyBytes,
  type Entry,
  entryOf,
  type Kept,
  keptOf,
  PERSONAL,
  personalKey,
  rowOf,
} from './personal-entry.ts';
import { Expiries } from './personal-expiries.ts';
import { chosenAtStart, excessOf, warmedAtStart } from './personal-start.ts';
import type { PersonalStore } from './personal-store.ts';
import { RowTrust } from './personal-trust.ts';
import type { Root, View } from './views.ts';

/**
 * The personal views the authority keeps (`personal-entry.ts`): of each user of the application's
 * own sessions, the view of each root a kept render evaluated (`record`), ready until a commit
 * changes what it read — marked dirty inside that commit's transaction, its row with it, whatever
 * view wrote the row last (`committed`), so that no answer outruns the mark, and marked again by
 * the next such commit where that transaction was let go of whole (`settled`); of a table read
 * through a store, the commit of what its log told — and answered while ready
 * (`personal-answer.ts`). Each is kept in the authority's SQLite too (`PersonalStore`), written
 * after the render's answer — its status and clocks alone where it was evaluated again alike — so
 * that a restarted authority answers what it kept; one a commit of an authority that knows nothing
 * of them may have changed is let go of as it starts (`load`). A view evaluated again takes its
 * place.
 *
 * So many are kept: `PERSONAL.perUser` of a user, `PERSONAL.all` in all, and what memory holds of
 * them, counted in bytes (`heldOf`, `bodyBytes`), `PERSONAL.heldBytes` at most: past it the bodies
 * of the views used longest ago are let go of first, each read again of its row as it is answered,
 * and then those views whole, rows and all — what a view read is what a commit is held to, which
 * no view kept goes without. None is kept unused for `PERSONAL.unusedMs`. A row that could not be
 * let go of is marked dirty instead; one that could not be marked either — or an expiry's mark of
 * the user's rows — leaves the rows untrusted (`distrust`): the revision they were held to is
 * forgotten where that lands, and the commits that follow hold none of the views
 * (`personal:revision`), so that the next authority to start reads none, until every row is
 * written dirty behind the failure (`retrust`, `PersonalTrust`).
 *
 * The pump (`PersonalJobs`) is told of each view a commit or an expiry marks, and of each dirty as
 * the authority starts, and evaluates it behind them with no request (`rerecord`); and of each view
 * that read a table through a store kept — as the authority starts too — or used (`followed`),
 * which keeps the stores' logs followed while nobody reads them, of a user within its window. An
 * answer writes nothing, and the pump writes the views' uses to their rows at most hourly once
 * nothing is due (`idle`). A new build takes `PERSONAL.warm` of the last one's views as it starts,
 * those used last, dirty under its own keys, for the pump to evaluate after its user's checks and
 * marks (`load`).
 */

/** What is told of the views as they change: the pump (`PersonalJobs`). */
interface PersonalListener {
  /**
   * `entry` was made dirty: by a commit or an expiry (`whole`), or before the authority started
   * (`loaded`).
   */
  dirtied: (entry: Entry, how?: { readonly loaded?: boolean; readonly whole?: boolean }) => void;
  /** `entry` is a view of the last build's that this one took as it started. */
  warm: (entry: Entry) => void;
  /** The view of `key` was evaluated and kept again, or let go of. */
  settled: (key: string) => void;
  /** The storage refused the let-go of the view of `key`: it stays, dirty, answered no more. */
  unkept: (key: string) => void;
  /**
   * A view of `user`'s that read a table through a store is kept, or was used, the user's views
   * last used at `used`: what keeps the stores' logs followed while nobody reads them.
   */
  followed: (user: string, used: number) => void;
}

/**
 * A kept render's evaluation: when the oldest of what its view shows was evaluated, the evaluation
 * as it began where all the view shows was evaluated then (`Entry.fresh`), what runs after its
 * answer, in its turn, and the fence the render presented (`Entry.fence`).
 */
export interface Evaluated {
  readonly rendered: number;
  readonly fresh?: Begun | undefined;
  readonly later: Later;
  readonly fence: string;
}

/** What the registry is made with. */
export interface PersonalOptions {
  readonly store: PersonalStore;
  readonly clock: () => number;
  readonly metrics: Metrics;
  /** The build the authority runs, whose views alone it keeps. */
  readonly buildId: string;
  /** The tables read through a store: a view that read one is answered after a read of the logs. */
  readonly external: ReadonlySet<string>;
  /** The database's revision now. */
  readonly revision: () => number;
  readonly report: Report;
  /** What memory holds of the views, in bytes as counted: `PERSONAL.heldBytes` unless given. */
  readonly heldBytes?: number;
  /** The pump, told of each view a commit or an expiry marks; none unless given. */
  readonly listener?: PersonalListener | undefined;
  /**
   * The components the build runs, of which a new build takes the last one's views; none unless
   * given.
   */
  readonly components?: ReadonlySet<string> | undefined;
  /**
   * Told as the rows are trusted no more (`distrust`): what tries the write that trusts them again
   * (`retrust`) behind the failure, `PersonalTrust`; nothing unless given.
   */
  readonly untrusted?: (() => void) | undefined;
}

/** When a view was evaluated, and as of when, of a kept render's or the pump's evaluation. */
interface Clocks {
  readonly rendered: number;
  readonly fresh: Begun | undefined;
  readonly observed: number;
}

/** What `entry` holds in memory now, in bytes as counted: its body's too, while memory holds it. */
function holding(entry: Entry): number {
  return entry.held + (entry.text === undefined ? 0 : bodyBytes(entry.text));
}

export class PersonalViews {
  readonly #options: PersonalOptions;
  readonly #budget: number;
  /** Each view, by its key: the one used longest ago first. */
  readonly #entries = new Map<string, Entry>();
  /** The keys of each user's views, the one used longest ago first. */
  readonly #byUser = new Map<string, Set<string>>();
  /** What memory holds of the views, in bytes as counted. */
  #held = 0;
  /** When the views unused for `PERSONAL.unusedMs` were last let go of. */
  #swept = -Infinity;
  /** Whether the rows are trusted, and the revision they are held to (`RowTrust`). */
  readonly #trust: RowTrust;
  /**
   * The views whose rows the commit under way marked dirty, inside its transaction: marked once it
   * lands (`settled`), and not at all where it is let go of — the next commit marks them again.
   */
  #marking: Entry[] = [];
  /** The expiries of users' views (`expire`), an evaluation is held to (`expiredSince`). */
  readonly #expiries = new Expiries();
  /** When a view that read a table through a store was last used: evaluated, or answered. */
  #externalUsed = -Infinity;
  /** When the views' uses were last written to their rows (`idle`). */
  #usesKept = -Infinity;
  /**
   * When a view of each user's was last used, of the views kept or kept before (`Entry.observed`):
   * what tells the pump whether the user is within `RECENT_MS`, as the authority starts too.
   */
  readonly #usedBy = new Map<string, number>();

  constructor(options: PersonalOptions) {
    this.#options = options;
    this.#trust = new RowTrust(options.store, options.revision, options.untrusted);
    this.#budget = options.heldBytes ?? PERSONAL.heldBytes;
  }

  /** Holds `entry` as the one used last. */
  #remember(entry: Entry): void {
    this.#entries.set(entry.key, entry);
    let keys = this.#byUser.get(entry.user);
    if (keys === undefined) {
      keys = new Set();
      this.#byUser.set(entry.user, keys);
    }
    keys.add(entry.key);
    this.#held += holding(entry);
    const used = Math.max(this.#usedBy.get(entry.user) ?? -Infinity, entry.observed);
    this.#usedBy.set(entry.user, used);
    if (entry.external) this.#options.listener?.followed(entry.user, used);
  }

  /** Lets go of the view `key` in memory, and of the pump's job of it. */
  #forget(key: string): void {
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    this.#options.listener?.settled(key);
    this.#entries.delete(key);
    this.#held -= holding(entry);
    const keys = this.#byUser.get(entry.user);
    keys?.delete(key);
    if (keys?.size === 0) {
      this.#byUser.delete(entry.user);
      this.#usedBy.delete(entry.user);
    }
  }

  /** Tells of a write of the views' that failed, as a render's fault of `component`. */
  #failed(error: unknown, component: string, what: string): void {
    this.#options.report(error, { component, kind: 'render' }, `${what}: ${describeThrown(error)}`);
  }

  /**
   * Lets go of the views `keys`: their rows first, then what memory holds. A view whose row could
   * not be let go of stays, dirty — answered no more — its row marked dirty too; where that could
   * not be written either, nothing is trusted of the rows from then on (`RowTrust`).
   */
  #evict(keys: readonly string[]): void {
    const [first] = keys;
    if (first === undefined) return;
    const { store } = this.#options;
    try {
      store.delete(keys);
    } catch (error) {
      const component = this.#entries.get(first)?.root.component ?? '';
      this.#failed(error, component, 'A personal view could not be let go of');
      for (const key of keys) {
        const entry = this.#entries.get(key);
        if (entry !== undefined) entry.status = 'dirty';
        this.#options.listener?.unkept(key);
      }
      try {
        for (const key of keys) {
          store.dirty(key);
          const entry = this.#entries.get(key);
          if (entry !== undefined) entry.marked = true;
        }
      } catch {
        this.#trust.distrust();
      }
      return;
    }
    for (const key of keys) this.#forget(key);
  }

  /**
   * Holds what memory holds of the views to the budget: the bodies of those used longest ago let
   * go of first, but `keep`'s and those no row holds yet; then, where `whole`, those views
   * themselves, but `keep`.
   */
  #fit(keep: Entry | undefined, whole: boolean): void {
    for (const entry of this.#entries.values()) {
      if (this.#held <= this.#budget) return;
      if (entry !== keep && entry.persisted && entry.text !== undefined) {
        this.#held -= bodyBytes(entry.text);
        entry.text = undefined;
      }
    }
    if (!whole) return;
    const gone: string[] = [];
    let held = this.#held;
    for (const entry of this.#entries.values()) {
      if (held <= this.#budget) break;
      if (entry !== keep) {
        gone.push(entry.key);
        held -= holding(entry);
      }
    }
    this.#evict(gone);
  }

  /**
   * Writes `entry`'s row, after its render's answer, as it stands then — dirty, where a commit
   * made it so: of its status and clocks alone where its row holds its body and reads already
   * (`entry.persisted`), whole otherwise, of its reads' JSON (`kept`).
   */
  #persist(entry: Entry, kept: Kept): void {
    const { buildId, revision, store } = this.#options;
    // Taken by a view evaluated since, or let go of: what holds its key writes its own row.
    if (this.#trust.untrusted || this.#entries.get(entry.key) !== entry) return;
    try {
      const { observed } = entry;
      const now = revision();
      // Of a revision the rows are held to already — the commit's that marked the view, most often.
      const keep = this.#trust.keeping(now);
      if (entry.persisted) {
        store.touch(entry.key, entry, keep);
      } else {
        store.put(rowOf(entry, buildId, kept.dependencies), kept.text, keep);
        entry.persisted = true;
      }
      this.#trust.wrote(now);
      entry.observedKept = observed;
    } catch (error) {
      // Answered still while it is ready: a commit marks its key's row whatever wrote it last.
      this.#failed(error, entry.root.component, 'A personal view could not be kept');
    }
    this.#sweep();
  }

  /** Lets go of the views unused for `PERSONAL.unusedMs`, at most once in `PERSONAL.sweepMs`. */
  #sweep(): void {
    const now = this.#options.clock();
    if (now - this.#swept < PERSONAL.sweepMs) return;
    this.#swept = now;
    const unused = [...this.#entries.values()].filter(
      (each) => each.observed < now - PERSONAL.unusedMs,
    );
    this.#evict(unused.map((each) => each.key));
  }

  /**
   * Holds `view`, evaluated of the root of the view `of` — of its key, its user and its fence — as
   * that view, ready, where it may be kept (`keptOf`): what it is held and written as; it lets go of
   * the view kept before otherwise. In the place of the view it replaces (`replacing`), among those let go of
   * first, where no use made it: of an evaluation no request asked for; as the one used last
   * otherwise.
   */
  #install(
    of: Pick<Entry, 'fence' | 'key' | 'root' | 'user'>,
    view: View,
    { fresh, observed, rendered }: Clocks,
    replacing?: Entry,
  ): { readonly entry: Entry; readonly kept: Kept } | undefined {
    const { fence, key, root, user } = of;
    const { dependencies, status } = view;
    const kept = keptOf(view, root);
    if (
      kept === undefined ||
      dependencies === undefined ||
      (status !== 'rendered' && status !== 'forbidden')
    ) {
      this.#drop(key);
      return undefined;
    }
    const previous = this.#entries.get(key);
    // Of the row the view wrote before, where it shows and read what it did then, of its fence.
    const alike =
      previous?.persisted === true &&
      previous.fence === fence &&
      previous.text === kept.text &&
      previous.shows === view.status &&
      previous.digest === view.digest &&
      JSON.stringify(previous.dependencies.toJSON()) === kept.dependencies;
    const entry: Entry = {
      dependencies,
      digest: view.digest,
      external: dependencies.reads(this.#options.external),
      fence,
      fresh,
      held: kept.held,
      key,
      marked: false,
      observed,
      observedKept: alike ? previous.observedKept : -Infinity,
      persisted: alike,
      rendered,
      root,
      shows: status,
      status: 'ready',
      text: kept.text,
      user,
    };
    if (replacing === undefined) {
      this.#forget(key);
      this.#remember(entry);
    } else {
      // The same key's place in each order: that of its last use.
      this.#held += holding(entry) - holding(replacing);
      this.#entries.set(key, entry);
      this.#options.listener?.settled(key);
      if (entry.external) {
        this.#options.listener?.followed(user, this.#usedBy.get(user) ?? observed);
      }
    }
    return { entry, kept };
  }

  /** Lets go of the view `key`: a render showed it may be kept no more. */
  #drop(key: string): void {
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    // Answered no more, whatever comes of letting go of its row.
    entry.status = 'dirty';
    this.#evict([key]);
  }

  /**
   * Reads the rows a starting authority keeps (`chosenAtStart`), and lets go of the others, and of
   * those it cannot read.
   */
  #read(): void {
    const { external, store } = this.#options;
    const { gone } = chosenAtStart(store, this.#budget);
    if (gone.length > 0) store.delete(gone);
    const unread: string[] = [];
    const following = new Set<string>();
    const rows = store.rows();
    for (const row of rows) {
      const entry = entryOf(row, external);
      if (entry === undefined) {
        const { key } = row;
        if (typeof key === 'string') unread.push(key);
      } else {
        this.#remember(entry);
        if (entry.external) following.add(entry.user);
      }
    }
    if (unread.length > 0) store.delete(unread);
    // Of each user's latest use of any view, which a row read after the store's view may hold.
    for (const user of following) {
      const used = this.#usedBy.get(user);
      if (used !== undefined) this.#options.listener?.followed(user, used);
    }
  }

  /**
   * Tells the pump of each view dirty as the authority starts — of a user within `RECENT_MS` alone,
   * as of the views' uses, its wait counted from the view's last evaluation — and of each a new
   * build took of the last one's, due after its user's checks and marks: those this start took
   * (`warmed`), and those a start before it took that no life evaluated yet, which their rows keep
   * of no evaluation (`rendered` 0).
   */
  #tell(warmed: ReadonlySet<string>): void {
    const { listener } = this.#options;
    if (listener === undefined) return;
    for (const entry of this.#entries.values()) {
      if (entry.status !== 'dirty') continue;
      if (warmed.has(entry.key) || entry.rendered === 0) {
        listener.warm(entry);
      } else {
        listener.dirtied(entry, { loaded: true });
      }
    }
  }

  /** Writes each view's use to its row, where it moved since the row was written. */
  #keepUses(): void {
    if (this.#trust.untrusted) return;
    const used = [...this.#entries.values()].filter(
      (each) => each.persisted && each.observed !== each.observedKept,
    );
    const [first] = used;
    if (first === undefined) return;
    try {
      this.#options.store.observe(used);
    } catch (error) {
      this.#failed(error, first.root.component, 'The uses of personal views could not be kept');
      return;
    }
    for (const each of used) each.observedKept = each.observed;
  }

  /** How many views are kept, ready or dirty. */
  get size(): number {
    return this.#entries.size;
  }

  /**
   * Reads the views the store keeps, as the authority starts: none where a commit was made since
   * that held none to what it read — an authority's that knows nothing of them — and none of
   * another build, none unused for `PERSONAL.unusedMs`, none whose key is not its own; past what is
   * kept and what memory holds, those used longest ago are let go of before any is read. A view
   * that read a table through a store is kept as any: of no evaluation in this life
   * (`Entry.fresh`), its first answer reads the logs first, from the place kept of each.
   */
  load(): void {
    const { buildId, clock, components, revision, store } = this.#options;
    const now = clock();
    let warmed: ReadonlySet<string> = new Set();
    if (store.any()) {
      if (store.revision() === revision()) {
        warmed = warmedAtStart(store, { buildId, components, now });
        store.sweep(buildId, now - PERSONAL.unusedMs);
      } else {
        store.clear();
      }
    }
    this.#read();
    this.#trust.read();
    // Of the characters JavaScript counts, which SQLite counts fewer of beyond the first plane.
    this.#fit(undefined, true);
    this.#swept = now;
    this.#usesKept = now;
    this.#tell(warmed);
  }

  /** The user's view of `root` the authority keeps, ready or dirty; none where it keeps none. */
  find(user: string, root: Root): Entry | undefined {
    return this.#entries.get(personalKey(this.#options.buildId, user, root));
  }

  /**
   * What `entry` shows, read of its row where memory let go of it — and held again where the
   * budget holds it, others' bodies let go of first; none where there is none.
   */
  body(entry: Entry): Body | undefined {
    try {
      let { text } = entry;
      if (text === undefined) {
        text = this.#options.store.body(entry.key);
        if (text === undefined) return undefined;
        entry.text = text;
        this.#held += bodyBytes(text);
        this.#fit(entry, false);
        if (this.#held > this.#budget) {
          this.#held -= bodyBytes(text);
          entry.text = undefined;
        }
      }
      return JSON.parse(text) as Body;
    } catch {
      return undefined;
    }
  }

  /** Notes that `entry` was answered now: the one used last. */
  used(entry: Entry): void {
    entry.observed = this.#options.clock();
    this.#usedBy.set(entry.user, entry.observed);
    if (entry.external) {
      this.#externalUsed = entry.observed;
      this.#options.listener?.followed(entry.user, entry.observed);
    }
    this.#entries.delete(entry.key);
    this.#entries.set(entry.key, entry);
    const keys = this.#byUser.get(entry.user);
    keys?.delete(entry.key);
    keys?.add(entry.key);
  }

  /**
   * Keeps `view`, which a render of `root` for `session` evaluated — the oldest of it at `rendered`
   * — as the user's, ready, under the fence the render presented, where it may be kept (`keptOf`):
   * of the application's own session alone, and of an answer that goes out, which the caller made
   * already. Its row is written after
   * the answer (`later`). A view that may not be kept lets go of the one kept before; a view the
   * session was refused, which is the session's and not the user's, changes nothing.
   */
  record(session: Session, root: Root, view: View, evaluated: Evaluated): void {
    if (session.key === undefined || view.status === 'unauthenticated') return;
    const { fence, fresh, later, rendered } = evaluated;
    const { buildId, clock, metrics } = this.#options;
    const key = personalKey(buildId, session.userId, root);
    const installed = this.#install({ fence, key, root, user: session.userId }, view, {
      fresh,
      observed: clock(),
      rendered,
    });
    if (installed === undefined) return;
    const { entry, kept } = installed;
    if (entry.external) this.#externalUsed = entry.observed;
    this.#evict(excessOf(this.#byUser.get(entry.user), this.#entries));
    this.#fit(entry, true);
    metrics.personalRecorded += 1;
    later(() => {
      this.#persist(entry, kept);
      return Promise.resolve();
    });
  }

  /**
   * Keeps `view`, which a render no request asked for evaluated of `entry`'s root for its user —
   * the pump's, or an event stream's (`personal-render.ts`) — in `entry`'s place, where it is the
   * view kept still: ready, its row written at once, of the use the view had last, which no such
   * evaluation is, and of its fence, which no such evaluation was presented. A view that may not be kept lets go of the one kept.
   */
  rerecord(entry: Entry, view: View, { fresh, rendered }: Omit<Clocks, 'observed'>): void {
    const clocks = { fresh, observed: entry.observed, rendered };
    const installed = this.#install(entry, view, clocks, entry);
    if (installed === undefined) return;
    this.#fit(installed.entry, true);
    this.#persist(installed.entry, installed.kept);
  }

  /** When a view of `user`'s was last used, of the views kept: none of a user of none. */
  lastUse(user: string): number | undefined {
    return this.#usedBy.get(user);
  }

  /**
   * Makes the rows trusted again, where they are not (`distrust`): every row written dirty and the
   * database's revision kept, together, which throws where the storage refuses it. A view
   * evaluated meanwhile wrote no row, so no row is answered after a start until its view is written
   * again; the views in memory are as they were, those dirty now of a mark that landed.
   */
  retrust(): void {
    if (!this.#trust.retrust()) return;
    for (const entry of this.#entries.values()) {
      if (entry.status === 'dirty') entry.marked = true;
    }
  }

  /** Whether a view of `user`'s that read a table through a store is kept: of 64 at most. */
  follows(user: string): boolean {
    const keys = this.#byUser.get(user);
    if (keys === undefined) return false;
    for (const key of keys) {
      if (this.#entries.get(key)?.external === true) return true;
    }
    return false;
  }

  /** The views of `user`'s a commit or an expiry made dirty. */
  dirtyOf(user: string): readonly Entry[] {
    const dirty: Entry[] = [];
    const keys = this.#byUser.get(user);
    if (keys === undefined) return dirty;
    for (const key of keys) {
      const entry = this.#entries.get(key);
      if (entry?.status === 'dirty') dirty.push(entry);
    }
    return dirty;
  }

  /** The view kept by `key`, ready or dirty; none of a key of no view kept. */
  byKey(key: string): Entry | undefined {
    return this.#entries.get(key);
  }

  /** Lets go of the view kept by `key`: the pump's evaluation of it refused, or faulted too often. */
  dropKey(key: string): void {
    this.#drop(key);
  }

  /**
   * Marks the view kept by `key` dirty, its row with it: a check of it faulted, so no life of the
   * authority answers what is kept of it — its next use evaluates it in its turn, and the pump as a
   * mark's, of no memo. A row that could not be marked leaves the rows untrusted (`distrust`).
   */
  markKey(key: string): void {
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    if (entry.status === 'ready') this.#options.metrics.personalDirtied += 1;
    entry.status = 'dirty';
    try {
      this.#options.store.dirty(key);
      entry.marked = true;
    } catch {
      this.#trust.distrust();
    }
    this.#options.listener?.dirtied(entry, { whole: true });
  }

  /** Whether `entry` went unused for `PERSONAL.unusedMs`: no evaluation of it is wanted. */
  unused(entry: Entry): boolean {
    return entry.observed < this.#options.clock() - PERSONAL.unusedMs;
  }

  /**
   * What the pump does once nothing is due: the views' uses written to their rows, at most once in
   * `PERSONAL.sweepMs` — an answer writes nothing — and the views unused for `PERSONAL.unusedMs`
   * let go of, as often (`#sweep`, which a write after an answer runs too).
   */
  idle(): void {
    const now = this.#options.clock();
    if (now - this.#usesKept >= PERSONAL.sweepMs) {
      this.#usesKept = now;
      this.#keepUses();
    }
    this.#sweep();
  }

  /** Lets go of the user's view of `root`: a render of it was refused, which leaves none to keep. */
  drop(session: Session, root: Root): void {
    if (session.key !== undefined) {
      this.#drop(personalKey(this.#options.buildId, session.userId, root));
    }
  }

  /**
   * Holds the views to a commit of `rows`, at `revision`, inside its transaction: each ready view
   * that read what the rows change is dirty from the commit on, and so is its key's row, whatever
   * view wrote it last; and the commit is the last that held the views to what they read.
   */
  committed(rows: readonly RowChange[], revision: number): void {
    // A commit before it whose transaction was let go of marked nothing that landed, nor kept.
    this.#marking = [];
    if (this.#entries.size === 0) {
      this.#trust.commit(undefined);
      return;
    }
    const { listener, metrics, store } = this.#options;
    if (rows.length > 0) {
      for (const entry of this.#entries.values()) {
        // A dirty view whose row no landed write marked is marked again.
        if (entry.marked || !entry.dependencies.changedBy(rows)) continue;
        if (entry.status === 'ready') metrics.personalDirtied += 1;
        entry.status = 'dirty';
        store.dirty(entry.key);
        this.#marking.push(entry);
        listener?.dirtied(entry);
      }
    }
    this.#trust.commit(revision);
  }

  /**
   * Whether a view that read a table through a store was used within the memo's while
   * (`MEMO_TTL_MS`): what keeps the stores' logs read at the streams' pace, as a live rendering of
   * the memo's does (`externalTailOf`), so that its next answer has a read to stand on.
   */
  warm(): boolean {
    return this.#options.clock() - this.#externalUsed < MEMO_TTL_MS;
  }

  /** The commit whose transaction held the views landed: the rows it marked say so, and its revision. */
  settled(): void {
    for (const entry of this.#marking) entry.marked = true;
    this.#marking = [];
    this.#trust.landed();
  }

  /** How many expiries were made: what an evaluation notes as it begins (`expiredSince`). */
  get expiries(): number {
    return this.#expiries.count;
  }

  /**
   * Marks every view of `user` dirty, its row with it, at once: what the application's server says
   * of a user whose access or data it changed itself (`expireKept`) — no view of the user is
   * answered of what was kept before, whatever it read, until each is evaluated again. An
   * evaluation under way as it is made, which may have read what changed, keeps nothing
   * (`expiredSince`).
   */
  expire(user: string): void {
    this.#expiries.expire(user);
    const { listener, metrics, store } = this.#options;
    const keys = this.#byUser.get(user);
    if (keys !== undefined) {
      for (const key of keys) {
        const entry = this.#entries.get(key);
        if (entry === undefined) continue;
        if (entry.status === 'ready') {
          entry.status = 'dirty';
          metrics.personalDirtied += 1;
        }
        // Of what the memo may hold of the user from before what the expiry was of: none of it.
        listener?.dirtied(entry, { whole: true });
      }
    }
    // Every row of the user's, written or not: one written after its answer is written dirty. Where
    // the statement fails, each view stays dirty, unmarked — marked again by the next commit that
    // changes what it read, or the next expiry — and no commit from then on keeps the revision.
    try {
      store.dirtyOf(user);
    } catch (error) {
      this.#trust.distrust();
      throw error;
    }
    if (keys === undefined) return;
    for (const key of keys) {
      const entry = this.#entries.get(key);
      if (entry !== undefined) entry.marked = true;
    }
  }

  /**
   * Whether `user` was expired since an evaluation began, when `expiries` had been made: what it
   * read may be what the expiry was of, and its view is not kept.
   */
  expiredSince(user: string, expiries: number): boolean {
    return this.#expiries.since(user, expiries);
  }
}
