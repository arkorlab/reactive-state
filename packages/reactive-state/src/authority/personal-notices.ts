import { assertedSessionOf } from '../asserted.ts';
import { sessionTag } from './bindings.ts';
import type { AuthorityEngine } from './engine.ts';
import { describeThrown } from './errors.ts';
import { rootKeyTagged } from './frames.ts';
import type { Core, Session } from './model.ts';
import type { Keeping } from './personal-answer.ts';
import type { Entry } from './personal-entry.ts';
import { lastsAt } from './sessions.ts';
import type { Root } from './views.ts';

/**
 * What a user's open event streams are told of the views the authority keeps for the user
 * (`personal-views.ts`): that one changed — by the key of the root's frames for each stream's
 * session, and the view's digest; no component, no props, nothing it shows — so that a page can
 * tell its copies of a root it does not show, the browser's and the deployment's cache's, for old.
 *
 * A notice is told where an evaluation by this build of a view kept for the user — the pump's
 * behind a mark or a check, an event stream's render taken as the view, a kept render's in its
 * turn — keeps it otherwise than it showed (`told`); and, of the digest `''`, wherever a view this
 * build evaluated stops being kept, for any reason (`LettingGo`): the bounds, the budget, the seven
 * days, its third fault, a refusal, an expiry as it ran, an evaluation that may be kept no more —
 * the root is covered no more, and its next evaluation is a first one; and of one whose let-go the
 * storage refused, left in place, dirty and answered no more — once a view, and the next view kept
 * in its place tells its digest. None is told of a view's first evaluation; of a view a new build took of the last
 * one's, which no evaluation of this build's showed (`rendered` 0), nor of the rows the registry
 * lets go of as it reads them; of one evaluated alike; nor of a mark alone, which makes a view
 * answered no more and has it evaluated, whose evaluation tells where it shows otherwise. A
 * stream's opening tells nothing by itself: its render, taken as the view, tells as any does.
 *
 * Each notice is counted for its user (`notice-counts.ts`): each user's count is its own, under an
 * id made at random as the count is made (`life`) — of every notice, and of those a page calls
 * `forget` for (`changed`): a view that changed, not one let go of, nor one kept again after it —
 * and moves on whether or not a stream of the user's is open, so that a stream opened again — each
 * is renewed every five minutes — says a count past the page's where the page missed one, and a
 * page whose frames carry a count under the one its first stream opens with knows it missed some
 * before, and whether it would have called for it. The counts of the 10,000 users told,
 * listened to or answered a frame last are kept, the others let go of; a user let go of is counted
 * anew from none, under another id, as every user is in another life of the authority: a page whose
 * mark is of another id knows it may have missed notices, and no value of one user's count is ever
 * said to another.
 *
 * A stream registers once, as it opens, of its session (`listenedOf`), and lets go as it ends: of a
 * session of the application's own, by the user its server asserted — streams the admission bounds,
 * 256 a user and 4,096 in all (`stream-admission.ts`). A demo session, whose user anybody may sign
 * in as, and a visitor of none get no listener. A stream says no notice once its session lasts no
 * more — ended by the application's server, or past its `expires`: `tell` tells it nothing, and lets
 * its listener go, and a host asks the same before it says a bare notice it owed (`Listened.pay`).
 * The count moves all the same, so that a page that signs in again sees it.
 *
 * A storage fault met as a notice is told or paid — the revision, or whether a key was ended, could
 * not be read — leaves no call it is met in: it is said once, through the authority's report, until
 * a read goes again (`#read`). A stream whose session could not be verified, or of a notice whose
 * revision could not be read, is told nothing — nothing is said to a session the authority could
 * not verify — and kept: it owes its reader the bare notice of it, a miss, paid as any owed one is,
 * once the session is read to last, of the revision as it is paid where it had none.
 */

/**
 * How many keys of views told `''` of are remembered until a view of each is kept again, those told
 * longest ago going first.
 */
const NOTICES = { gone: 10_000 } as const;

/**
 * A notice, as a stream says it (`event: notice`): the id of the user's count (`life`), the count of
 * every notice (`seq`) and of those a page calls for (`changed`, `notice-counts.ts`), and the
 * database's revision as it was told — and, of a view that changed, the key of its root's frames
 * for the stream's session and the view's digest, `''` where nothing is kept of it. A bare notice,
 * of neither, says the counts alone, and the revision then: what a stream says as it opens, and in
 * place of the notices a client that reads slowly was not sent.
 */
