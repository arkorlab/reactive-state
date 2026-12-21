/**
 * The authority's one queue: every call that reads or writes what the authority keeps joins it, and
 * runs after everything queued before it and before anything queued after it. A call that awaits
 * the application's code holds it while it does, so that every component of a render reads one
 * snapshot, and a write's last read and its commit run with nothing between them. How many calls
 * wait in it for their turn is known (`waiting`): what runs only while none does reads it.
 */
export class Queue {
  /** Told as each turn ends, however it ends: what the engine does after every call. */
  readonly #turned: () => void;
  /** Settles once the last call queued so far is over. */
  #last: Promise<undefined> = Promise.resolve(undefined);
  /** The calls queued whose turn has not begun. */
  #waiting = 0;
  /** Whether a call's turn is under way: begun, and not ended. */
  #running = false;
  #closed = false;

  constructor(turned: () => void) {
    this.#turned = turned;
  }

  /** How many calls wait in the queue for their turn: the one whose turn it is, not among them. */
  get waiting(): number {
    return this.#waiting;
  }

  /** Whether a call's turn is under way: what is written as each turn ends waits for its end. */
  get busy(): boolean {
    return this.#running;
  }

  /**
   * Runs `body` after everything queued before it, and before anything queued after it: refused,
   * once the queue is closed, as its turn comes. A body that throws ends its turn as one that
   * answers does: what is queued after it runs.
   */
  async run<T>(body: () => Promise<T> | T): Promise<T> {
    const previous = this.#last;
    const { promise, resolve } = Promise.withResolvers<undefined>();
    this.#last = promise;
    this.#waiting += 1;
    try {
      try {
        await previous;
      } finally {
        this.#waiting -= 1;
      }
      if (this.#closed) {
        throw new Error('The authority is closed');
      }
      this.#running = true;
      return await body();
    } finally {
      this.#running = false;
      resolve(undefined);
      this.#turned();
    }
  }

  /**
   * Settles once every call queued so far is over: the queue's end itself, no promise of its own
   * made after it. What awaits it resumes before any call queued behind that end begins, as each
   * such call awaits the same end after it — so that a closing that awaits it, and closes the
   * queue as it resumes, refuses every call queued after it awaited.
   */
  drained(): Promise<undefined> {
    return this.#last;
  }

  /** Refuses every call whose turn comes from now on. */
  close(): void {
    this.#closed = true;
  }
}
