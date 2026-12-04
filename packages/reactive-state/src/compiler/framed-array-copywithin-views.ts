import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { borrowedArrayMutation } from './framed-array-mutators.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { literalArrayElements } from './framed-array-slots.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { constantValue } from './numbers.ts';

const ARGUMENTS = { slots: 3 } as const;

interface CopyWithin {
  readonly receiver: Expression;
  readonly arguments: readonly Expression[];
  readonly unknown: boolean;
}

/** A native copyWithin result keeps the original receiver's possible element identities. */
export function copyWithinArrayViews(
  call: CallExpression,
  reading: ArrayElementView,
): readonly ArrayElementView[] | undefined {
  const copy = nativeCopyWithin(call);
  if (copy === undefined) return undefined;
  const length = literalArrayElements(copy.receiver)?.length;
  const index = reading.index;
  if (length !== undefined && index !== undefined && (index >= length || index < -length))
    return [];
  const unchanged = emptyRange(copy);
  return [
    {
      ...reading,
      value: copy.receiver,
      index: unchanged ? reading.index : undefined,
      start: unchanged ? reading.start : undefined,
      end: unchanged ? reading.end : undefined,
      capture: reading.capture ?? call,
    },
  ];
}

/** Direct and borrowed native calls keep their original receiver and argument list. */
function nativeCopyWithin(call: CallExpression): CopyWithin | undefined {
  const borrowed = borrowedArrayMutation(call);
  if (borrowed !== undefined) {
    if (borrowed.method !== 'copyWithin') return undefined;
    const prefix = framedArgumentPrefix(call, borrowed.given, ARGUMENTS.slots);
    return {
      receiver: borrowed.receiver,
      arguments: prefix.values,
      unknown:
        prefix.unknown ||
        borrowed.unknownList !== undefined ||
        (prefix.alternatives?.length ?? 0) > 0,
    };
  }
  const member = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    frameMemberName(member) !== 'copyWithin' ||
    sourceArrayFunction(call.expression)
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, ARGUMENTS.slots);
  return {
    receiver: member.expression,
    arguments: prefix.values,
    unknown: prefix.unknown || (prefix.alternatives?.length ?? 0) > 0,
  };
}

/** An equal or reversed same-side start/end makes the source range empty at every length. */
function emptyRange(copy: CopyWithin): boolean {
  if (copy.unknown) return false;
  const start = numberBound(copy.arguments[1]);
  const end = numberBound(copy.arguments[2]);
  return (
    start !== undefined &&
    end !== undefined &&
    ((start >= 0 && end >= 0) || (start < 0 && end < 0)) &&
    end <= start
  );
}

/** A source-known primitive bound follows the native integer conversion. */
function numberBound(value: Expression | undefined): number | undefined {
  if (value === undefined) return undefined;
  const constant = constantValue(unwrapped(value));
  if (constant === undefined || typeof constant === 'object') return undefined;
  const number = Number(constant);
  return Number.isNaN(number) ? 0 : Math.trunc(number);
}
