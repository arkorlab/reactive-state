import {
  type BinaryExpression,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateSpan,
  isTypeAssertion,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { ownsThis } from './class-member-entries.ts';
import { definedExpressions } from './held-class-methods.ts';
import { isTypeOnly } from './scope.ts';

/**
 * Where a function an instance keeps — a closure a field holds, a method or a getter of its class,
 * or of an object a field holds — reads `this` or `super`, and whether each read stands where
 * `write-constructor-actuals.ts` follows what it reads. A read is followed where the function
 * answers it: through parentheses and casts, members, branches, `&&`, `||`, `??`, the right of a
 * comma, the members and elements of an object or an array written there, and what an arrow within
 * answers in turn. It stands where nothing keeps it: a condition, a comparison, an operator's
 * operand, a computed key, an untagged template, a statement of its own, a target written into, a
 * method called for its effect alone. Anywhere else — handed to a call, a construction or a tag,
 * given a name or a field, called upon for an answer the code reads, awaited, yielded, iterated, in
 * a closure handed on — the function may hand on any field, by a way the reader does not follow
 * (`looseThis`). Of a function within that has a `this` of its own, none of its reads are the
 * function's.
 */

/** Where a read stands, one step up: on through what holds it, settled, loose, or returned. */
type Step = 'up' | 'settled' | 'loose' | 'returned';

/** The operators whose value is either operand. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The assignments whose value may be their target's own. */
const LOGICAL: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** What reads a value without keeping it: a key, an operand, a test, a statement. */
const SETTLING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.CaseClause,
  SyntaxKind.ComputedPropertyName,
  SyntaxKind.DeleteExpression,
  SyntaxKind.DoStatement,
  SyntaxKind.ExpressionStatement,
  SyntaxKind.ForStatement,
  SyntaxKind.IfStatement,
  SyntaxKind.PostfixUnaryExpression,
  SyntaxKind.PrefixUnaryExpression,
  SyntaxKind.SwitchStatement,
  SyntaxKind.TypeOfExpression,
  SyntaxKind.VoidExpression,
  SyntaxKind.WhileStatement,
]);

/** Each function's answer of `looseThis`, read once. */
const LOOSE = new WeakMap<Node, boolean>();

/** Whether `parent` holds `child` as a part of what it is: a cast's, a member's, a literal's, an arrow's answer. */
function holdsAsPart(parent: Node, child: Node): boolean {
  if (isElementAccessExpression(parent)) return parent.expression === child;
  if (isConditionalExpression(parent)) return parent.condition !== child;
  if (isPropertyAssignment(parent)) return parent.initializer === child;
  if (isArrowFunction(parent)) return parent.body === child;
  return (
    isParenthesizedExpression(parent) ||
    isAsExpression(parent) ||
    isSatisfiesExpression(parent) ||
    isNonNullExpression(parent) ||
    isTypeAssertion(parent) ||
    isPropertyAccessExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isArrayLiteralExpression(parent) ||
    isSpreadAssignment(parent) ||
    isSpreadElement(parent)
  );
}

/** One step up through a binary expression from its operand `child`. */
function binaryStep(binary: BinaryExpression, child: Node): Step {
  const kind = binary.operatorToken.kind;
  if (EITHER.has(kind)) return 'up';
  if (kind === SyntaxKind.CommaToken) return binary.right === child ? 'up' : 'settled';
  // A target written into keeps nothing it reads; a logical assignment's value may be the target's.
  if (binary.left === child) return LOGICAL.has(kind) ? 'up' : 'settled';
  return kind === SyntaxKind.EqualsToken || LOGICAL.has(kind) ? 'loose' : 'settled';
}

/** One step up from `child` to `parent`. */
function stepOf(parent: Node, child: Node): Step {
  if (holdsAsPart(parent, child)) return 'up';
  if (isElementAccessExpression(parent) || isConditionalExpression(parent)) return 'settled';
  if (isBinaryExpression(parent)) return binaryStep(parent, child);
  // A method called for its effect alone hands on nothing the call answers.
  if (isCallExpression(parent))
    return parent.expression === child && isExpressionStatement(parent.parent)
      ? 'settled'
      : 'loose';
  if (isReturnStatement(parent)) return 'returned';
  // A tag is handed what its template reads.
  if (isTemplateSpan(parent))
    return isTaggedTemplateExpression(parent.parent.parent) ? 'loose' : 'settled';
  return SETTLING.has(parent.kind) ? 'settled' : 'loose';
}

/** The function a `return` answers for: the nearest arrow or function around it. */
function returningFrom(statement: Node): Node | undefined {
  for (let at = statement.parent; !isSourceFile(at); at = at.parent)
    if (isArrowFunction(at) || ownsThis(at)) return at;
  return undefined;
}

/** Whether the read `read`, of `fn`'s own code, stands where it may leave by a way not followed. */
function standsLoose(read: Node, fn: Node): boolean {
  let child: Node = read;
  let parent: Node = read.parent;
  while (parent !== fn && !isSourceFile(parent)) {
    const step = stepOf(parent, child);
    if (step === 'settled' || step === 'loose') return step === 'loose';
    let next: Node = parent;
    if (step === 'returned') {
      const owner = returningFrom(parent);
      if (owner === fn) return false;
      // What an arrow within answers, the arrow is: read on from it.
      if (owner === undefined || !isArrowFunction(owner)) return true;
      next = owner;
    }
    child = next;
    parent = next.parent;
  }
  return isSourceFile(parent);
}

/**
 * Whether `fn`, a function an instance keeps, reads `this` or `super` where what it reads may leave
 * its code by a way the reader of what it answers does not follow: then it may hand on any field.
 */
export function looseThis(fn: Node): boolean {
  const known = LOOSE.get(fn);
  if (known !== undefined) return known;
  let found = false;
  const pending: Node[] = [];
  fn.forEachChild((child) => {
    pending.push(child);
  });
  for (let node = pending.pop(); node !== undefined && !found; node = pending.pop()) {
    if (isClassDeclaration(node) || isClassExpression(node)) {
      for (const expression of definedExpressions(node)) pending.push(expression);
      continue;
    }
    if (ownsThis(node) || isTypeOnly(node)) continue;
    if (node.kind === SyntaxKind.ThisKeyword || node.kind === SyntaxKind.SuperKeyword)
      found = standsLoose(node, fn);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  LOOSE.set(fn, found);
  return found;
}
