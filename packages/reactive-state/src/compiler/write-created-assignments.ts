import {
  type Expression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues } from './framed-held-members.ts';

/** Assigned descriptor selections retain original nodes at the native call's existing copy bound. */
export function assignedCreatedValues(
  value: Node,
  path: readonly string[],
  point: Node,
): readonly Expression[] {
  if (!isExpression(value)) return [];
  const keys = [...path];
  let source = unwrapped(value);
  while (isPropertyAccessExpression(source) || isElementAccessExpression(source)) {
    const key = frameMemberName(source);
    if (key === undefined) return [];
    keys.unshift(key);
    source = unwrapped(source.expression);
  }
  if (!isIdentifier(source)) return [];
  const selected = framedHeldValues(source, keys, point);
  return (selected?.held ?? []).flatMap((each) => {
    return framedSelectedValues(each.value, each.keys, point)
      .filter((part) => part.keys.length === 0)
      .map((part) => part.value);
  });
}
