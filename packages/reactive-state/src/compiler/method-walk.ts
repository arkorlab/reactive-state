import type { Node } from 'typescript/ast';

import type { ReceiverProjection } from './receiver-method-calls.ts';

/** The method bodies selected for one actual receiver, including source alternatives. */
type Methods = ReadonlyMap<string, Node | readonly Node[]>;

interface Context {
  readonly receiver?: Methods;
  readonly projection?: ReceiverProjection;
}

interface Visit {
  readonly receiver: Methods | undefined;
  readonly deferred: Node | undefined;
  readonly target: Node | undefined;
  readonly foreign: boolean;
  readonly keys: string;
}

/** A single receiver-effect union visits each body and execution context once, across call paths. */
export class MethodWalk {
  readonly #visits = new WeakMap<Node, Map<Methods, Visit[]>>();

  /** A repeated body contributes no new effects; this is not an isolated boolean result cache. */
  enter(methods: Methods, method: Node, deferred: Node | undefined, context: Context): boolean {
    const byReceiver = this.#visits.get(method) ?? new Map<Methods, Visit[]>();
    this.#visits.set(method, byReceiver);
    const visits = byReceiver.get(methods) ?? [];
    const { projection } = context;
    const keys = JSON.stringify(projection?.keys ?? []);
    if (
      visits.some((visit) => {
        return (
          visit.receiver === context.receiver &&
          visit.deferred === deferred &&
          visit.target === projection?.receiver &&
          visit.foreign === (projection?.foreign === true) &&
          visit.keys === keys
        );
      })
    )
      return false;
    visits.push({
      receiver: context.receiver,
      deferred,
      target: projection?.receiver,
      foreign: projection?.foreign === true,
      keys,
    });
    byReceiver.set(methods, visits);
    return true;
  }
}
