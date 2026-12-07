import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { boundCallsOf } from './cross-bound-calls.ts';
import { borrowedCallsOf } from './cross-calls.ts';
import { frameMemberName } from './framed-bindings.ts';
import { receiverAwaitedAt, receiverOf, receiverPath } from './this-aliases.ts';
import type { Keys } from './write-declarations.ts';

/** A nested body's receiver, selected from the outer receiver or an explicit wrapper input. */
export interface ReceiverProjection {
  readonly receiver: Expression | undefined;
  readonly keys: Keys;
  readonly foreign: boolean;
}

export interface ReceiverMethodCall {
  readonly method: string | undefined;
  readonly call: CallExpression;
  readonly sourceReceiver: Expression;
  readonly receiver: Expression;
  readonly keys: Keys;
  readonly caller: CallExpression;
}

/** Native wrappers selecting a method of this receiver and its actual invocation receiver. */
export function receiverMethodCalls(call: CallExpression): readonly ReceiverMethodCall[] {
  return [...borrowedCallsOf(call), ...boundCallsOf(call)].flatMap((borrowed) => {
    const source = unwrapped(borrowed.source);
    if (
      borrowed.sourceKeys.length > 0 ||
      (!isPropertyAccessExpression(source) && !isElementAccessExpression(source)) ||
      !receiverOf(source.expression, true)
    )
      return [];
    return [
      {
        method: frameMemberName(source),
        call,
        sourceReceiver: source.expression,
        receiver: borrowed.receiver,
        keys: borrowed.receiverKeys,
        caller: borrowed.caller ?? call,
      },
    ];
  });
}

/** Whole-this aliases keep the outer receiver; another input selects its own retained value. */
export function projectReceiver(
  call: Pick<ReceiverMethodCall, 'receiver' | 'keys'>,
  prior: ReceiverProjection | undefined,
): ReceiverProjection {
  const path = receiverPath(call.receiver);
  if (path === undefined) return { receiver: call.receiver, keys: call.keys, foreign: true };
  const awaits = new Set(receiverAwaitedAt(call.receiver));
  const keys = path.map((key, index) => (awaits.has(index) ? undefined : key));
  if (awaits.has(path.length)) keys.push(undefined);
  return {
    receiver: prior?.receiver,
    keys: [...(prior?.keys ?? []), ...keys, ...call.keys],
    foreign: prior?.foreign === true || keys.length > 0 || call.keys.length > 0,
  };
}
