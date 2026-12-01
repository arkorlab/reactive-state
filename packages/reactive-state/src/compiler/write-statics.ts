import {
  type ClassLikeDeclaration,
  type Expression,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { memberName } from './write-declarations.ts';

/** The literal name of a class field, method or accessor, which shadows a base's static member. */
export function staticName(member: Node): string | undefined {
  return isPropertyDeclaration(member) ||
    isMethodDeclaration(member) ||
    isGetAccessorDeclaration(member) ||
    isSetAccessorDeclaration(member)
    ? memberName(member.name)
    : undefined;
}

/** The class whose static initializer owns `this` or `super`, with nested receivers left alone. */
export function staticOwner(value: Expression): ClassLikeDeclaration | undefined {
  for (let at: Node = value; !isSourceFile(at); at = at.parent) {
    const parent = at.parent;
    if (isClassStaticBlockDeclaration(parent)) {
      const owner = parent.parent;
      return isClassDeclaration(owner) || isClassExpression(owner) ? owner : undefined;
    }
    if (isPropertyDeclaration(parent)) {
      const owner = parent.parent;
      return isExpression(at) &&
        parent.initializer === at &&
        parent.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true &&
        (isClassDeclaration(owner) || isClassExpression(owner))
        ? owner
        : undefined;
    }
    if (
      isFunctionDeclaration(parent) ||
      isFunctionExpression(parent) ||
      isMethodDeclaration(parent) ||
      isGetAccessorDeclaration(parent) ||
      isSetAccessorDeclaration(parent) ||
      isClassDeclaration(parent) ||
      isClassExpression(parent)
    ) {
      return undefined;
    }
  }
  return undefined;
}
