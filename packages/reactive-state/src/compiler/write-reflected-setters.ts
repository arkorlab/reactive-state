import {
  type ClassLikeDeclaration,
  type Expression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { type PriorData, reflectedLookupData } from './write-instance-data-definitions.ts';
import {
  reflectedPrototypeSetters,
  type SetterLookup,
} from './write-instance-prototype-entries.ts';
import { definitelyObservedAllocation, observedAllocations } from './write-instance-receivers.ts';
import type { ReflectedSetterSite } from './write-reflect-members.ts';

interface LookupDispatch {
  readonly same: (lookup: Expression) => boolean;
  readonly self: () => SetterLookup;
  readonly instance: (declared: ClassLikeDeclaration, priorData: PriorData) => SetterLookup;
}

/** Lookup selects the setter; the frame that invokes it still belongs to the actual receiver. */
export function reflectedLookupSetters(
  { lookup, key, operation }: ReflectedSetterSite,
  { same, self, instance }: LookupDispatch,
): SetterLookup {
  if (lookup === undefined) return self();
  const bodies = new Set<Node>();
  let handled = true;
  const seen = new Set<Expression>();
  const pending = [lookup];
  for (let read = pending.pop(); read !== undefined; read = pending.pop()) {
    if (seen.has(read)) continue;
    seen.add(read);
    const value = constantOrigin(read) ?? unwrapped(read);
    if (isConditionalExpression(value)) {
      pending.push(...(framedSourceValues(value) ?? []));
      continue;
    }
    const selected = same(read)
      ? self()
      : (reflectedPrototypeSetters(value, key) ?? sourceInstanceSetters(read, operation, instance));
    handled &&= selected.handled;
    for (const body of selected.bodies) bodies.add(body);
  }
  return { bodies: [...bodies], handled };
}

/** An unread or distinct data alternative can still store the reflected argument directly. */
function sourceInstanceSetters(
  lookup: Expression,
  operation: Expression,
  dispatch: LookupDispatch['instance'],
): SetterLookup {
  const allocations = observedAllocations(lookup);
  const [only] = allocations;
  let handled = only !== undefined && definitelyObservedAllocation(lookup, only);
  const bodies = new Set<Node>();
  for (const allocation of allocations) {
    const { values, unresolved } = candidatesOf(allocation.site.expression);
    handled &&= !unresolved && values.length > 0;
    for (const value of values) {
      if (!isClassDeclaration(value) && !isClassExpression(value)) {
        handled = false;
        continue;
      }
      const selected = dispatch(value, (name, declared) =>
        reflectedLookupData(allocation, operation, name, declared),
      );
      handled &&= selected.handled;
      for (const body of selected.bodies) bodies.add(body);
    }
  }
  return { bodies: [...bodies], handled };
}
