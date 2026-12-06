import {
  type ClassLikeDeclaration,
  type Expression,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isFunctionLikeDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isParameterDeclaration,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { memberName } from './write-declarations.ts';

/** The literal name of a class field, method or accessor, which shadows a base's static member. */
export function staticName(member: Node): string | undefined {
  if (
    isPropertyDeclaration(member) ||
    isMethodDeclaration(member) ||
    isGetAccessorDeclaration(member) ||
    isSetAccessorDeclaration(member)
  ) {
    const isStatic = member.modifiers?.some(
      (modifier) => modifier.kind === SyntaxKind.StaticKeyword,
    );
    return isStatic === true ? memberName(member.name) : undefined;
  }
  return undefined;
}

/** The class whose static initializer owns `this` or `super`, with nested receivers left alone. */
export function staticOwner(value: Expression): ClassLikeDeclaration | undefined {
  for (let at: Node = value; !isSourceFile(at); at = at.parent) {
    const parent = at.parent;
    if (isClassStaticBlockDeclaration(parent)) return ownerOf(parent);
    if (isPropertyDeclaration(parent) && Object.is(parent.initializer, at))
      return parent.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) ===
        true
        ? ownerOf(parent)
        : undefined;
    if (
      isFunctionLikeDeclaration(parent) &&
      !isArrowFunction(parent) &&
      (Object.is(parent.body, at) || isParameterDeclaration(at))
    ) {
      return undefined;
    }
  }
  return undefined;
}

/** The class directly declaring this initializer or static block. */
function ownerOf(member: Node): ClassLikeDeclaration | undefined {
  const { parent } = member;
  return isClassDeclaration(parent) || isClassExpression(parent) ? parent : undefined;
}
