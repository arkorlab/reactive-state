import {
  type ArrayLiteralExpression,
  type Expression,
  isArrayLiteralExpression,
  isSpreadElement,
} from 'typescript/ast';

import type { Resolve } from './numbers.ts';
import { writtenOf } from './throw-shapes.ts';

export interface ArrayBindingElements {
  readonly elements: readonly Expression[];
  readonly spreadAt: number | undefined;
}

interface ArrayRead {
  readonly array: ArrayLiteralExpression;
  readonly iterator: Iterator<Expression>;
  readonly elements: Expression[];
  spreadAt: number | undefined;
}

/** Literal spreads may supply nested bindings. Read each resolved literal once, up to the last binding. */
export function arrayBindingElements(
  source: Expression,
  resolve: Resolve | undefined,
  limit: number,
): ArrayBindingElements | undefined {
  if (!isArrayLiteralExpression(source)) return undefined;
  const root = start(source);
  const stack = [root];
  const open = new Set([source]);
  const known = new Map<ArrayLiteralExpression, ArrayBindingElements>();
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const next = frame.iterator.next();
    if (next.done === true || frame.elements.length >= limit) {
      stack.pop();
      open.delete(frame.array);
      known.set(frame.array, frame);
      const parent = stack.at(-1);
      if (parent !== undefined) append(parent, frame, limit);
      continue;
    }
    if (!isSpreadElement(next.value)) {
      frame.elements.push(next.value);
      continue;
    }
    const nested = writtenOf(next.value.expression, resolve);
    if (!isArrayLiteralExpression(nested) || open.has(nested)) {
      frame.spreadAt ??= frame.elements.length;
      continue;
    }
    const previous = known.get(nested);
    if (previous === undefined) {
      stack.push(start(nested));
      open.add(nested);
    } else append(frame, previous, limit);
  }
  return root;
}

function start(array: ArrayLiteralExpression): ArrayRead {
  return { array, iterator: array.elements.values(), elements: [], spreadAt: undefined };
}

/** An unknown length in the child can shift the parent's slots starting at the copied offset. */
function append(parent: ArrayRead, child: ArrayBindingElements, limit: number): void {
  if (child.spreadAt !== undefined) parent.spreadAt ??= parent.elements.length + child.spreadAt;
  for (const element of child.elements) {
    if (parent.elements.length >= limit) return;
    parent.elements.push(element);
  }
}
