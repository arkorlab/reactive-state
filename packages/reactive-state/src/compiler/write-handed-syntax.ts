import {
  type Expression,
  type Identifier,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isCaseClause,
  isComputedPropertyName,
  isConditionalExpression,
  isDeleteExpression,
  isDoStatement,
  isElementAccessExpression,
  isExportAssignment,
  isExportDeclaration,
  isNamedExports,
  isExpressionStatement,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isIdentifier,
  isIfStatement,
  isNewExpression,
  isNonNullExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isReturnStatement,
  isSatisfiesExpression,
  isSourceFile,
  isSwitchStatement,
  isTaggedTemplateExpression,
  isTemplateSpan,
  isThrowStatement,
  isTypeAssertion,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isVoidExpression,
  isWhileStatement,
  isYieldExpression,
  type Node,
  NodeFlags,
  SyntaxKind,
  type VariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { type FrameBinding, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import type { Keys } from './write-declarations.ts';
import { type Callable, isCallable } from './write-handed-formals.ts';

/**
 * How the code around a use of what a formal holds stands, by its syntax alone, for the walk of
 * `write-handed-climb.ts`: a wrapper, an assignment, an answer, a read, the scope a name is read in
 * and whether its module exports it; and whether a member read by a key is only read (`keyedRead`).
 */

/** Whether `node` is a wrapper whose value is what it wraps: parentheses, a cast, `!`. */
export function isWrapping(node: Node): boolean {
  return (
    isParenthesizedExpression(node) ||
    isAsExpression(node) ||
    isSatisfiesExpression(node) ||
    isNonNullExpression(node) ||
    isTypeAssertion(node)
  );
}

/** The outermost of the wrappers around `node`, or `node`. */
export function outerOf(node: Node): Node {
  let at = node;
  while (isWrapping(at.parent)) at = at.parent;
  return at;
}

/** Whether `node` assigns `value` as it is to what it writes: `=`, `&&=`, `||=`, `??=`. */
export function assigns(
  node: Node,
  value: Node,
): node is Expression & { readonly left: Expression } {
  if (!isBinaryExpression(node) || node.right !== value) return false;
  const operator = node.operatorToken.kind;
  return (
    operator === SyntaxKind.EqualsToken ||
    operator === SyntaxKind.AmpersandAmpersandEqualsToken ||
    operator === SyntaxKind.BarBarEqualsToken ||
    operator === SyntaxKind.QuestionQuestionEqualsToken
  );
}

/**
 * Whether `outer`, a member read by a key the compile cannot name, is only read: not what a call, a
 * construction or a tag runs, nor what one is read off to run — `this[key]()`, `this[key].m()` —
 * nor handed to one, given to a name, yielded or thrown.
 */
export function keyedRead(outer: Node): boolean {
  const { parent } = outer;
  if (isCallExpression(parent) || isNewExpression(parent) || isTaggedTemplateExpression(parent))
    return false;
  const member = isPropertyAccessExpression(parent) || isElementAccessExpression(parent);
  if (member && parent.expression === outer && runAt(outerOf(parent))) return false;
  const given =
    isVariableDeclaration(parent) ||
    isBindingElement(parent) ||
    isYieldExpression(parent) ||
    isThrowStatement(parent) ||
    assigns(parent, outer);
  return !given;
}

/** Whether `node` is what a call, a construction or a tag runs. */
function runAt(node: Node): boolean {
  const { parent } = node;
  if (isCallExpression(parent) || isNewExpression(parent)) return parent.expression === node;
  return isTaggedTemplateExpression(parent) && parent.tag === node;
}

/** The function-like node, or the file, a declaration's names are read in. */
export function scopeOf(declaration: Node): Node {
  let at = declaration.parent;
  while (!isSourceFile(at) && !isCallable(at)) at = at.parent;
  return at;
}

/** Whether `list` declares with `using` or `await using`, which disposes what it binds as its block ends. */
export function isUsing(list: VariableDeclarationList): boolean {
  // eslint-disable-next-line no-bitwise -- TypeScript says `using` in these flags alone.
  return (list.flags & NodeFlags.Using) !== 0;
}

/** Whether `declaration` disposes what it binds (`using`, `await using`). */
export function disposes(declaration: Node): boolean {
  return (
    isVariableDeclaration(declaration) &&
    isVariableDeclarationList(declaration.parent) &&
    isUsing(declaration.parent)
  );
}

/** Whether a variable's declaration exports it, by its statement or an export list: what another module may write. */
export function isExported(declaration: FrameBinding, name: Identifier): boolean {
  const statement = declaration.parent.parent;
  const exported =
    isVariableStatement(statement) &&
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true;
  if (exported) return true;
  const matches = (node: Node): boolean =>
    isIdentifier(node) && node.text === name.text && frameDeclarationOf(node) === declaration;
  return declaration.getSourceFile().statements.some((each) => {
    if (isExportAssignment(each)) return matches(unwrapped(each.expression));
    if (!isExportDeclaration(each) || each.moduleSpecifier !== undefined || each.isTypeOnly)
      return false;
    const clause = each.exportClause;
    return (
      clause !== undefined &&
      isNamedExports(clause) &&
      clause.elements.some(
        (entry) => !entry.isTypeOnly && matches(entry.propertyName ?? entry.name),
      )
    );
  });
}

/** The root name of a member chain and the keys from it to the chain's slot: `box` and `['viewer']` of `box.viewer`. */
export function rootAndKeys(target: Expression): {
  readonly root: Expression;
  readonly keys: Keys;
} {
  const keys: (string | undefined)[] = [];
  let at = unwrapped(target);
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    keys.unshift(frameMemberName(at));
    at = unwrapped(at.expression);
  }
  return { root: at, keys };
}

/**
 * Whether `parent` writes into `at`, where it is an assignment, `++`, `--`, `delete` or a `for …
 * in`'s head: of a member slot of what the formal holds alone (`slot`), not of a name or of what
 * holds it. A binary or unary operation that only reads the operand answers false. Other forms are left to the caller.
 */
export function writtenAt(parent: Node, at: Node, slot: boolean): boolean | undefined {
  if (isBinaryExpression(parent)) {
    const operator = parent.operatorToken.kind;
    const assigning =
      operator >= SyntaxKind.FirstAssignment && operator <= SyntaxKind.LastAssignment;
    return parent.left === at && assigning && slot;
  }
  if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) {
    const counts =
      parent.operator === SyntaxKind.PlusPlusToken ||
      parent.operator === SyntaxKind.MinusMinusToken;
    return counts && slot;
  }
  if (isDeleteExpression(parent)) return slot;
  if (isForInStatement(parent) || isForOfStatement(parent))
    return parent.initializer === at && slot;
  return undefined;
}

