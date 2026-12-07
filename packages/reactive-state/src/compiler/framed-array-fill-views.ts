import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isArrayLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { arrayIntegerBound } from './framed-array-index.ts';
import { borrowedArrayMutation } from './framed-array-mutators.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix, framedPossibleArguments } from './framed-keys.ts';
import { memberName } from './write-member-names.ts';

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
  const length = receiverLength(fill.receiver);
  if (
    length === 0 ||
    (length !== undefined && reading.index !== undefined && reading.index >= length)
  )
    return [original];
  if (!fillMayWrite(fill.given, reading.index, length)) return [original];
  // A selected slot that a proven covering range replaces holds none of the receiver's element.
  const replaced = reading.index !== undefined && definitelyWrites(fill, reading.index, length);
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
  return fill !== undefined && definitelyWrites(fill, index, receiverLength(fill.receiver));
}

/**
 * A native fill with a supplied value may leave the original mapper result in this slot. The
 * caller knows the length of a receiver the fill itself cannot read, such as a mapped literal.
 */
export function retainedFillReceiver(
  call: CallExpression,
  index: number,
  lengthOf: (receiver: Expression) => number | undefined,
): Expression | undefined {
  const fill = nativeFill(call);
  if (fill?.knownValue !== true) return undefined;
  const length = lengthOf(fill.receiver) ?? receiverLength(fill.receiver);
  return definitelyWrites(fill, index, length) ? undefined : fill.receiver;
}

function definitelyWrites(fill: Fill, index: number, length: number | undefined): boolean {
  if (
    length === undefined ||
    index >= length ||
    fill.unknown ||
    (fill.alternatives?.length ?? 0) > 0
  )
    return false;
  const start = fillBound(fill.given[1], 0, length);
  const end = fillBound(fill.given[2], length, length);
  return start !== undefined && end !== undefined && start <= index && end > index;
}

/** A known native length turns either signed bound into a clamped receiver position. */
function fillBound(
  value: Expression | undefined,
  fallback: number | undefined,
  length: number | undefined,
): number | undefined {
  const bound = arrayIntegerBound(value, fallback);
  if (bound === undefined || length === undefined) return bound;
  return bound < 0 ? Math.max(0, length + bound) : Math.min(bound, length);
}

/** A fresh literal has a known native length only where its own data establishes it. */
function receiverLength(receiver: Expression): number | undefined {
  const written = unwrapped(receiver);
  if (isArrayLiteralExpression(written))
    return written.elements.some((each) => isSpreadElement(each))
      ? undefined
      : written.elements.length;
  if (!isObjectLiteralExpression(written)) return undefined;
  for (const property of written.properties.toReversed()) {
    if (isSpreadAssignment(property)) return undefined;
    const name = memberName(property.name);
    if (name === undefined) return undefined;
    if (name !== 'length') continue;
    const bound = isPropertyAssignment(property)
      ? arrayIntegerBound(property.initializer, 0)
      : undefined;
    return bound === undefined ? undefined : Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, bound));
  }
  return undefined;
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
      alternatives: framedPossibleArguments(expanded),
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
    alternatives: framedPossibleArguments(expanded),
  };
}

/** Definite empty or disjoint ranges cannot replace a selected element. */
function fillMayWrite(
  given: readonly Expression[],
  index: number | undefined,
  length: number | undefined,
): boolean {
  const start = fillBound(given[1], 0, length);
  const end = fillBound(given[2], length, length);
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