export interface Notice {
  readonly life: string;
  readonly seq: number;
  readonly changed: number;
  readonly revision: number;
  readonly rootKey?: string;
  readonly digest?: string;
}

/**
 * What a stream is told each notice of its user's by: the notice bare — all a stream that owes its
 * reader one needs — and how the notice named is made, the key of the root's frames for the
 * stream's session among it, which only a stream that says it now asks for; or no `named`, where
 * the notice is withheld from the stream — its session could not be verified, or the revision read
 * — which owes its reader the bare notice then, its revision `NaN` where it was not read.
 */
export type NoticeListener = (bare: Notice, named: (() => Notice) | undefined) => void;

/**
 * What a stream does with a bare notice it owes its reader (`Listened.pay`): says it (`say`), of the
 * revision as it is paid where it had none, where the session it registered under still lasts;
 * lets it go (`drop`) where the session lasts no more; keeps it owed (`keep`) where that, or the
 * revision, could not be read.
 */
export type Paid =
  | { readonly kind: 'drop' }
  | { readonly kind: 'keep' }
  | { readonly kind: 'say'; readonly notice: Notice };

/**
 * A stream's registration: the bare notice it opens with — owed its reader as it opens, its
 * revision `NaN` where it could not be read — what it does with a bare notice it owes its reader
 * (`pay`, `Paid`), and how it lets go.
 */
export interface Listened {
  readonly opened: Notice;
  readonly pay: (owed: Notice) => Paid;
  readonly stop: () => void;
}

/**
 * One stream's listener, the session it was opened for, and that session's tag (`sessionTag`),
 * made once as it listens, of which the key of a root's frames for the session is made.
 */
interface Listening {
  readonly listener: NoticeListener;
  readonly session: Session;
  readonly tag: string;
}

/** The text a stream says `notice` as: the same on each host (`sse.ts`, `cloudflare/stream.ts`). */
export function noticeEvent(notice: Notice): string {
  return `event: notice\ndata: ${JSON.stringify({ notice })}\n\n`;
}

/**
 * What a notice read of whether each key was ended, once a key: when its end lasts until, as read;
 * none of a key whose read the storage refused.
 */
type Ended = Map<string, { readonly value: number | undefined } | undefined>;

/** The listeners of each user's open streams, who are told of the views that changed of each. */
export class PersonalNotices {
  readonly #core: Pick<
    Core,
    'clock' | 'db' | 'metrics' | 'noticeCounts' | 'registry' | 'report' | 'secret'
  >;
  /** The listeners of each user's open streams; a user's entry goes with the last of them. */
  readonly #listening = new Map<string, Set<Listening>>();
  /**
   * The views told `''` of as answerable no more (`unanswered`): each once, however often a view
   * left in place has its let-go refused again; and the next view kept in its place tells its
   * digest, whatever it is (`told`).
   */
  readonly #unanswered = new WeakSet<Entry>();
  /**
   * The keys of the views told `''` of, kept by no view since — the first keep of one tells the
   * digest it keeps (`keptAnew`) — of the 10,000 told last; one let go of from here is not told at
   * its next keep, nor is any by an authority started again.
   */
  readonly #gone = new Set<string>();
  /** The reads whose fault was said, of each kind, and none of it went since: said no more. */
  readonly #faulted = new Set<string>();