/** Whether `parent` answers `at` to what calls the function around it: a `return`, a `yield`. */
export function answers(parent: Node, at: Node): boolean {
  return (
    isReturnStatement(parent) ||
    (isArrowFunction(parent) && parent.body === at) ||
    (isYieldExpression(parent) && parent.asteriskToken === undefined)
  );
}

/**
 * Whether what `parent` answers is `fn`'s own, which the caller's read of what it answers follows
 * (`write-call-returns.ts`): none of a function within it, a getter's or a closure's.
 */
export function ownedBy(parent: Node, fn: Callable): boolean {
  if (isArrowFunction(parent)) return parent === fn;
  for (let at = parent.parent; !isSourceFile(at); at = at.parent) {
    if (isCallable(at)) return at === fn;
  }
  return false;
}

/** Whether `parent` reads `at` alone: a statement of it, a condition, a key, text. */
export function reads(parent: Node, at: Node): boolean {
  return (
    isExpressionStatement(parent) ||
    isVoidExpression(parent) ||
    isTypeOfExpression(parent) ||
    isIfStatement(parent) ||
    isWhileStatement(parent) ||
    isDoStatement(parent) ||
    isForStatement(parent) ||
    isForInStatement(parent) ||
    isSwitchStatement(parent) ||
    isCaseClause(parent) ||
    (isConditionalExpression(parent) && parent.condition === at) ||
    isComputedPropertyName(parent) ||
    (isTemplateSpan(parent) && !isTaggedTemplateExpression(parent.parent.parent)) ||
    (isElementAccessExpression(parent) && parent.argumentExpression === at)
  );
}
