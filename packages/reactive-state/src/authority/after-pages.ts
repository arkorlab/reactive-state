import { describeThrown } from './errors.ts';

/**
 * The work a navigation leaves behind it (`ShellViews`) — a view evaluated, its shell made — held
 * until a page of the view is rendered — the first any visitor's request asks for, the navigation's
 * own or another's — its turn in the authority's one queue taken first, and done once the page's
 * answer is out, or a while has gone by (`wait`), as a page that never asks leaves it: none of it
 * ahead of the page's turn, which the visitor waits for, nor ahead of the parts the page defers,
 * which the same turn renders, nor of its answer, which waits for none of it. One that throws is
 * said in the log, the rest done still.
 */

/** `work` done, what it throws said in the log. */
function done(work: () => void): void {
  try {
    work();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`What a navigation left behind it failed: ${describeThrown(error)}`);
  }
}

/** What is held for the page of one view: the works, and when they are done whatever renders. */
interface Held {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly works: (() => void)[];
}

export class AfterPages {
  /** How long work waits for its page, at most: none, and it is done at once. */
  readonly #wait: number;
  readonly #held = new Map<string, Held>();
  /** What a page rendered let go of, each until its answer is out. */
  readonly #released = new Set<ReturnType<typeof setTimeout>>();
  /** Whether the authority closed: nothing is held, nor done, from then on. */
  #stopped = false;

  constructor(wait: number) {
    this.#wait = wait;
  }

  /** `work` done once a page of the view `key` is rendered, or `wait` on (see above). */
  later(key: string, work: () => void): void {
    if (this.#stopped) {
      return;
    }
    if (this.#wait <= 0) {
      done(work);
      return;
    }
    const held = this.#held.get(key);
    if (held !== undefined) {
      held.works.push(work);
      return;
    }
    const timer = setTimeout(() => {
      this.rendered(key);
    }, this.#wait);
    this.#held.set(key, { timer, works: [work] });
  }

  /** A page of the view `key` rendered: what navigations left behind them, done now. */
  rendered(key: string): void {
    const held = this.#held.get(key);
    if (held === undefined) {
      return;
    }
    clearTimeout(held.timer);
    this.#held.delete(key);
    const released = setTimeout(() => {
      this.#released.delete(released);
      for (const work of held.works) {
        done(work);
      }
    }, 0);
    this.#released.add(released);
  }

  /** Nothing held done any more: the authority closes. */
  stop(): void {
    this.#stopped = true;
    for (const { timer } of this.#held.values()) {
      clearTimeout(timer);
    }
    for (const timer of this.#released) {
      clearTimeout(timer);
    }
    this.#held.clear();
    this.#released.clear();
  }
}
