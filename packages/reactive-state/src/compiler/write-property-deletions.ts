import {
  type Expression,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedArgumentPrefix, framedKeyNames, framedMemberNames } from './framed-keys.ts';
import { isTypeOnly } from './scope.ts';

export interface PropertyDeletion {
  readonly receiver: Expression;
  readonly names: readonly string[] | undefined;
}

const DELETIONS = new WeakMap<SourceFile, readonly PropertyDeletion[]>();
const REFLECT_DELETE_SLOTS = 2;

/** The possible native own-property deletions written in one source file. */
export function propertyDeletions(file: SourceFile): readonly PropertyDeletion[] {
  const known = DELETIONS.get(file);
  if (known !== undefined) return known;
  const found: PropertyDeletion[] = [];
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    const use = writtenDeletion(node);
    if (use !== undefined && framedPossibleBranch(node)) found.push(use);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  DELETIONS.set(file, found);
  return found;
}

function writtenDeletion(node: Node): PropertyDeletion | undefined {
  if (isDeleteExpression(node)) {
    const slot = unwrapped(node.expression);
    if (isPropertyAccessExpression(slot) && isPrivateIdentifier(slot.name)) return undefined;
    return isPropertyAccessExpression(slot) || isElementAccessExpression(slot)
      ? { receiver: slot.expression, names: framedMemberNames(slot) }
      : undefined;
  }
  if (
    !isCallExpression(node) ||
    globalPathOf(unwrapped(node.expression))?.join('.') !== 'Reflect.deleteProperty'
  )
    return undefined;
  const [receiver, key] = framedArgumentPrefix(node, node.arguments, REFLECT_DELETE_SLOTS).values;
  return receiver === undefined
    ? undefined
    : { receiver, names: key === undefined ? undefined : framedKeyNames(key) };
}
