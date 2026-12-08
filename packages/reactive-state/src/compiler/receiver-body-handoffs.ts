import {
  type BinaryExpression,
  isAsExpression,
  isBinaryExpression,
  isElementAccessExpression,
  isNonNullExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isSatisfiesExpression,
  isTypeAssertion,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { ownsThis, thisOwner } from './class-instance-home.ts';
import { isTypeOnly } from './scope.ts';
import type { StreamReceiver } from './written-streams.ts';

/** Each function's answer of `handsOnThis`, read once. */
const HANDED = new WeakMap<Node, boolean>();

/**
 * The receiver a loop's `this` stands for, unless the function the loop is in hands `this` on. The
 * `body` a retained object holds where its method is called proves a loop over `this.body` quiet
 * only while nothing in the method can replace it: a helper given `this` may put a stream there
 * (in this call, or in an earlier one, since the object keeps it), and nothing follows what the
 * helper writes through its parameter.
 */
export function receiverUnlessHandedOn(
  loop: Node,
  receiver: StreamReceiver | undefined,
): StreamReceiver | undefined {
  if (receiver === undefined) return undefined;
  const owner = thisOwner(loop);
  return owner !== undefined && handsOnThis(owner) ? undefined : receiver;
}

/** Whether `fn` uses its own `this` as a value (handed to a call, named, held) and not only to select a member. */
function handsOnThis(fn: Node): boolean {
  const known = HANDED.get(fn);
  if (known !== undefined) return known;
  let found = false;
  const pending: Node[] = [];
  fn.forEachChild((child) => {
    pending.push(child);
  });
  for (let node = pending.pop(); node !== undefined && !found; node = pending.pop()) {
    if (ownsThis(node) || isTypeOnly(node)) continue;
    if (node.kind === SyntaxKind.ThisKeyword) found = !selectsMember(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  HANDED.set(fn, found);
  return found;
}

/** Whether `read` of `this` only names members: `this.body`, `this[key]`, `const { body } = this`, through any cast. */
function selectsMember(read: Node): boolean {
  let child: Node = read;
  let parent: Node = read.parent;
  while (
    isParenthesizedExpression(parent) ||
    isAsExpression(parent) ||
    isNonNullExpression(parent) ||
    isSatisfiesExpression(parent) ||
    isTypeAssertion(parent)
  ) {
    child = parent;
    parent = parent.parent;
  }
  if (isPropertyAccessExpression(parent) || isElementAccessExpression(parent))
    return parent.expression === child;
  // The one expression a declaration holds is its initializer: `const { body } = this`.
  if (isVariableDeclaration(parent)) return isObjectBindingPattern(parent.name);
  return isBinaryExpression(parent) && assignsMembers(parent, child);
}

/** Whether `child` is what `({ body } = this)` takes apart. */
function assignsMembers(assignment: BinaryExpression, child: Node): boolean {
  return (
    assignment.operatorToken.kind === SyntaxKind.EqualsToken &&
    assignment.right === child &&
    isObjectLiteralExpression(assignment.left)
  );
}
