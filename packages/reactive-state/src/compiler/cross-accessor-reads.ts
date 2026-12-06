import {
  type ElementAccessExpression,
  type GetAccessorDeclaration,
  isGetAccessorDeclaration,
  isPropertyAccessExpression,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
} from 'typescript/ast';

import { keyOf } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';

const GETTERS = new WeakMap<SourceFile, readonly GetAccessorDeclaration[]>();

/** The getters one source file declares, in a class or an object literal, listed once per file. */
function gettersOf(file: SourceFile): readonly GetAccessorDeclaration[] {
  const known = GETTERS.get(file);
  if (known !== undefined) return known;
  const found: GetAccessorDeclaration[] = [];
  const visit = (node: Node): void => {
    if (isGetAccessorDeclaration(node)) found.push(node);
    node.forEachChild(visit);
  };
  visit(file);
  GETTERS.set(file, found);
  return found;
}

/**
 * The getters a read of a member may run: those of its file that name it, or every one of them for a
 * key the code does not show. A getter's body runs where the property is read, though it is not called.
 */
export function gettersRead(
  access: PropertyAccessExpression | ElementAccessExpression,
): readonly GetAccessorDeclaration[] {
  const getters = gettersOf(access.getSourceFile());
  if (getters.length === 0) return getters;
  const key = isPropertyAccessExpression(access) ? keyOf(access.name) : frameMemberName(access);
  if (key === undefined) return getters;
  return getters.filter((getter) => {
    const named = keyOf(getter.name);
    return named === undefined || named === key;
  });
}
