/**
 * Where a test holds the authority's renders back, in test mode alone (`startAuthority`'s
 * `testMode`, over `/internal/test/holds`): a render that may defer parts, before it renders
 * anything (`outer`) — its guards among it; and its second step, before it renders the parts
 * (`parts`). The barriers the specification's streaming cases run against, with no sleep in the
 * application and no clock in the test: what reaches a held point waits there until the test
 * releases it, and the test can wait for it to be reached. Nothing of the authority's API names
 * them: the engine is handed where to wait under a symbol of this module's (`HOLD`).
 */

export type HoldPoint = 'outer' | 'parts';

/** Every point a render may be held at. */
export const HOLD_POINTS: ReadonlySet<string> = new Set<HoldPoint>(['outer', 'parts']);

/** What an engine is handed to wait at a point, in test mode alone. */
export const HOLD: unique symbol = Symbol('arkorlab.reactive-state.hold');

/** What a render awaits at a point it may be held at. */
export type Hold = (point: HoldPoint) => Promise<void>;

/** What an engine's options carry in test mode, under `HOLD`: where a render waits. */
export interface Holding {
  readonly [HOLD]: Hold;
}

interface Held {
  readonly released: PromiseWithResolvers<undefined>;
  readonly reached: PromiseWithResolvers<undefined>;
}

export class Holds {
  readonly #held = new Map<HoldPoint, Held>();

  /** What the authority awaits at `point`: nothing where it is not held. */
  readonly at = async (point: HoldPoint): Promise<void> => {
    const held = this.#held.get(point);
    if (held !== undefined) {
      held.reached.resolve(undefined);
      await held.released.promise;
    }
  };

  /** Holds `point` from now on, until it is released: whatever reaches it waits there. */
  hold(point: HoldPoint): void {
    if (!this.#held.has(point)) {
      this.#held.set(point, {
        reached: Promise.withResolvers<undefined>(),
        released: Promise.withResolvers<undefined>(),
      });
    }
  }

  /** Lets whatever waits at `point` go on, and whatever reaches it from now on pass. */
  release(point: HoldPoint): void {
    this.#held.get(point)?.released.resolve(undefined);
    this.#held.delete(point);
  }

  /** Settles once something reaches `point` while it is held; at once where nothing holds it. */
  async reached(point: HoldPoint): Promise<void> {
    await this.#held.get(point)?.reached.promise;
  }
}
