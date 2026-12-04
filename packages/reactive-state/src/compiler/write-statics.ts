import {
  type ArrowFunction,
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
  type MethodDeclaration,
  type Node,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { thisOwner } from './class-instance-home.ts';
import { memberName } from './write-declarations.ts';
import { isStatic as isStaticClassMember } from './write-handed-classes.ts';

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

/** A static method's lexical `this` is supplied by the actual member call. */
export function staticThisMethod(value: Expression): MethodDeclaration | undefined {
  const owner = staticThisBody(value);
  return owner !== undefined && isMethodDeclaration(owner) ? owner : undefined;
}

export type StaticBody = MethodDeclaration | SetAccessorDeclaration;
export type StaticExecution = StaticBody | ArrowFunction;

/** An assignment can enter a static setter with the assigned class as its receiver. */
export function staticThisBody(value: Expression): StaticBody | undefined {
  const owner = thisOwner(value);
  return owner !== undefined &&
    (isMethodDeclaration(owner) || isSetAccessorDeclaration(owner)) &&
    isStaticClassMember(owner)
    ? owner
    : undefined;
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
