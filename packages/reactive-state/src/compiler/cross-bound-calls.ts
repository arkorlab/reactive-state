import { type CallExpression, type Expression } from 'typescript/ast';

import { boundCallOf, type BoundCall } from './bound-calls.ts';
import { borrowedArgumentAt } from './cross-call-arguments.ts';
import { borrowedCalleeOf, type BorrowedCall } from './cross-calls.ts';

/** An invoked bind wrapper retains its source callable and every possible bound receiver. */
export function boundCallsOf(call: CallExpression): readonly BorrowedCall[] {
  const sources = borrowedCalleeOf(call)?.sources.flatMap(({ value, keys }) =>
    keys.length === 0 ? [value] : [],
  );
  return [call.expression, ...(sources ?? [])].flatMap((source) => receiversOfBound(source));
}

function receiversOfBound(expression: Expression): readonly BorrowedCall[] {
  const bound = firstBinding(expression);
  if (bound === undefined) return [];
  return borrowedArgumentAt(bound.binding, 0).map((receiver) => {
    return {
      source: bound.source,
      sourceKeys: [],
      receiver: receiver.value,
      receiverKeys: receiver.keys,
      caller: bound.binding,
    };
  });
}

/** Rebinding a bound function retains the receiver supplied by its first bind. */
function firstBinding(expression: Expression): BoundCall | undefined {
  const seen = new Set<CallExpression>();
  let selected: BoundCall | undefined;
  let source = expression;
  for (;;) {
    const next = boundCallOf({ expression: source });
    if (next === undefined) return selected;
    if (seen.has(next.binding)) return undefined;
    seen.add(next.binding);
    selected = next;
    source = next.source;
  }
}
