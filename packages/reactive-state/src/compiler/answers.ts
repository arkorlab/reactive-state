import {
  type ArrowFunction,
  type FunctionDeclaration,
  type FunctionExpression,
  type GetAccessorDeclaration,
  isArrowFunction,
  isBlock,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLikeDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  type MethodDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { MemberValue } from './exported-values.ts';

/**
 * What a function the code writes answers called, as the compile reads its code: what it returns,
 * and which of what a call gives it each of its parameters takes.
 */

/** A function that answers what its body returns: a getter, read. */
export type Answering =
  | ArrowFunction
  | FunctionDeclaration
  | FunctionExpression
  | GetAccessorDeclaration
  | MethodDeclaration;

/** Whether `node` is a function that answers what its body returns. */
export function isAnswering(node: Node): node is Answering {
  return (
    isFunctionDeclaration(node) ||
    isFunctionExpression(node) ||
    isArrowFunction(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node)
  );
}

/**
 * The declarations of the function `fn` is declared over overloads with — each signature, and the
 * one that implements them, any of which may answer a call as it is written: what the first
 * resolves to of a module's names is its first signature — or `fn` alone.
 */
export function overloadsOf(fn: Answering): readonly Answering[] {
  if (!isFunctionDeclaration(fn) || fn.name === undefined) {
    return [fn];
  }
  const { name, parent } = fn;
  const clause = parent.kind === SyntaxKind.CaseClause || parent.kind === SyntaxKind.DefaultClause;
  if (!clause && !isSourceFile(parent) && !isBlock(parent) && !isModuleBlock(parent)) {
    return [fn];
  }
  // A clause of a switch lists its statements after the case expression, as its children.
  const found: FunctionDeclaration[] = [];
  parent.forEachChild((each) => {
    if (isFunctionDeclaration(each) && each.name?.text === name.text) found.push(each);
  });
  return found;
}

/** The function that answers what a module declares is called: one written, a method, a getter. */
export function answeringOf(value: MemberValue | undefined): Answering | undefined {
  if (value === undefined || isClassDeclaration(value)) {
    return undefined;
  }
  const fn =
    isFunctionDeclaration(value) || isMethodDeclaration(value) || isGetAccessorDeclaration(value)
      ? value
      : unwrapped(value);
  return isAnswering(fn) ? fn : undefined;
}

/** Whether `node` is a function of its own, whose `return`s are its own. */
export function isFunctionLike(node: Node): boolean {
  return (
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isClassExpression(node) ||
    isClassDeclaration(node)
  );
}

/**
 * The body `node` has of its own: a function's, a class static block's or a namespace's, the kinds
 * that hold one; `undefined` of every other node.
 */
export function ownBody(node: Node): Node | undefined {
  return isFunctionLikeDeclaration(node) ||
    isClassStaticBlockDeclaration(node) ||
    isModuleDeclaration(node)
    ? node.body
    : undefined;
}
