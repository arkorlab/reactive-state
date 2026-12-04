import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues, replacesMember } from './framed-held-members.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import type { MemberWrite } from './framed-member-writes.ts';
import { constantOrigin } from './framed-sources.ts';

/** All literal allocations a saved path may hold, when each reaching source identifies one. */
export function capturedObjects(
  name: Identifier,
  keys: readonly string[],
  point: Node,
): readonly Expression[] {
  const held = framedHeldValues(name, keys, point);
  if (held === undefined) return [];
  const sources = held.initial === undefined ? held.held : [...held.held, held.initial];
  const objects = new Set<Expression>();
  for (const source of sources) {
    const selections = framedSelectedValues(source.value, source.keys, point);
    if (selections.length === 0) return [];
    for (const selected of selections) {
      const value = constantOrigin(selected.value);
      if (
        value === undefined ||
        selected.keys.length > 0 ||
        (!isObjectLiteralExpression(value) && !isArrayLiteralExpression(value))
      )
        return [];
      objects.add(value);
    }
  }
  return [...objects];
}

/** The name actually written, before the member index groups its whole-binding aliases. */
export function writtenObjectName(node: Node): Identifier | undefined {
  let target: Expression | undefined;
  if (isCallExpression(node)) [target] = framedArgumentPrefix(node, node.arguments).values;
  else if (isBinaryExpression(node)) target = node.left;
  if (target === undefined) return undefined;
  let root = unwrapped(target);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root))
    root = unwrapped(root.expression);
  return isIdentifier(root) ? root : undefined;
}

/** Only assignments to proven data slots can discard previous values on a captured object. */
export function replacesCapturedSlot(
  objects: readonly Expression[],
  write: Pick<MemberWrite, 'node' | 'path'>,
): boolean {
  return objects.length > 0 && objects.every((object) => replacesMember(object, write, []));
}
