import { type CallExpression } from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { borrowedArgumentAt } from './cross-call-arguments.ts';
import type { BorrowedCall } from './cross-calls.ts';

/** An invoked bind wrapper retains its source callable and every possible bound receiver. */
export function boundCallsOf(call: CallExpression): readonly BorrowedCall[] {
  const bound = boundCallOf(call);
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
