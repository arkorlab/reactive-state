import { assertedSessionOf } from '../asserted.ts';
import type { AuthorityEngine } from '../authority/engine.ts';
import { AuthorityError, signInFirst } from '../authority/errors.ts';
import { assertLiveStreamRoom, VisitorStreams } from '../authority/live-stream-capacity.ts';
import type { CommitEvent, Watched } from '../authority/model.ts';
import {
  type Listened,
  listenedOf,
  type Notice,
  noticeEvent,
  type Paid,
} from '../authority/personal-notices.ts';
import { endedResource, engineNow } from '../authority/sessions.ts';
import { holderOf, holderRefused } from '../authority/stream-admission.ts';
import type { SessionId } from '../client/contract.ts';
import { REVOKING_STATUSES } from '../status.ts';
import { OpenStreams, StreamProbes } from './stream-probe.ts';

/**
 * A session's server-sent events for a page's root, by the subscription its frame was issued with,
 * as the Durable Object hands them over its RPC: a byte stream the caller pipes into its response,
 * written as the Node authority writes its own (`authority/sse.ts`) — a comment as it opens; a
 * `frame` event saying the revision of a render of the root that shows something other than the
 * page does, at once where the first render already does; `revoked` when the session ends; and a
 * heartbeat comment whenever it has said nothing for a while.
 *
 * The stream is pulled. Each pull waits for a commit that may change what the root renders, and
 * then renders the root as it is now, once: commits that landed while the reader was busy come
 * together in that one render, so a slow reader is told of the newest render rather than of every
 * one in between. A render that shows what the page shows says nothing, and the pull waits again —
 * for the heartbeat too, which is due an interval after the stream last said anything, however
 * many commits came between. The wait holds nothing of the engine, whose queue every request of
 * the object joins; only the render does, for as long as a render takes. A commit counts where it
 * changed what the root's last render read — a record, a query's answer, the session — or where it
 * came while a render was under way, which may not show it; another project's write wakes nothing.
 *
 * No commit says that a session expired, so a wait also ends when the session does: the root is
 * rendered once more then, which a session that ended answers with `revoked`, and the stream ends
 * whatever the render says, as the Node authority's does. An asserted session's stream is renewed
 * then instead (`renew`), rendered by nobody here: its page opens it again at once, through the
 * application's route, which asks the application whether its session still stands. A pull waits
 * for the first of the three. If a probe fills the queue while the reader is paused, only the
 * session's expiry stays scheduled until the next pull.
 *
 * A render waits in the engine's queue, so one begun before the expiry can run after it, where the
 * engine refuses the session as it refuses one that ended. An asserted session's render refused
 * once the session's own expiry has come is the expiry's and not an end: the stream is renewed then
 * as well.
 *
 * An asserted session's stream is told of its user's views that changed (`personal-notices.ts`),
 * and says each as a `notice` outside the pull, as it is told — which, as any text said, leaves the
 * heartbeat an interval on — after the bare one it says as it opens, past its first frame. A notice
 * that comes while the reader has yet to take what it was sent is dropped, and a bare one owed in
 * its place: the first thing the stream says after, before a frame, a heartbeat or anything else,
 * and said as soon as the reader takes what it was sent — but where a render of the root is under
 * way as it does: the pull is that render's then, and begins again as it settles, so what is owed
 * is said then, before its frame, the render bounded by the evaluation's timeout once its turn in
 * the engine's queue comes. A pull is the one word a stream has that
 * its reader took what was queued, and one kept waiting hears none: so a notice said outside the
 * pull ends it, as a frame does — and so does a heartbeat said outside it to find a reader gone
 * (`beat`) — and the stream pulls again as the reader takes it: the pull that then begins says
 * what is owed. A stream says no notice once its session lasts no more:
 * what is owed is let go of then, and the stream goes on to `revoked`, or `renew`, as it would.
 *
 * Before a stream past its session's cap is refused, each of the session's streams here is written a
 * heartbeat outside its pull, once a second at most, and the stream, with any other asked for
 * meanwhile, waits a moment for places given back (`stream-probe.ts`): the Function a browser leaves
 * does not see it go, and a stream whose reader left fails on that write and gives its place back,
 * which it would otherwise hold until its own heartbeat.
 */

