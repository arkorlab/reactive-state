import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isDecorator,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isReturnStatement,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  type Node,
  type PropertyDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { startupField } from './kept-fields.ts';
import { readsBinding } from './scope.ts';

/** Whether code runs as a module loads, or anew each time a function of it is called or constructed. */

/** Whether `node` runs anew for a call or instance: a function or an instance field's initializer. */
export function isFunctionCode(node: Node): boolean {
  return (
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isInstanceField(node)
  );
}

/** Whether `child` runs in deferred code. Computed member names and decorators run at definition. */
export function isCodeAt(node: Node, child: Node, grandchild: Node | undefined): boolean {
  if (grandchild !== undefined && isParameterDeclaration(child) && isDecorator(grandchild)) {
    return false;
  }
  return (
    isFunctionCode(node) &&
    !isComputedPropertyName(child) &&
    !isDecorator(child) &&
    (!isPropertyDeclaration(node) || (Object.is(node.initializer, child) && !startupField(node)))
  );
}

/** Parentheses, `as`, `satisfies` and `!` preserve the runtime expression they wrap. */
export function isTypeWrapper(node: Node): node is Node & { readonly expression: Expression } {
  return (
    isParenthesizedExpression(node) ||
    isAsExpression(node) ||
    isSatisfiesExpression(node) ||
    isNonNullExpression(node)
  );
}

/** Whether `fn`, a function, is called where it is written, once: `(() => { … })()`. */
export function isCalledInPlace(fn: Node): boolean {
  let at = fn;
  while (isTypeWrapper(at.parent)) at = at.parent;
  const call = at.parent;
  return isCallExpression(call) && call.expression === at;
}

/** An instance field's initializer runs at construction; its computed key runs at class definition. */
export function isInstanceField(node: Node): node is PropertyDeclaration {
  return (
    isPropertyDeclaration(node) &&
    node.initializer !== undefined &&
    node.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) !== true
  );
}

/** Whether `node` runs each time a function the module declares is called, not once as it loads. */
export function runsPerCall(node: Node): boolean {
  let child = node;
  let grandchild: Node | undefined;
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (isCodeAt(at, child, grandchild) && !isCalledInPlace(at)) {
      return true;
    }
    grandchild = child;
    child = at;
  }
  return false;
}

/** What `fn` answers: its arrow's expression, or what its own `return`s give — none of a function's within it. */
export function answersOf(fn: Node): readonly Expression[] {
  if (isArrowFunction(fn) && !isBlock(fn.body)) {
    return [fn.body];
  }
  const answers: Expression[] = [];
  const visit = (node: Node): void => {
    if (node !== fn && isFunctionCode(node)) {
      return;
    }
    if (isReturnStatement(node) && node.expression !== undefined) {
      answers.push(node.expression);
    }
    node.forEachChild(visit);
  };
  visit(fn);
  return answers;
}

/**
 * What `node`, what an assignment or a loop writes into, writes into each: of a pattern, each of its
 * targets, in turn — `[n] = [n + 1]`, `({ a: kept.x } = value)`, a default's, `[n = 0] = …`, a
 * rest's — of anything else, itself.
 */
export function targetsOf(node: Node): readonly Node[] {
  let target = node;
  while (isTypeWrapper(target)) target = target.expression;
  if (isArrayLiteralExpression(target)) {
    return target.elements.flatMap((element) =>
      targetsOf(isSpreadElement(element) ? element.expression : element),
    );
  }
  if (isObjectLiteralExpression(target)) {
    return target.properties.flatMap((property): readonly Node[] => {
      if (isPropertyAssignment(property)) {
        return targetsOf(property.initializer);
      }
      if (isShorthandPropertyAssignment(property)) {
        return [property.name];
      }
      return isSpreadAssignment(property) ? targetsOf(property.expression) : [];
    });
  }
  return isBinaryExpression(target) && target.operatorToken.kind === SyntaxKind.EqualsToken
    ? targetsOf(target.left)
    : [target];
}

/** The name `node` is of, past the members it reads and what wraps it: `cache` of `cache[key].x`. */
export function rootOf(node: Node): Identifier | undefined {
  let each = node;
  while (
    isPropertyAccessExpression(each) ||
    isElementAccessExpression(each) ||
    isTypeWrapper(each)
  ) {
    each = each.expression;
  }
  return isIdentifier(each) && readsBinding(each) ? each : undefined;
}
