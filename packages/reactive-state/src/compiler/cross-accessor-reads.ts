import {
  type AccessorDeclaration,
  type ElementAccessExpression,
  isGetAccessorDeclaration,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
} from 'typescript/ast';

import { keyOf } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';

const ACCESSORS = new WeakMap<SourceFile, readonly AccessorDeclaration[]>();

/** The getters and setters one source file declares, in a class or an object literal, listed once per file. */
function accessorsOf(file: SourceFile): readonly AccessorDeclaration[] {
  const known = ACCESSORS.get(file);
  if (known !== undefined) return known;
  const found: AccessorDeclaration[] = [];
  const visit = (node: Node): void => {
    if (isGetAccessorDeclaration(node) || isSetAccessorDeclaration(node)) found.push(node);
    node.forEachChild(visit);
  };
  visit(file);
  ACCESSORS.set(file, found);
  return found;
}

/**
 * The accessors an access of a member may run: the getters and setters of its file that name it, or
 * every one of them for a key the code does not show. A getter's body runs where the property is
 * read, and a setter's where it is assigned, though neither is called.
 */
export function accessorsRead(
  access: PropertyAccessExpression | ElementAccessExpression,
): readonly AccessorDeclaration[] {
  const accessors = accessorsOf(access.getSourceFile());
  if (accessors.length === 0) return accessors;
  const key = isPropertyAccessExpression(access) ? keyOf(access.name) : frameMemberName(access);
  if (key === undefined) return accessors;
  return accessors.filter((accessor) => {
    const named = keyOf(accessor.name);
    return named === undefined || named === key;
  });
}