/** How long a stream says nothing before it says it is alive, under what proxies close idle at. */
const HEARTBEAT_MS = 15_000;
const HEARTBEAT = ': heartbeat\n\n';
const LONGEST_TIMER_MS = 2_147_483_647;
/**
 * What a stream says as it opens, which no client reads as an event: what stands between the
 * object and the browser — the application's route, a Function, an edge — may hold the headers
 * back until the body's first bytes, which would otherwise be the first heartbeat's.
 */
const OPENING = ': open\n\n';

const encoder = new TextEncoder();

function event(name: string, data: unknown): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * What a `frame` event says: the revision and the digest of a render that shows something other
 * than the page does, and nothing more, as the Node authority's does. The page renders its root
 * again itself, through the application's own route, so a commit costs the stream no more than that
 * there is something newer to show — or, at the revision the page shows, that it shows otherwise.
 */
function announcement(watched: Watched): {
  readonly frame: { readonly digest: string; readonly revision: number };
} {
  return { frame: { digest: watched.digest, revision: watched.revision } };
}

/**
 * What a wait for the next commit ended with: `said` where the stream said a heartbeat outside the
 * pull (`beat`), after which the next one is due an interval later.
 */
type Woken = 'commit' | 'ended' | 'expired' | 'heartbeat' | 'said';

/** What one open stream follows, and where it is counted. */
interface Following {
  readonly engine: AuthorityEngine;
  readonly sessionId: SessionId;
  /** Whose places the stream is counted among (`holderOf`); none where its admission says none. */
  readonly holder: string | undefined;
  /** The signed subscription of the root, as the page's frame was issued with it. */
  readonly subscription: string;
  readonly heartbeatMs: number;
  /** The streams open now, which a follower leaves as it ends. */
  readonly open: OpenStreams<Follower>;
  /**
   * Gives back the place the stream was admitted with, once: a session's among the engine's
   * (`AuthorityEngine.admitStream`), a visitor of none's among the visitors' (`VisitorStreams`).
   */
  readonly release: () => void;
}

class Follower {
  readonly #following: Following;
  readonly #unsubscribe: () => void;
  /** Ends this stream's following of the external stores' logs (`AuthorityEngine.following`). */
  readonly #unfollow: () => void;
  /** The newest revision a commit that may change the render announced, and the last render's. */
  #announced = 0;
  #rendered = 0;
  /** What the page shows, as the last frame sent — or the subscription issued — says. */
  #shown = '';
  /** Whether a commit changes what the root's last render read; none until a render has said. */
  #dependsOn: ((event: CommitEvent) => boolean) | undefined;
  /** Whether a render is under way, which may not show a commit made meanwhile. */
  #rendering = false;
  /** When the session expires, by this isolate's clock: the stream renders the root again then. */
  #expiresAt = Infinity;
  #expiring = false;
  #pausedExpiry: ReturnType<typeof setTimeout> | undefined;
  /** When the stream last said anything, by this isolate's clock: the heartbeat follows a silence. */
  #saidAt = 0;
  /** Ends the wait under way, if one is. */
  #wake: ((woken: Woken) => void) | undefined;
  /** The controller the stream started with, which a heartbeat said outside a pull writes to. */
  #controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  #ended = false;
  /** The session ended while the initial render or expiry was still being read. */
  #revokedAt: number | undefined;
  /**
   * The stream's listener of the notices of its user's views, from its start: none of a demo
   * session, or a visitor of none.
   */
  #listened: Listened | undefined;
  /** The bare notice owed a reader that was behind as notices came: of the last it was not sent. */
  #owed: Notice | undefined;
  /**
   * How many times the stream said something outside a pull — a notice, or a heartbeat to find a
   * reader gone (`beat`): one said since a pull began is its event.
   */
  #outside = 0;

