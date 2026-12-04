import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { initializerOf } from './framed.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const MAPS: ReadonlySet<string> = new Set(['Object.getOwnPropertyDescriptors']);
const LIMIT = 2048;

/** A constructor descriptor selected from an original native descriptor map or its aliases. */
export function descriptorMapInputs(value: Expression): readonly Expression[] | undefined {
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return [];
  const key = frameMemberName(value);
  if (key !== undefined && key !== 'constructor') return [];
  const pending: Expression[] = [value.expression];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let expression = pending.pop(); expression !== undefined; expression = pending.pop()) {
    const current = unwrapped(expression);
    if (seen.has(current)) continue;
    seen.add(current);
    if (seen.size > LIMIT) return undefined;
    descriptorMapStep(current, pending, found);
  }
  return found;
}

/** A whole alias or native call retains the source-written target at the read. */
function descriptorMapStep(value: Expression, pending: Expression[], found: Expression[]): void {
  if (isIdentifier(value)) {
    const initial = initializerOf(value);
    if (initial !== undefined) pending.push(initial);
    for (const assigned of regexpAssignments(value))
      if (assigned.keys.length === 0) pending.push(assigned.value);
  } else if (isCallExpression(value)) {
    const target = nativePrefixArguments(value, MAPS, 1)?.[0];
    if (target !== undefined) found.push(target);
  }
}
