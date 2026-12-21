import {
  type ArrayLiteralExpression,
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isConstTypeReference,
  isElementAccessExpression,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isSatisfiesExpression,
  type Node,
  type ObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { globalOf } from './bounded.ts';
import { insideOf } from './uses.ts';

/**
 * What an expression alone shows of its value, as the closed rules of what a module keeps between
 * calls read a constant's (`closed-kept-names.ts`, `closed-whole.ts`, `closed-parts.ts`): that it is
 * a primitive, whatever its operands are; a function written in place that writes no object it is
 * called of; either of two values; or a literal declared immutable (`immutableLiteral`) — an object
 * or a list written `as const`, which TypeScript reads each literal written in it by too, or handed
 * to `Object.freeze`, which freezes that one alone — `satisfies` written after it or not. Of
 * anything else written `as const`, what a call answers, a `Map`, the assertion shows nothing:
 * TypeScript reads it no otherwise, and any code may change it.
 */

/** An object or a list the code writes. */
export type Literal = ArrayLiteralExpression | ObjectLiteralExpression;

/** The literal a value is declared immutable of. */
interface Declared {
  readonly literal: Literal;
  /** Whether a literal written in it is declared so with it: of `as const`, none of a freeze. */
  readonly deep: boolean;
}

/**
 * The operators whose answer is either operand: `&&`, `||`, `??`, and the assignments of each,
 * `shared ??= { n: 0 }`, which answer the place's value or what they give it.
 */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The kinds of expression that answer a primitive, whatever they are of. */
const PRIMITIVE_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BigIntLiteral,
  SyntaxKind.DeleteExpression,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.PostfixUnaryExpression,
  SyntaxKind.PrefixUnaryExpression,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
  SyntaxKind.TrueKeyword,
  SyntaxKind.TypeOfExpression,
  SyntaxKind.VoidExpression,
]);

/** The globals of a primitive. */
export const PRIMITIVE_GLOBALS: ReadonlySet<string> = new Set(['Infinity', 'NaN', 'undefined']);

/** Whether `node` is the environment, `process.env`, whose every member is text, or none. */
export function isEnvironment(node: Expression): boolean {
  const value = insideOf(node);
  return (
    isPropertyAccessExpression(value) &&
    value.name.text === 'env' &&
    globalOf(insideOf(value.expression)) === 'process'
  );
}

/** Whether `value` is a variable of the environment, `process.env.SITE_URL`: text, or none. */
function isVariable(value: Expression): boolean {
  return (
    (isPropertyAccessExpression(value) || isElementAccessExpression(value)) &&
    isEnvironment(value.expression)
  );
}

/** The two values `node` answers one of, where it does: of a condition, of `??`, `||` and `&&`. */
export function eitherOf(node: Expression): readonly [Expression, Expression] | undefined {
  if (isConditionalExpression(node)) {
    return [node.whenTrue, node.whenFalse];
  }
  return isBinaryExpression(node) && EITHER.has(node.operatorToken.kind)
    ? [node.left, node.right]
    : undefined;
}

/** Whether what `node` answers is a primitive, whatever its operands are. */
export function isPrimitive(node: Expression): boolean {
  const value = insideOf(node);
  if (PRIMITIVE_KINDS.has(value.kind)) {
    return true;
  }
  if (isIdentifier(value)) {
    return PRIMITIVE_GLOBALS.has(globalOf(value) ?? '');
  }
  const either = eitherOf(value);
  if (either !== undefined) {
    return either.every((each) => isPrimitive(each));
  }
  if (!isBinaryExpression(value)) {
    return isVariable(value);
  }
  const operator = value.operatorToken.kind;
  // Any other operator answers text, a number, a `bigint` or a boolean, but `=` and `,`: of a
  // compound assignment, `count += 1`, the operator's answer.
  return (
    (operator !== SyntaxKind.EqualsToken && operator !== SyntaxKind.CommaToken) ||
    isPrimitive(value.right)
  );
}

/** `node` within the parentheses around it alone: an assertion is kept, as it may say otherwise. */
function bare(node: Expression): Expression {
  let each = node;
  while (isParenthesizedExpression(each)) {
    each = each.expression;
  }
  return each;
}

/** Whether `node` is an object or a list the code writes. */
export function isLiteral(node: Expression): node is Literal {
  return isObjectLiteralExpression(node) || isArrayLiteralExpression(node);
}

/** Whether `node` says `this`, or `super`, whose members are written into it: its own, or one within it. */
export function saysThis(node: Node): boolean {
  let says = node.kind === SyntaxKind.ThisKeyword || node.kind === SyntaxKind.SuperKeyword;
  node.forEachChild((child) => {
    says ||= saysThis(child);
  });
  return says;
}

/** Whether `node` is a function written in place that writes no object it is called of. */
export function isPlainFunction(node: Node): boolean {
  return (
    isArrowFunction(node) ||
    ((isFunctionExpression(node) || isMethodDeclaration(node)) && !saysThis(node))
  );
}

/** Whether `node` is a call of the language's `Object.freeze`, of one value. */
export function isFreezing(node: Expression): node is CallExpression {
  if (!isCallExpression(node) || node.arguments.length !== 1) {
    return false;
  }
  const callee = insideOf(node.expression);
  return (
    isPropertyAccessExpression(callee) &&
    callee.name.text === 'freeze' &&
    globalOf(insideOf(callee.expression)) === 'Object'
  );
}

/**
 * The literal `value` is declared immutable of (see above), by the outermost thing the code says of
 * it but `satisfies`: none where an assertion of another type, `{ … } as const as Config`, is.
 */
function declaredBy(value: Expression): Declared | undefined {
  let at = bare(value);
  while (isSatisfiesExpression(at)) {
    at = bare(at.expression);
  }
  if (isAsExpression(at) && isConstTypeReference(at.type)) {
    const literal = bare(at.expression);
    return isLiteral(literal) ? { deep: true, literal } : undefined;
  }
  const [given] = isFreezing(at) ? at.arguments : [];
  if (given === undefined) {
    return undefined;
  }
  const literal = bare(given);
  return isLiteral(literal) ? { deep: false, literal } : declaredBy(literal);
}

/**
 * The literal `value` is declared immutable of, itself (`declaredBy`) or, with `deep`, by the one it
 * stands in, written `as const`.
 */
export function immutableLiteral(value: Expression, deep: boolean): Declared | undefined {
  const literal = bare(value);
  return deep && isLiteral(literal) ? { deep, literal } : declaredBy(value);
}
