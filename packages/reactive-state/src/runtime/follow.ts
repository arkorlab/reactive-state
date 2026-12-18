/**
 * Follows a root's event stream (`EventSource`): each `frame` event says the revision of a newer
 * render of the root that shows something else — and its digest, of which one at the page's own
 * revision says that the page shows otherwise (`showsOtherwise`) — and `revoked` that the stream
 * will say no more —
 * the session ended (at the authority's revision then, where it says one), the page's build is not
 * the authority's, the application refused the root's render with a code of its own — after which
 * the stream ends, and the follower stops. The stream says no more than that: the page renders the
 * root again itself, through the router, so a tree is never shown with values of another revision
 * than its own.
 *
 * A stream that fails is opened again by the follower rather than the browser, after a wait that
 * doubles with each failure in a row — with the newest subscription the root has, which carries
 * what the root shows now: the authority answers it at once with a `frame` if anything changed
 * while the stream was down, and with nothing otherwise. A stream that says `renew` — an asserted
 * session's, whose page is to ask the application again whether the session stands — is opened
 * again at once, as the one it replaces closes, and starts no wait.
 */

interface FollowerOptions {
  /** Where the stream is read from now: the newest subscription of the root followed. */
  readonly url: () => string;
  /**
   * A newer render of the root shows something else, or one at the revision the page shows, of the
   * digest it names, where the authority names one (`showsOtherwise`).
   */
  readonly onFrame: (revision: number, digest: string | undefined) => void;
  /**
   * The stream will say no more — the session ended, or what it followed is refused to it, as a
   * page of another build is — and the follower has stopped: why, the authority's code for it, and
   * the revision the authority was at as it refused the stream, where it says one.
   */
  readonly onRevoked: (
    message: string | undefined,
    code: string | undefined,
    revision: number | undefined,
  ) => void;
  /** The first wait before a failed stream is opened again. */
  readonly retryDelay?: number;
  /** What each other event of the stream is handed to, by its name: the event's data. */
  readonly on?: Readonly<Record<string, (data: unknown) => void>>;
}

const FIRST_RETRY_MS = 1000;
const LONGEST_RETRY_MS = 30_000;
/** A stream open this long worked: its failure starts the waits again from the first. */
const STEADY_MS = 30_000;

function parse(data: unknown): unknown {
  try {
    return JSON.parse(String(data));
  } catch {
    return undefined;
  }
}

/**
 * The revision an event names, as the authority writes it — `{ frame: { revision } }` — of what the
 * event's data parsed to: a `frame`'s, or a `denied`'s.
 */
export function revisionIn(event: unknown): number | undefined {
  const revision = (
    event as { readonly frame?: { readonly revision?: unknown } } | null | undefined
  )?.frame?.revision;
  return typeof revision === 'number' && Number.isSafeInteger(revision) ? revision : undefined;
}

/** The revision a `frame` event names, of its data as the stream sent it. */
export function revisionOf(data: unknown): number | undefined {
  return revisionIn(parse(data));
}

/** The digest an event names — `{ frame: { digest } }` — where the authority writes one. */
function digestIn(event: unknown): string | undefined {
  const digest = (event as { readonly frame?: { readonly digest?: unknown } } | null | undefined)
    ?.frame?.digest;
  return typeof digest === 'string' && digest !== '' ? digest : undefined;
}

/**
 * Whether a `frame` of `revision` and `digest` says that `frame`, the one the page shows, shows
 * otherwise than the root renders now at its own revision: what nothing notes changed since the
 * render it was answered, as a view the authority kept for the reader can show. The page asks for
 * the root again all the same, as no newer revision would have it ask. An authority that names no
 * digest says nothing of it.
 */
export function showsOtherwise(
  frame: { readonly digest: string; readonly revision: number },
  revision: number,
  digest: string | undefined,
): boolean {
  return digest !== undefined && revision === frame.revision && digest !== frame.digest;
}

function messageOf(data: unknown): string | undefined {
  const message = (parse(data) as { readonly error?: unknown } | null | undefined)?.error;
  return typeof message === 'string' && message !== '' ? message : undefined;
}

function codeOf(data: unknown): string | undefined {
  const code = (parse(data) as { readonly code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && code !== '' ? code : undefined;
}

/** The revision a `revoked` event names: the authority's as it refused the stream. */
function refusedAt(data: unknown): number | undefined {
  const revision = (parse(data) as { readonly revision?: unknown } | null | undefined)?.revision;
  return typeof revision === 'number' && Number.isSafeInteger(revision) ? revision : undefined;
}

export class Follower {
  readonly #options: FollowerOptions;
  readonly #firstDelay: number;
  #source: EventSource | undefined;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #delay: number;
  #openedAt: number | undefined;
  #stopped = false;

  constructor(options: FollowerOptions) {
    this.#options = options;
    this.#firstDelay = options.retryDelay ?? FIRST_RETRY_MS;
    this.#delay = this.#firstDelay;
  }

  #open(): void {
    if (typeof EventSource === 'undefined' || this.#stopped) {
      return;
    }
    const source = new EventSource(this.#options.url());
    this.#source = source;
    // A stream speaks for the page only while it is this follower's own: a replaced one may still
    // dispatch what it had received.
    const own = (): boolean => !this.#stopped && this.#source === source;
    source.addEventListener('open', () => {
      if (own()) {
        this.#openedAt = performance.now();
      }
    });
    source.addEventListener('frame', (event: MessageEvent) => {
      const data = own() ? parse(event.data) : undefined;
      const revision = revisionIn(data);
      if (revision !== undefined) {
        this.#options.onFrame(revision, digestIn(data));
      }
    });
    if (this.#options.on !== undefined) {
      for (const [name, handle] of Object.entries(this.#options.on)) {
        source.addEventListener(name, (event: MessageEvent) => {
          if (own()) {
            handle(parse(event.data));
          }
        });
      }
    }
    source.addEventListener('renew', () => {
      if (own()) {
        source.close();
        this.#source = undefined;
        this.#open();
      }
    });
    source.addEventListener('revoked', (event: MessageEvent) => {
      if (own()) {
        this.stop();
        this.#options.onRevoked(messageOf(event.data), codeOf(event.data), refusedAt(event.data));
      }
    });
    source.addEventListener('error', () => {
      if (own()) {
        source.close();
        this.#source = undefined;
        this.#later();
      }
    });
  }

  /** Opens the stream again after the current wait. */
  #later(): void {
    const opened = this.#openedAt;
    this.#openedAt = undefined;
    if (opened !== undefined && performance.now() - opened >= STEADY_MS) {
      this.#delay = this.#firstDelay;
    }
    const delay = this.#delay;
    this.#delay = Math.min(delay * 2, LONGEST_RETRY_MS);
    this.#retry = setTimeout(() => {
      this.#retry = undefined;
      this.#open();
    }, delay);
  }

  start(): void {
    this.#open();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#retry);
    this.#retry = undefined;
    this.#source?.close();
    this.#source = undefined;
  }
}