  constructor(following: Following) {
    this.#following = following;
    // Listening before the first render, so that a commit between that render and the stream's
    // first pull is not lost: it announces a revision newer than the render before it.
    const { holder, sessionId } = following;
    const resource =
      holder === undefined
        ? undefined
        : endedResource({
            id: holder,
            ...(typeof sessionId !== 'string' && { key: holder }),
          });
    this.#unsubscribe = following.engine.onCommit((committed) => {
      const controller = this.#controller;
      if (
        resource !== undefined &&
        committed.kind === 'session' &&
        committed.changed.includes(resource)
      ) {
        // A paused reader has no pull waiting. End the reservation even if a render is in flight.
        this.#revokedAt ??= committed.revision;
        if (controller !== undefined) this.#revoke(controller, this.#revokedAt);
      } else if (this.#counts(committed)) {
        this.#announced = Math.max(this.#announced, committed.revision);
        this.#wake?.('commit');
      }
    });
    this.#unfollow = following.engine.following();
  }

  /**
   * Whether a commit may change what the root renders. One that changed nothing its last render
   * read — another project's record, another session's sign-out — does not; while a render is
   * under way, or before the first has said what the root read, every commit may.
   */
  #counts(committed: CommitEvent): boolean {
    return this.#dependsOn === undefined || this.#rendering || this.#dependsOn(committed);
  }

  /**
   * Sends text after any pending bare notice. A heartbeat or notice sent outside the pull
   * satisfies it and resets the heartbeat deadline.
   */
  #say(controller: ReadableStreamDefaultController<Uint8Array>, text: string): void {
    if (this.#ended) {
      return;
    }
    this.#pay(controller);
    controller.enqueue(encoder.encode(text));
    this.#saidAt = Date.now();
    this.#wake?.('said');
  }

  /**
   * The next event: a frame once a render shows something other than the page does, a heartbeat
   * while nothing does, or the end. A render that shows what the page shows is no event, and the
   * pull waits again — a pull that enqueued nothing would never be made again.
   */
  async #pull(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    // The reader took what it was sent: a bare notice owed it is the pull's event, before anything.
    if (this.#pay(controller)) {
      return;
    }
    const outside = this.#outside;
    while (!this.#ended) {
      // What was said outside the pull is its event: the next pull begins as the reader takes it.
      if (this.#outside !== outside) {
        return;
      }
      // A session's expiry comes before another commit's render: a root that changes on and on
      // would otherwise keep a stream of a session open past it.
      if (Date.now() >= this.#expiresAt) {
        await this.#expire(controller);
        return;
      }
      const answered =
        this.#announced > this.#rendered
          ? await this.#render(controller)
          : await this.#waited(controller);
      if (answered) {
        return;
      }
    }
  }

  /**
   * Ends the stream at its session's expiry: a demo session's root rendered once more — which one
   * that ended answers with `revoked` — and an asserted session's renewed instead (`renew`), which
   * its page opens again through the application's route.
   */
  async #expire(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    if (this.#ended || this.#expiring) {
      return;
    }
    this.#expiring = true;
    if (assertedSessionOf(this.#following.sessionId) === undefined) {
      await this.#render(controller);
      this.#finish(controller);
    } else {
      this.#renew(controller);
    }
  }

  #clearPausedExpiry(): void {
    clearTimeout(this.#pausedExpiry);
    this.#pausedExpiry = undefined;
  }

  /** Keep expiry scheduled while queued data prevents another pull. */
  #watchPausedExpiry(controller: ReadableStreamDefaultController<Uint8Array>): void {
    const remaining = this.#expiresAt - Date.now();
    if (
      this.#ended ||
      (controller.desiredSize ?? 0) > 0 ||
      this.#pausedExpiry !== undefined ||
      !Number.isFinite(remaining)
    ) {
      return;
    }
    this.#pausedExpiry = setTimeout(
      () => {
        this.#pausedExpiry = undefined;
        if (Date.now() < this.#expiresAt) {
          this.#watchPausedExpiry(controller);
          return;
        }
        void this.#expire(controller).catch((error: unknown) => {
          this.end();
          controller.error(error);
        });
      },
      Math.min(Math.max(remaining, 0) + 1, LONGEST_TIMER_MS),
    );
  }

  /** Ends this stream when its own session's end is committed. */
  #revoke(controller: ReadableStreamDefaultController<Uint8Array>, revision: number): void {
    const error = signInFirst();
    this.#say(controller, event('revoked', { code: error.code, error: error.message, revision }));
    this.#finish(controller);
  }

  /** An asserted stream's renewal, which closes it before its page asks the application again. */
  #renew(controller: ReadableStreamDefaultController<Uint8Array>): void {
    this.#say(controller, event('renew', {}));
    this.#finish(controller);
  }

  /**
   * Waits for what comes next, and answers it: a commit is rendered for by the pull, a heartbeat
   * is sent, a heartbeat said outside the pull satisfies it, and the stream ends at its session's
   * expiry (`#expire`). Answers whether the pull has its event.
   */
  async #waited(controller: ReadableStreamDefaultController<Uint8Array>): Promise<boolean> {
    const woken = await this.#next();
    switch (woken) {
      case 'commit': {
        return false;
      }
      case 'heartbeat': {
        this.#say(controller, HEARTBEAT);
        return true;
      }
      case 'expired': {
        await this.#expire(controller);
        return true;
      }
      case 'said': {
        return true;
      }
      case 'ended': {
        return true;
      }
    }
  }

  /**
   * Waits for the next commit, the heartbeat, the session's expiry or the end, whichever comes
   * first. The heartbeat is due an interval after the stream last said anything; the expiry is
   * waited for until a moment after it, by when the authority's clock has it expired as well.
   */
  async #next(): Promise<Woken> {
    if (this.#ended) {
      return 'ended';
    }
    const now = Date.now();
    const untilExpiry = Math.max(this.#expiresAt - now, 0) + 1;
    const untilHeartbeat = Math.max(this.#saidAt + this.#following.heartbeatMs - now, 0);
    const { promise, resolve } = Promise.withResolvers<Woken>();
    const timer = setTimeout(
      () => {
        resolve(untilExpiry <= untilHeartbeat ? 'expired' : 'heartbeat');
      },
      Math.min(untilExpiry, untilHeartbeat),
    );
    this.#wake = (woken) => {
      clearTimeout(timer);
      resolve(woken);
    };
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      this.#wake = undefined;
    }
  }

  /**
   * Renders the root as it is now, and says so where it shows something other than the page does;
   * a refusal of the session ends the stream with `revoked` — `renew` where an asserted session's
   * refusal came once the session had expired (`#refused`) — and any other failure without it.
   * Answers whether the pull has its event: a frame was sent, or the stream ended.
   */
  async #render(controller: ReadableStreamDefaultController<Uint8Array>): Promise<boolean> {
    const { engine, sessionId, subscription } = this.#following;
    const asserted = assertedSessionOf(sessionId);
    let watched: Watched;
    this.#rendering = true;
    try {
      watched = await engine.watch(sessionId, subscription);
    } catch (error) {
      // Only a refusal of the session ends the subscription for good; anything else — a fault of
      // the application's code too — only ends this stream, which the browser opens again. The
      // refusal says the revision it was made at: a render of the root from before it is the
      // refused viewer's, which a page shows no more, and one from it on is the root as it is now.
      if (error instanceof AuthorityError && REVOKING_STATUSES.has(error.status)) {
        this.#say(controller, this.#refused(error));
      }
      this.#finish(controller);
      return true;
    } finally {
      this.#rendering = false;
    }
    // A watch admitted before the deadline may finish after it; no late frame is sent.
    if (asserted !== undefined && Date.now() >= this.#expiresAt) {
      this.#renew(controller);
      return true;
    }
    this.#rendered = watched.revision;
    this.#dependsOn = watched.dependsOn;
    // A reader that went away while the root was rendered is sent nothing: its stream is cancelled.
    return this.#ended || this.#show(controller, watched);
  }

  /**
   * What a refusal of the session is said as: `revoked`, except for an asserted session once its
   * own expiry has come, which `renew`s. The render waited in the engine's queue, and the engine
   * refuses a session from the instant it expires as it refuses one that ended; the clock tells
   * them apart, and the page asks the application whether the session stands in either case. The
   * session's `expires` decides, by the engine's own clock (`engineNow`), the one it refused by,
   * which is not always `Date.now`: not `#expiresAt`, the stream's own deadline, a time of this
   * isolate's clock that comes earlier where the page asks again before the session ends. A
   * `revoked` says the revision the refusal was made at.
   */
  #refused(error: AuthorityError): string {
    const { engine, sessionId } = this.#following;
    const asserted = assertedSessionOf(sessionId);
    return asserted !== undefined && engineNow(engine) >= asserted.expires
      ? event('renew', {})
      : event('revoked', { code: error.code, error: error.message, revision: engine.revision() });
  }

  /**
   * Says that there is a newer render, where it shows something other than the page does: one that
   * refuses the root to the viewer as `denied`, which a page hides the root on at once.
   */
  #show(controller: ReadableStreamDefaultController<Uint8Array>, watched: Watched): boolean {
    if (watched.digest === this.#shown) {
      return false;
    }
    this.#shown = watched.digest;
    const name = watched.status === 'forbidden' ? 'denied' : 'frame';
    this.#say(controller, event(name, announcement(watched)));
    return true;
  }

  /** Ends the stream where nothing has ended it yet: its reader is told it is over. */
  #finish(controller: ReadableStreamDefaultController<Uint8Array>): void {
    if (!this.#ended) {
      this.end();
      controller.close();
    }
  }

  /**
   * Says the bare notice owed the reader, where one is and the session the stream registered for
   * still lasts (`Listened.pay`), of the revision as it is paid where it had none; lets it go where
   * the session lasts no more; keeps it, saying nothing, where that could not be read — a storage
   * fault, said once — for the next occasion. Answers whether it said it.
   */
  #pay(controller: ReadableStreamDefaultController<Uint8Array>): boolean {
    const owed = this.#owed;
    if (owed === undefined || this.#ended) {
      return false;
    }
    // Of a stream of no listener, nothing is said: none was told it.
    const paid: Paid = this.#listened === undefined ? { kind: 'drop' } : this.#listened.pay(owed);
    if (paid.kind === 'keep') {
      return false;
    }
    this.#owed = undefined;
    if (paid.kind === 'drop') {
      return false;
    }
    controller.enqueue(encoder.encode(noticeEvent(paid.notice)));
    this.#saidAt = Date.now();
    return true;
  }

  /**
   * Says a notice of the user's views (`event: notice`), named (`named`), as it is told, outside
   * the pull, where the reader has taken what it was sent — after the bare one owed it, where one
   * is (`#say`) — which ends the pull under way; drops it otherwise, owing the reader its bare one
   * (`bare`), which says the count of the last it was not sent, of nothing more made of it.
   */
  #notice(bare: Notice, named: (() => Notice) | undefined): void {
    const controller = this.#controller;
    if (controller === undefined || this.#ended) {
      return;
    }
    // Withheld — its session could not be verified — or the reader behind: owed, the latest.
    if (named === undefined || (controller.desiredSize ?? 0) <= 0) {
      this.#owed = bare;
      return;
    }
    this.#pay(controller);
    // A notice owed before that could not be paid yet, which a named one may not overtake.
    if (this.#owed !== undefined) {
      this.#owed = bare;
      return;
    }
    this.#outside += 1;
    this.#say(controller, noticeEvent(named()));
  }

  /**
   * Registers the stream's listener of the notices of its user's views, and says the bare one it
   * opens with: the user's last count, and the revision now.
   */
  #listen(controller: ReadableStreamDefaultController<Uint8Array>): void {
    if (this.#ended) {
      return;
    }
    const { engine, sessionId } = this.#following;
    this.#listened = listenedOf(engine, sessionId, (bare, named) => {
      this.#notice(bare, named);
    });
    if (this.#listened !== undefined) {
      this.#owed = this.#listened.opened;
      this.#pay(controller);
    }
  }

  /**
   * The stream of the root as `initial` rendered it, once this follower listened, for a session
   * that expires `expiresIn` milliseconds from now: after its opening, its first event is a frame
   * where the render shows something other than what the subscription was issued for, and then,
   * of an asserted session, the bare notice of its user's count.
   */
  stream(initial: Watched, expiresIn: number): ReadableStream<Uint8Array> {
    this.#rendered = initial.revision;
    this.#dependsOn = initial.dependsOn;
    this.#shown = initial.issued;
    const startedAt = Date.now();
    const { engine, sessionId } = this.#following;
    const asserted = assertedSessionOf(sessionId);
    // The session's own `expires` is a time of the engine's clock, which is not always this
    // isolate's: what is left of it is added to the clock now, as `expiresIn` is.
    const left =
      asserted === undefined
        ? expiresIn
        : Math.min(expiresIn, asserted.expires - engineNow(engine));
    this.#expiresAt = startedAt + left;
    this.#following.open.add(this);
    return new ReadableStream<Uint8Array>({
      cancel: () => {
        this.end();
      },
      pull: async (controller) => {
        this.#clearPausedExpiry();
        await this.#pull(controller);
        this.#watchPausedExpiry(controller);
      },
      start: (controller) => {
        this.#controller = controller;
        this.#say(controller, OPENING);
        if (this.#revokedAt !== undefined) {
          this.#revoke(controller, this.#revokedAt);
        } else if (asserted !== undefined && startedAt >= this.#expiresAt) {
          this.#renew(controller);
        } else {
          this.#show(controller, initial);
          this.#listen(controller);
          this.#watchPausedExpiry(controller);
        }
      },
    });
  }

  /** Whose places the stream is counted among (`holderOf`); none where its admission says none. */
  get holder(): string | undefined {
    return this.#following.holder;
  }

  /**
   * Says a heartbeat now, outside a pull, for the object to find a reader that left
   * (`stream-probe.ts`): the write to one fails, which cancels the stream. It stands for the
   * timer's next heartbeat, which is then due an interval after it. A stream that ended, or has not
   * started, says nothing; nor does one whose reader has yet to take what it was sent last: what
   * it holds finds a reader that left as a heartbeat would, and one still there is sent no more
   * than it takes. As a notice said outside the pull, it ends the pull under way, which then begins
   * again as the reader takes it — saying first a bare notice owed the reader meanwhile.
   */
  beat(): void {
    const controller = this.#controller;
    if (controller === undefined || (controller.desiredSize ?? 0) <= 0) {
      return;
    }
    this.#outside += 1;
    this.#say(controller, HEARTBEAT);
  }

  /** Stops listening and waiting, once: for a reader that went away, or a stream that is over. */
  end(): void {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    this.#clearPausedExpiry();
    this.#unsubscribe();
    this.#unfollow();
    this.#listened?.stop();
    this.#following.open.delete(this);
    this.#following.release();
    this.#wake?.('ended');
  }
}

