import {
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isDoStatement,
  isExpression,
  isExpressionStatement,
  isForStatement,
  isGetAccessorDeclaration,
  isIfStatement,
  isPrefixUnaryExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isTypeOfExpression,
  isVoidExpression,
  isWhileStatement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { keyOf } from './class-member-entries.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import type { HeldMethods } from './held-methods.ts';
import { answersOf } from './kept-code.ts';
import { methodBodies } from './method-bodies.ts';
import { projectReceiver, type ReceiverProjection } from './receiver-method-calls.ts';
import { receiverPath } from './this-aliases.ts';
import { useOf } from './uses.ts';

const BOOLEAN = new Set(['Boolean']);
const EQUALITY: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
]);

/** A private read executes its lexical getter on the object to the left of the private name. */
export function privateGetterWrites(
  node: Node,
  methods: HeldMethods,
  prior: ReceiverProjection | undefined,
  visit: (body: Node, projection: ReceiverProjection, observe: boolean) => boolean,
): boolean {
  if (!isPropertyAccessExpression(node) || !isPrivateIdentifier(node.name)) return false;
  const key = keyOf(node.name);
  const entry = key === undefined ? undefined : methods.get(key);
  if (entry === undefined || receiverPath(node.expression) === undefined) return false;
  const { at, parent } = useOf(node);
  if (
    isBinaryExpression(parent) &&
    parent.left === at &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken
  )
    return false;
  const projection = projectReceiver({ receiver: node.expression, keys: [] }, prior);
  const observe = isExpression(at) && observesValue(at, parent);
  let changed = false;
  for (const body of methodBodies(entry)) {
    if (isGetAccessorDeclaration(body)) changed = visit(body, projection, observe) || changed;
  }
  return changed;
}

/** Uses that consume a result without invoking or retaining the function it may hold. */
function observesValue(at: Expression, parent: Node): boolean {
  if (isBinaryExpression(parent))
    return (
      EQUALITY.has(parent.operatorToken.kind) ||
      (parent.left === at && parent.operatorToken.kind === SyntaxKind.CommaToken)
    );
  if (isIfStatement(parent) || isWhileStatement(parent) || isDoStatement(parent))
    return parent.expression === at;
  if (isConditionalExpression(parent)) return parent.condition === at;
  if (isForStatement(parent)) return parent.condition === at;
  if (isCallExpression(parent))
    return parent.expression !== at && framedNativeConstructor(parent.expression, BOOLEAN);
  return (
    isTypeOfExpression(parent) ||
    isVoidExpression(parent) ||
    isExpressionStatement(parent) ||
    (isPrefixUnaryExpression(parent) && parent.operator === SyntaxKind.ExclamationToken)
  );
}

/** Directly returned closures are created in the getter and run only if the consumer invokes them. */
export function returnedGetterArrows(method: Node): ReadonlySet<Node> {
  const deferred = new Set<Node>();
  const pending: Expression[] = [...answersOf(method)];
  for (let expr = pending.pop(); expr !== undefined; expr = pending.pop()) {
    const value = unwrapped(expr);
    if (isArrowFunction(value)) deferred.add(value);
    else if (isConditionalExpression(value)) pending.push(value.whenTrue, value.whenFalse);
    else if (isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.CommaToken)
      pending.push(value.right);
  }
  return deferred;
}
