import {
  type CallExpression,
  type Expression,
  type Node,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { writtenArrayReordered } from './framed-array-elements.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { borrowedArrayMutation } from './framed-array-mutators.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { frameMemberName } from './framed-bindings.ts';

const REORDERED = new WeakMap<Expression, WeakMap<Node, boolean>>();

/** Each original array/read pair has one set of prior native reorder candidates. */
function priorArrayReorder(value: Expression, point: Node): boolean {
  const byRead = REORDERED.get(value) ?? new WeakMap<Node, boolean>();
  const cached = byRead.get(point);
  if (cached !== undefined) return cached;
  const found = writtenArrayReordered(
    value,
    point,
    (call) => reorderedArrayView({ value: call, index: undefined }) !== undefined,
  );
  byRead.set(point, found);
  REORDERED.set(value, byRead);
  return found;
}

/** A prior native reorder clears slot restrictions while preserving the original copy time. */
export function priorReorderedView(
  reading: ArrayElementView,
  read: Node | undefined,
): ArrayElementView {
  const point = reading.capture ?? read;
  const selected =
    reading.index !== undefined || reading.start !== undefined || reading.end !== undefined;
  return selected && point !== undefined && priorArrayReorder(reading.value, point)
    ? { ...reading, index: undefined, start: undefined, end: undefined }
    : reading;
}

/** A native reorder keeps the original array and read time without its previous slot order. */
export function reorderedArrayView(reading: ArrayElementView): ArrayElementView | undefined {
  if (!isCallExpression(reading.value)) return undefined;
  const receiver = reorderReceiver(reading.value);
  return receiver === undefined
    ? undefined
    : { ...reading, value: receiver, index: undefined, start: undefined, end: undefined };
}

/** Direct and explicitly borrowed native sort or reverse calls retain their original receiver. */
function reorderReceiver(call: CallExpression): Expression | undefined {
  const borrowed = borrowedArrayMutation(call);
  if (borrowed !== undefined)
    return borrowed.method === 'sort' || borrowed.method === 'reverse'
      ? borrowed.receiver
      : undefined;
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const method = frameMemberName(member);
  if ((method !== 'sort' && method !== 'reverse') || sourceArrayFunction(call.expression))
    return undefined;
  return member.expression;
}
