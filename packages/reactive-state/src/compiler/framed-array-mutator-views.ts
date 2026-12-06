import {
  type CallExpression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { fillArrayViews } from './framed-array-fill-views.ts';
import { borrowedArrayMutation } from './framed-array-mutators.ts';
import { reorderedArrayView } from './framed-array-reorders.ts';
import type { ArrayElementView } from './framed-array-rest.ts';
import { arrayMethodMayBeOverridden } from './framed-arrays.ts';
import { frameMemberName } from './framed-bindings.ts';

const MUTATORS: ReadonlySet<string> = new Set(['copyWithin', 'fill', 'reverse', 'sort']);

/**
 * Whether the call is a native mutator named at an array the file may give a method of that name of
 * its own. The caller checks this before reading native slot views. A borrowed call runs the
 * native method whatever the array holds.
 */
export function arrayMutatorMayBeOverridden(call: CallExpression): boolean {
  if (borrowedArrayMutation(call) !== undefined) return false;
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const method = frameMemberName(member);
  return method !== undefined && MUTATORS.has(method) && arrayMethodMayBeOverridden(call, method);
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
