import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { fillArrayViews } from './framed-array-fill-views.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { borrowedArrayMutation } from './framed-array-mutators.ts';
import { reorderedArrayView } from './framed-array-reorders.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { arrayMethodMayBeOverridden } from './framed-arrays.ts';
import { framedAtMethod } from './framed-at-methods.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietData, framedQuietSource } from './framed-native-evaluation.ts';

const MUTATORS: ReadonlySet<string> = new Set(['copyWithin', 'fill', 'reverse', 'sort']);

/**
 * Whether the call is a native mutator named at an array the file may give a method of that name of
 * its own. The caller checks this before reading native slot views. A borrowed call runs the
 * native method whatever the array holds.
 */
export function arrayMutatorMayBeOverridden(
  call: CallExpression,
  index: number | undefined,
): boolean {
  if (borrowedArrayMutation(call) !== undefined) return false;
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const method = frameMemberName(member);
  if (method === undefined || !MUTATORS.has(method)) return false;
  if (sourceArrayFunction(member))
    return framedAtMethod(member, (value) => !quietResult(value, index)) !== false;
  return arrayMethodMayBeOverridden(call, method);
}

/** A source-written method can return a fresh array whose selected value is ordinary data. */
function quietResult(result: Expression, index: number | undefined): boolean {
  const value = framedQuietSource(result);
  if (value === undefined || !isArrayLiteralExpression(value)) return false;
  if (index === undefined || value.elements.some((each) => isSpreadElement(each)))
    return framedQuietData(value);
  const selected = value.elements.at(index);
  return selected === undefined || framedQuietData(selected);
}

/** Slot views for native fill, reverse and sort. The index-specific copyWithin reader handles its own ranges. */
export function mutatorArrayViews(
  reading: ArrayElementView,
): readonly ArrayElementView[] | undefined {
  if (!isCallExpression(reading.value)) return undefined;
  const fill = fillArrayViews(reading.value, reading);
  if (fill !== undefined) return fill;
  const reordered = reorderedArrayView(reading);
  return reordered === undefined ? undefined : [reordered];
}
