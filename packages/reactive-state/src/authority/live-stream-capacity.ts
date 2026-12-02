import { refusal } from './errors.ts';

/**
 * Each authority bounds the live streams it holds, including those still opening: all of them, and
 * of those the visitors of none's, whose subscription is signed for no session. Nothing narrower is
 * counted: every visitor of none who rendered a root at one revision holds the same subscription —
 * a public page's visitors share one — and the authority knows no visitor's address, since the
 * application's server alone reaches it.
 */
const LIVE_STREAMS = {
  /** All of them: a session's stream may take any place the visitors leave. */
  all: 256,
  /** A visitor of none's: the other half is kept for streams of a session. */
  visitors: 128,
} as const;
const HTTP_UNAVAILABLE = 503;
/** Pending Node watches share a budget with the server's open response set. */
const OPENING = new WeakMap<ReadonlySet<unknown>, number>();

/** The refusal of a stream past a bound, which the client asks for again after its wait. */
function tooMany(message: string): Error {
  return refusal(HTTP_UNAVAILABLE, 'TOO_MANY_LIVE_STREAMS', message);
}

export function assertLiveStreamRoom(count: number): void {
  if (count >= LIVE_STREAMS.all) {
    throw tooMany('Too many live streams; try again shortly.');
  }
}

/** A direct open must account for watches already reserved by the same server. */
export function assertNodeStreamRoom(streams: ReadonlySet<unknown>): void {
  assertLiveStreamRoom(streams.size + (OPENING.get(streams) ?? 0));
}

/** Hold admission until the work settles; transfer to an open stream in the same turn. */
export function reserveNodeStream(streams: ReadonlySet<unknown>): () => void {
  assertNodeStreamRoom(streams);
  OPENING.set(streams, (OPENING.get(streams) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (OPENING.get(streams) ?? 1) - 1;
    if (remaining === 0) OPENING.delete(streams);
    else OPENING.set(streams, remaining);
  };
}

/** What tells a visitor of none's subscription from a session's: the engine, which signed it. */
interface Signer {
  readonly countsAsVisitor: (subscription: string) => boolean;
}

/** What a session's stream lets go of among the visitors' places as it ends: nothing. */
function noPlace(): void {
  // A session's stream holds no place of the visitors'.
}

/**
 * The places the visitors of none's live streams hold in an authority — open, or still opening. A
 * stream takes its place before the authority renders the root for it, and keeps it until it ends:
 * as its opening fails, or as the stream closes.
 */
export class VisitorStreams {
  readonly #signer: Signer;
  /** The places held. */
  #held = 0;

  constructor(signer: Signer) {
    this.#signer = signer;
  }

  /**
   * A place for a stream of `subscription`, where the stream is a visitor of none's: refused (503)
   * once the visitors' half is taken. Answers what lets the place go, once — nothing, for a
   * session's stream.
   */
  admit(subscription: string): () => void {
    if (!this.#signer.countsAsVisitor(subscription)) {
      return noPlace;
    }
    if (this.#held >= LIVE_STREAMS.visitors) {
      throw tooMany('Too many live streams of visitors of no session; try again shortly.');
    }
    this.#held += 1;
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.#held -= 1;
    };
  }
}
