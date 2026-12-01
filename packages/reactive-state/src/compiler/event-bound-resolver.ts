import { type CallExpression, type Expression } from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { framedArgumentPrefix } from './framed-keys.ts';

/** Nested called resolver bindings retain the earliest captured or supplied input. */
export function boundResolverInput(
  call: CallExpression,
  resolver: (value: Expression) => boolean,
): Expression | undefined {
  let current = call.expression;
  let captured: Expression | undefined;
  const seen = new Set<CallExpression>();
  for (;;) {
    const bound = boundCallOf({ expression: current });
    if (bound === undefined || seen.has(bound.binding)) return undefined;
    seen.add(bound.binding);
    const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, 2);
    if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
    captured = prefix.values[1] ?? captured;
    if (resolver(bound.source)) {
      if (captured !== undefined) return captured;
      const supplied = framedArgumentPrefix(call, call.arguments, 1);
      return supplied.unknown || (supplied.alternatives?.length ?? 0) > 0
        ? undefined
        : supplied.values[0];
    }
    current = bound.source;
  }
}