  constructor(core: Core) {
    this.#core = core;
    // A user's count is let go of while none of the user's streams listens alone.
    core.noticeCounts.keepWhile((user) => this.#listening.has(user));
  }

  /**
   * What `read` answers, a read of the authority's storage of the kind `what`; none where the
   * storage refused it, which is said through the authority's report once, until a read of the kind
   * goes again.
   */
  #read<T>(what: string, read: () => T): { readonly value: T } | undefined {
    try {
      const value = read();
      this.#faulted.delete(what);
      return { value };
    } catch (error) {
      if (!this.#faulted.has(what)) {
        this.#faulted.add(what);
        this.#core.report(
          error,
          { kind: 'log' },
          `A notice of a user's views could not read ${what}, and is owed: ${describeThrown(error)}`,
        );
      }
      return undefined;
    }
  }

  /** The database's revision now; `NaN` where it could not be read (`#read`). */
  #revision(): number {
    return this.#read('the revision', () => this.#core.db.revision())?.value ?? NaN;
  }

  /**
   * Whether the assertion `session` a stream registered under still lasts (`lastsAt`, the rule
   * `Sessions.current` holds a session to): its own `expires`, by the authority's clock, in memory;
   * and its key not ended since — one statement, the ended keys read by the key, once a key in
   * `ended`, which one notice shares among its listeners. Nothing where that read was refused: a
   * session that could not be verified is no session ended.
   */
  #lasts(session: Session, ended: Ended): boolean | undefined {
    const { key } = session;
    if (key === undefined) return false;
    if (!ended.has(key)) {
      ended.set(
        key,
        this.#read("whether a session's key was ended", () => this.#core.db.endedUntil(key)),
      );
    }
    const until = ended.get(key);
    return until === undefined ? undefined : lastsAt(session, this.#core.clock(), until.value);
  }

  /** What a stream of `session` does with the bare notice `owed` it owes its reader (`Paid`). */
  #paid(session: Session, owed: Notice): Paid {
    const lasts = this.#lasts(session, new Map());
    if (lasts === undefined) return { kind: 'keep' };
    if (!lasts) return { kind: 'drop' };
    const revision = Number.isNaN(owed.revision) ? this.#revision() : owed.revision;
    return Number.isNaN(revision)
      ? { kind: 'keep' }
      : { kind: 'say', notice: { ...owed, revision } };
  }

  /**
   * Registers `listener` for a stream of `session`, an asserted session that lasts: told each
   * notice of the session's user from now on, until it stops. Answers the bare notice the stream
   * opens with: the user's counts — made here where none is kept, so that the notices after it are
   * of the same id — and the revision now.
   */
  listen(session: Session, listener: NoticeListener): Listened {
    const user = session.userId;
    let listening = this.#listening.get(user);
    if (listening === undefined) {
      listening = new Set();
      this.#listening.set(user, listening);
    }
    const own: Listening = { listener, session, tag: sessionTag(this.#core.secret, session.id) };
    const held = listening;
    held.add(own);
    const { changed, life, seq } = this.#core.noticeCounts.of(user);
    return {
      opened: { life, seq, changed, revision: this.#revision() },
      pay: (owed) => this.#paid(session, owed),
      stop: () => {
        held.delete(own);
        if (held.size === 0 && this.#listening.get(user) === held) {
          this.#listening.delete(user);
        }
      },
    };
  }

  /**
   * Tells each open stream of `user`'s whose session still lasts that the user's view of `root`
   * changed, of `shown` — the view's digest, `''` where nothing is kept of it — and counts it,
   * whether or not a stream is told: among those a page calls for too, where `calls` — a view whose
   * digest or status changed, not one let go of, nor one kept again after it (`NoticeCounts`). Each
   * stream is handed the notice bare, and how it is made named: the key of the root's frames for
   * its session, made once a session and only where a stream asks for it — one that owes its reader
   * the bare notice alone, as a full one does, has nothing made for it. Whether a session lasts is asked once a session (`#lasts`): a stream whose
   * session lasts no more is told nothing, and its listener let go; the stream itself ends as it
   * next reads, which its session's end or expiry has it do. A listener that throws is passed
   * over: its stream's failure is its own.
   */
  tell(user: string, root: Root, shown: string, calls: boolean): void {
    const { changed, life, seq } = this.#core.noticeCounts.next(user, calls);
    this.#core.metrics.personalNoticed += 1;
    const listening = this.#listening.get(user);
    if (listening === undefined) return;
    const bare: Notice = { life, seq, changed, revision: this.#revision() };
    const ended: Ended = new Map();
    const keys = new Map<string, string>();
    for (const each of listening) {
      const { listener, session, tag } = each;
      const lasts = this.#lasts(session, ended);
      if (lasts === false) {
        listening.delete(each);
        continue;
      }
      // Withheld where the session, or the revision, could not be read: owed the stream's reader.
      const withheld = lasts === undefined || Number.isNaN(bare.revision);
      const named = (): Notice => {
        const rootKey =
          keys.get(session.id) ?? rootKeyTagged(tag, root, this.#core.registry.buildId);
        keys.set(session.id, rootKey);
        return { ...bare, rootKey, digest: shown };
      };
      try {
        listener(bare, withheld ? undefined : named);
      } catch {
        // A stream that cannot be written to is ending: the rest are told all the same.
      }
    }
    if (listening.size === 0) this.#listening.delete(user);
  }

  /**
   * Tells `''` of `entry`'s root, as answerable no more — no change a page calls for: once an entry
   * (`#unanswered`); and remembers its key until a view of it is kept again (`#gone`).
   */
  unanswered(entry: Entry): void {
    if (this.#unanswered.has(entry)) return;
    this.#unanswered.add(entry);
    this.#gone.delete(entry.key);
    this.#gone.add(entry.key);
    if (this.#gone.size > NOTICES.gone) {
      const [oldest] = this.#gone;
      if (oldest !== undefined) this.#gone.delete(oldest);
    }
    this.tell(entry.user, entry.root, '', false);
  }

  /**
   * A view of `key` is kept again: forgets it of the keys told `''` of (`#gone`). Answers whether
   * it was one, of which the keep tells its digest.
   */
  kept(key: string): boolean {
    return this.#gone.delete(key);
  }

  /**
   * Tells the digest of `now`, a view kept where none was, where its key was told `''` of and no
   * view kept since (`#gone`): the root is covered again, of this digest — no change a page calls
   * for. Nothing of a key never told `''`, or forgotten since: a first evaluation tells nothing.
   */
  keptAnew(now: Entry): void {
    if (this.kept(now.key)) this.tell(now.user, now.root, now.digest, false);
  }

  /**
   * The session `resolve` answers, of the authority's storage; none where the storage refused its
   * reads (`#read`): a stream of it registers no listener, and learns of what it missed by the count
   * of the one it opens with as it is opened again.
   */
  sessionOf(resolve: () => Session | undefined): Session | undefined {
    return this.#read('a session', resolve)?.value;
  }

  /** Whether `''` was told of `entry`, as answerable no more (`unanswered`). */
  toldUnanswered(entry: Entry): boolean {
    return this.#unanswered.has(entry);
  }

  /** Lets go of every listener: the authority is closing. */
  clear(): void {
    this.#listening.clear();
  }
}

/**
 * Tells `before`'s user of an evaluation of its root, by this build, that kept it otherwise than
 * `before` showed — or kept it again after `''` was told of `before`, answerable no more — of the
 * digest kept now: among the notices a page calls for where it changed, not where it was kept again
 * (`NoticeCounts`). Nothing where no view was kept before, a first evaluation; where `before` was
 * no evaluation of this build's, a view a new build took (`rendered` 0); where the evaluation kept
 * nothing new — a render the session was refused, which is the session's, or one that left
 * `before` in place, dirty, whose let-go the registry tells of (`LettingGo`); where it shows as
 * `before` did; and where it let the view go, which the registry's let-go tells of too.
 */
export function told(
  { notices, personal }: Pick<Keeping, 'notices' | 'personal'>,
  before: Entry | undefined,
): void {
  if (before === undefined || before.rendered === 0) return;
  const now = personal.byKey(before.key);
  if (now === undefined || now === before) return;
  // First: a keep forgets its key of those told `''` of, whatever it then tells. A view kept again
  // after `''` is no change a page calls for: its first keep after it.
  const keptAgain = notices.kept(now.key) || notices.toldUnanswered(before);
  if (keptAgain || now.digest !== before.digest || now.shows !== before.shows) {
    notices.tell(before.user, before.root, now.digest, !keptAgain);
  }
}

/**
 * Tells `user` of the view a kept render kept of `root` where none was kept — the first keep of
 * the root — where `''` was told of the root, by this build in this life, and no view of it kept
 * since (`PersonalNotices.keptAnew`): the root is covered again, of the digest kept, which a page
 * that let go of its copies reads as the root kept again. Nothing of a root never told `''`: a
 * plain first evaluation tells nothing.
 */
export function keptAnew(
  { notices, personal }: Pick<Keeping, 'notices' | 'personal'>,
  user: string,
  root: Root,
): void {
  const now = personal.find(user, root);
  if (now?.status === 'ready') notices.keptAnew(now);
}

/**
 * What tells a user's streams `''` of each view of theirs that is no longer answerable as it was,
 * whatever made it so (`PersonalNotices.unanswered`, once a view): one the registry let go of — the
 * bounds, the budget, the seven days, a refusal, an expiry as it ran, its third fault, an
 * evaluation that may be kept no more — of the `settled` its listener is told of a view kept again
 * or let go of; and one whose let-go the storage refused, left in place, dirty and answered no
 * more, of the `unkept` it is told then. Each is read once the synchronous section that told of it
 * is over — so that a view let go of and kept anew in it, as a render keeps its own in place of
 * the one before, tells only what holds then (`told`). Of a view this build evaluated alone
 * (`rendered` not 0), and of none until the registry has read its rows as the authority starts
 * (`started`).
 */
export class LettingGo {
  readonly #notices: PersonalNotices;
  readonly #find: (key: string) => Entry | undefined;
  /** The views told of in the synchronous section under way, by key, as they were first. */
  #pending = new Map<string, Entry>();
  /** Of those, the keys of the views left in place, whose let-go the storage refused. */
  #inPlace = new Set<string>();
  #started = false;

  constructor(notices: PersonalNotices, find: (key: string) => Entry | undefined) {
    this.#notices = notices;
    this.#find = find;
  }

  /**
   * Tells `''` of each view told of since that is answerable as it was no more: no view holds its
   * key now, or it was left in place, dirty, its let-go refused.
   */
  #flush(): void {
    const pending = this.#pending;
    const inPlace = this.#inPlace;
    this.#pending = new Map();
    this.#inPlace = new Set();
    for (const [key, entry] of pending) {
      const now = this.#find(key);
      if (now === undefined || (now === entry && inPlace.has(key))) {
        this.#notices.unanswered(entry);
      }
    }
  }

  /** Notes the view of `key` as it is now, to be read once the section is over. */
  #note(key: string): void {
    if (!this.#started || this.#pending.has(key)) return;
    const entry = this.#find(key);
    if (entry === undefined || entry.rendered === 0) return;
    if (this.#pending.size === 0) {
      queueMicrotask(() => {
        this.#flush();
      });
    }
    this.#pending.set(key, entry);
  }

  /** The view of `key` was kept again, or is being let go of: read once the section is over. */
  settled(key: string): void {
    this.#note(key);
  }

  /** The storage refused the let-go of the view of `key`, left in place, answered no more. */
  unkept(key: string): void {
    this.#note(key);
    if (this.#pending.has(key)) this.#inPlace.add(key);
  }

  /** The registry has read its rows: what it lets go of from now on is told of. */
  started(): void {
    this.#started = true;
  }
}

/** What `listenedOf` reads of each engine its constructor registered (`noticing`). */
interface Noticing {
  readonly notices: PersonalNotices;
  /** The session a stream presents, while it lasts (`Sessions.resolve`). */
  readonly resolve: (id: unknown) => Session | undefined;
}

/** Each engine's notices, and how it resolves a session, as its constructor registered them. */
const ENGINES = new WeakMap<AuthorityEngine, Noticing>();

/**
 * Registers `engine`'s notices, and how it resolves a session, for its streams to listen by
 * (`listenedOf`): a function of this module and not a method of the engine, as `engineNow` is —
 * the package's entries export the class by name and not this, so no application reaches it.
 */
export function noticing(
  engine: AuthorityEngine,
  notices: PersonalNotices,
  resolve: Noticing['resolve'],
): void {
  ENGINES.set(engine, { notices, resolve });
}

/**
 * A stream's listener of the notices of its session's user, registered (`PersonalNotices.listen`):
 * of a session of the application's own that lasts; none of a demo session, a visitor of none, a
 * session that ended or expired, or an engine no constructor registered — a stand-in a test makes.
 */
export function listenedOf(
  engine: AuthorityEngine,
  sessionId: unknown,
  listener: NoticeListener,
): Listened | undefined {
  const registered = ENGINES.get(engine);
  if (registered === undefined || assertedSessionOf(sessionId) === undefined) return undefined;
  const session = registered.notices.sessionOf(() => registered.resolve(sessionId));
  return session?.key === undefined ? undefined : registered.notices.listen(session, listener);
}
