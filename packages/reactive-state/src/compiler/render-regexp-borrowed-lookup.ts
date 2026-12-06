import {
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isSpreadElement,
  type CallExpression,
  type Expression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedValues } from './framed-writes.ts';

/** Original receiver and first key of a borrowed native legacy getter lookup. */
export interface BorrowedLookup {
  readonly receiver: Expression | undefined;
  readonly key: Expression | undefined;
  readonly unknown: boolean;
}
const LOOKUPS: ReadonlySet<string> = new Set(['Object.prototype.__lookupGetter__']);

/** Borrowed call/apply and an invoked bound alias retain original receiver and key syntax. */
export function borrowedLookup(call: CallExpression): BorrowedLookup | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.join('.') === 'Object.prototype.__lookupGetter__') {
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    if (given === undefined) return { receiver: borrowed.receiver, key: undefined, unknown: true };
    const prefix = framedArgumentPrefix(call, given, 1);
    return {
      receiver: borrowed.receiver,
      key: prefix.values[0],
      unknown: prefix.unknown || (prefix.alternatives?.length ?? 0) > 0,
    };
  }
  return spreadCall(call) ?? boundLookup(call);
}

/** A spread before the receiver leaves both receiver and key unresolved. */
function spreadCall(call: CallExpression): BorrowedLookup | undefined {
  const callee = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) ||
    frameMemberName(callee) !== 'call' ||
    call.arguments[0] === undefined ||
    !isSpreadElement(call.arguments[0]) ||
    !framedNativeConstructor(callee.expression, LOOKUPS)
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  const unknown = prefix.unknown || (prefix.alternatives?.length ?? 0) > 0;
  return { receiver: unknown ? undefined : prefix.values[0], key: prefix.values[1], unknown };
}

/** The first bind supplies the receiver and its earliest written key across nested aliases. */
function boundLookup(call: CallExpression): BorrowedLookup | undefined {
  let current = call.expression;
  let key: Expression | undefined;
  let unknown = false;
  const seen = new Set<CallExpression>();
  for (;;) {
    const callee = unwrapped(current);
    if (isIdentifier(callee) && framedAssignedValues(callee).length > 0) return undefined;
    const bound = boundCallOf({ expression: callee });
    if (bound === undefined || seen.has(bound.binding)) return undefined;
    seen.add(bound.binding);
    const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, 2);
    const receiver = bindReceiver(bound.binding, prefix);
    key = prefix.values[1] ?? key;
    unknown ||= prefix.unknown || (prefix.alternatives?.length ?? 0) > 0;
    if (framedNativeConstructor(bound.source, LOOKUPS)) {
      if (receiver === undefined && !unknown) return undefined;
      if (key !== undefined || unknown) return { receiver, key, unknown };
      const supplied = framedArgumentPrefix(call, call.arguments, 1);
      return {
        receiver,
        key: supplied.values[0],
        unknown: supplied.unknown || (supplied.alternatives?.length ?? 0) > 0,
      };
    }
    current = bound.source;
  }
}

/** An unresolved leading spread never proves one fixed bound receiver. */
function bindReceiver(
  binding: CallExpression,
  prefix: ReturnType<typeof framedArgumentPrefix>,
): Expression | undefined {
  const first = binding.arguments[0];
  return first !== undefined &&
    isSpreadElement(first) &&
    (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0)
    ? undefined
    : prefix.values[0];
}
