/**
 * The fence each user's kept renders presented last (`RootRequest.kept`), in this life of the
 * authority: what tells a render evaluated in its turn that it presents another — or the first of
 * the life — and so that the user's tag was expired since the user's renderings the memo holds
 * were made, whether or not the authority was told (`expireKept`). A view is kept under the fence
 * its render presented and answered to that fence for a day, so nothing made before the fence may
 * go into it: the render that finds the fence changed has the memo let go of the user's renderings
 * before it evaluates (`keptRender`).
 *
 * Of the renders evaluated alone: one answered of what is kept presents the fence its view was
 * kept under, and evaluates nothing. Kept in memory, as the memo is: a life begins with neither.
 */

/** How many users' fences are kept at most: of one let go of, the next render is the first again. */
const MOST_USERS = 10_000;

export class PresentedFences {
  /** Each user's fence, the one presented longest ago first. */
  readonly #last = new Map<string, string>();

  /**
   * Whether `fence` is another than the last a render of `user`'s presented, or the first of this
   * life: noted as the last from now on.
   */
  changed(user: string, fence: string): boolean {
    const last = this.#last.get(user);
    this.#last.delete(user);
    this.#last.set(user, fence);
    if (this.#last.size > MOST_USERS) {
      const [oldest] = this.#last.keys();
      if (oldest !== undefined) this.#last.delete(oldest);
    }
    return last !== fence;
  }
}