/**
 * The object's event streams: each opened for a session its root renders for, and counted — a
 * visitor of none's among the visitors' too (`VisitorStreams`).
 */
export class EventStreams {
  readonly #engine: AuthorityEngine;
  readonly #heartbeatMs: number;
  readonly #open = new OpenStreams<Follower>();
  /** What finds the streams whose readers left, of a session at its cap (`stream-probe.ts`). */
  readonly #probes = new StreamProbes();
  readonly #visitors: VisitorStreams;
  #opening = 0;

  constructor(engine: AuthorityEngine, heartbeatMs = HEARTBEAT_MS) {
    this.#engine = engine;
    this.#heartbeatMs = heartbeatMs;
    this.#visitors = new VisitorStreams(engine);
  }

  /**
   * A place for a stream of the session (`admitStream`), at once where it is admitted. One the
   * admission refuses at the cap of the session's holder (`holderRefused`) — whatever holds those
   * places: streams open here, or ones still rendering for the first time — waits for the holder's
   * probe (`stream-probe.ts`), and asks again as places are given back. Any other refusal, the
   * authority's own cap's, is thrown at once.
   *
   * @returns The place's release where it is admitted at once, else a promise of it.
   */
  #admitted(sessionId: SessionId): (() => void) | Promise<() => void> {
    try {
      return this.#engine.admitStream(sessionId);
    } catch (error) {
      const holder = holderRefused(error);
      if (holder === undefined) {
        throw error;
      }
      const ask = (): (() => void) => this.#engine.admitStream(sessionId);
      return this.#probes.admitted(holder, this.#open.of(holder), ask, error);
    }
  }

  /** How many streams are open now. */
  get size(): number {
    return this.#open.size;
  }

  /**
   * The session's stream for the root `subscription` follows. The root is rendered here first,
   * before there is any stream: a refusal of it — no session, a subscription of another session's
   * or of another build, a session that ended since the render — is thrown, for the caller to answer
   * as an ordinary refusal. Its place is taken before that, or refused: among all the streams (503)
   * and a visitor of none's among the visitors' too (503), and a session's among the engine's
   * (`admitStream`, 429) — a session's after its streams here were written to, once a second at
   * most, and a wait for places given back (`#admitted`): a wait outside the engine's queue, which
   * nothing here holds.
   */
  async open(sessionId: SessionId, subscription: string): Promise<ReadableStream<Uint8Array>> {
    assertLiveStreamRoom(this.#open.size + this.#opening);
    const leave = this.#visitors.admit(subscription);
    this.#opening += 1;
    let follower: Follower | undefined;
    try {
      // A visitor of none holds no session's place: the visitors' is the one it took. Where the
      // place is given at once the stream goes on in the same turn, as a visitor's does.
      const place = this.#engine.countsAsVisitor(subscription) ? leave : this.#admitted(sessionId);
      const admitted = typeof place === 'function' ? place : await place;
      const holder = holderOf(admitted);
      follower = new Follower({
        engine: this.#engine,
        heartbeatMs: this.#heartbeatMs,
        holder,
        open: this.#open,
        release: () => {
          admitted();
          if (holder !== undefined) {
            this.#probes.released(holder);
          }
        },
        sessionId,
        subscription,
      });
      const initial = await this.#engine.watch(sessionId, subscription);
      const expiresIn = await this.#engine.expiresIn(sessionId, subscription);
      return follower.stream(initial, expiresIn);
    } catch (error) {
      follower?.end();
      leave();
      throw error;
    } finally {
      this.#opening -= 1;
    }
  }
}
