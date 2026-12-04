import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isArrayLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { borrowedArrayMutation } from './framed-array-mutators.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { constantValue } from './numbers.ts';

interface Fill {
  readonly receiver: Expression;
  readonly given: readonly Expression[];
  readonly unknown: boolean;
  readonly knownValue: boolean;
  readonly list?: Expression | undefined;
  readonly alternatives?: readonly Expression[];
}

/** A native fill returns its receiver, with possible written values at selected positions. */
export function fillArrayViews(
  call: CallExpression,
  reading: ArrayElementView,
): readonly ArrayElementView[] | undefined {
  const fill = nativeFill(call);
  if (fill === undefined) return undefined;
  const original: ArrayElementView = { ...reading, value: fill.receiver };
  const literal = unwrapped(fill.receiver);
  if (isArrayLiteralExpression(literal) && literal.elements.length === 0) return [original];
  if (!fillMayWrite(fill.given, reading.index)) return [original];
  // A selected slot that a proven covering range replaces holds none of the receiver's element.
  const replaced = reading.index !== undefined && fillDefinitelyWritesSlot(call, reading.index);
  const views: ArrayElementView[] = replaced ? [] : [original];
  const input = fill.given[0];
  const captured = reading.capture === undefined ? {} : { capture: reading.capture };
  if (input !== undefined)
    views.push({ value: input, index: undefined, element: true, keys: reading.keys, ...captured });
  if (fill.unknown && fill.list !== undefined)
    views.push({
      value: fill.list,
      index: undefined,
      element: true,
      keys: ['0', ...(reading.keys ?? [])],
      ...captured,
    });
  if (fill.alternatives !== undefined)
    for (const alternate of fill.alternatives)
      views.push({
        value: alternate,
        index: undefined,
        element: true,
        keys: reading.keys,
        ...captured,
      });
  return views;
}

/** A selected existing slot is definitely replaced only by a proven covering range. */
export function fillDefinitelyWritesSlot(call: CallExpression, index: number): boolean {
  const fill = nativeFill(call);
  return fill !== undefined && definitelyWrites(fill, index);
}

/** A native fill with a supplied value may leave the original mapper result in this slot. */
export function retainedFillReceiver(
  call: CallExpression,
  index: number,
  lengthOf: (receiver: Expression) => number | undefined,
): Expression | undefined {
  const fill = nativeFill(call);
  return fill?.knownValue === true && !definitelyWrites(fill, index, lengthOf)
    ? fill.receiver
    : undefined;
}

function definitelyWrites(
  fill: Fill,
  index: number,
  lengthOf?: (receiver: Expression) => number | undefined,
): boolean {
  if (fill.unknown || (fill.alternatives?.length ?? 0) > 0) return false;
  const start = fillBound(fill.given[1], 0);
  const end = fillBound(fill.given[2], Infinity);
  if (start === undefined || end === undefined) return false;
  if (start >= 0 && end >= 0) return start <= index && end > index;
  const length = lengthOf?.(fill.receiver);
  if (length === undefined || index >= length) return false;
  return (
    (start < 0 ? Math.max(0, length + start) : start) <= index &&
    (end < 0 ? Math.max(0, length + end) : end) > index
  );
}

/** Original receivers and argument prefixes, without treating source-owned methods as native. */
function nativeFill(call: CallExpression): Fill | undefined {
  const borrowed = borrowedArrayMutation(call);
  if (borrowed !== undefined) {
    if (borrowed.method !== 'fill') return undefined;
    const expanded = framedArgumentPrefix(call, borrowed.given, Infinity);
    const spread = borrowed.given.find(isSpreadElement);
    return {
      receiver: borrowed.receiver,
      given: expanded.values,
      unknown: expanded.unknown || borrowed.unknownList !== undefined,
      knownValue: borrowed.unknownList === undefined && expanded.values.length > 0,
      list: borrowed.unknownList ?? (expanded.values.length === 0 ? spread?.expression : undefined),
      alternatives: expanded.alternatives ?? [],
    };
  }
  const member = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    frameMemberName(member) !== 'fill' ||
    sourceArrayFunction(call.expression)
  )
    return undefined;
  const expanded = framedArgumentPrefix(call, call.arguments, Infinity);
  const spread = call.arguments.find(isSpreadElement);
  return {
    receiver: member.expression,
    given: expanded.values,
    unknown: expanded.unknown,
    knownValue: expanded.values.length > 0,
    list: expanded.values.length === 0 ? spread?.expression : undefined,
    alternatives: expanded.alternatives ?? [],
  };
}

/** Definite empty or disjoint nonnegative ranges cannot replace a selected element. */
function fillMayWrite(given: readonly Expression[], index: number | undefined): boolean {
  const start = fillBound(given[1], 0);
  const end = fillBound(given[2], undefined);
  if (
    start !== undefined &&
    end !== undefined &&
    ((start >= 0 && end >= 0) || (start < 0 && end < 0)) &&
    end <= start
  )
    return false;
  if (index === undefined || index < 0) return true;
  if (start !== undefined && start >= 0 && index < start) return false;
  return end === undefined || end < 0 || index < end;
}

/** Source-known primitive bounds retain native integer conversion. */
function fillBound(
  value: Expression | undefined,
  fallback: number | undefined,
): number | undefined {
  if (value === undefined || globalPathOf(unwrapped(value))?.join('.') === 'undefined')
    return fallback;
  const constant = constantValue(unwrapped(value));
  if (constant === undefined || typeof constant === 'object') return undefined;
  const number = Number(constant);
  return Number.isNaN(number) ? 0 : Math.trunc(number);
}
