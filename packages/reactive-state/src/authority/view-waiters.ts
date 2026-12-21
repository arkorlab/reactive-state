/**
 * The requests the gate holds for each view (`SharedJobs.waitFor`), by the view's key: each let go
 * of with whether the view moved (`release`), or at its deadline, as not.
 */
export class ViewWaiters {
  readonly #byKey = new Map<string, Set<(moved: boolean) => void>>();

  /** Resolves with whether the view of `key` moved, once let go of — `false` in `remaining` ms. */
  wait(key: string, remaining: number): Promise<boolean> {
    return new Promise((resolve) => {
      const waiters = this.#byKey.get(key) ?? new Set<(moved: boolean) => void>();
      this.#byKey.set(key, waiters);
      const timer = setTimeout(() => {
        waiters.delete(woken);
        resolve(false);
      }, remaining);
      function woken(moved: boolean): void {
        clearTimeout(timer);
        resolve(moved);
      }
      waiters.add(woken);
    });
  }

  /** Lets go of the requests held for the view of `key`, telling whether it moved. */
  release(key: string, moved: boolean): void {
    const waiters = this.#byKey.get(key);
    this.#byKey.delete(key);
    if (waiters !== undefined) {
      for (const woken of waiters) {
        woken(moved);
      }
    }
  }

  /** Lets go of the requests held for every view, telling whether it moved. */
  releaseAll(moved: boolean): void {
    // Each let go of in turn, as the map is walked: `release` takes out that view's alone.
    for (const key of this.#byKey.keys()) {
      this.release(key, moved);
    }
  }
}
