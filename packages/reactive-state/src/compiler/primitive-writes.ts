import {
  type BinaryExpression,
  isArrayLiteralExpression,
  isAsExpression,
  isAssignmentOperator,
  isBinaryExpression,
  isDeleteExpression,
  isForInStatement,
  isForOfStatement,
  isNonNullExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';

/**
 * Where the code writes into what it reads (`writesInto`), and whether a write puts no object where
 * it writes (`primitiveWrite`, `kept-members.ts`): a count, `+=` and its kin, a delete, a primitive
 * written there or what an operator of primitives answers — `this.count += 1`, `this.count =
 * this.count + 1`, not `this.box = viewer`, which a read of the member answers in place of what a
 * literal shows.
 */

/** The assignments that count, which put a number or text where they write: `+=` and its kin. */
const COUNTING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.SlashEqualsToken,
]);

/** What the code writes of a primitive as it is: a literal, a template, `void`, `typeof`, `-x`. */
const PRIMITIVES: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.BigIntLiteral,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.PrefixUnaryExpression,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
  SyntaxKind.TrueKeyword,
  SyntaxKind.TypeOfExpression,
  SyntaxKind.VoidExpression,
]);

/**
 * The binary operators that answer a primitive whatever they are handed: arithmetic, of bits, a
 * comparison, `in`, `instanceof` — none of `&&`, `||` and `??`, which answer what they are handed.
 */
const PRIMITIVE_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandToken,
  SyntaxKind.AsteriskAsteriskToken,
  SyntaxKind.AsteriskToken,
  SyntaxKind.BarToken,
  SyntaxKind.CaretToken,
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.InKeyword,
  SyntaxKind.InstanceOfKeyword,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.LessThanLessThanToken,
  SyntaxKind.LessThanToken,
  SyntaxKind.MinusToken,
  SyntaxKind.PercentToken,
  SyntaxKind.PlusToken,
  SyntaxKind.SlashToken,
]);

/** `node` with the parentheses and assertions around it — `<T>value` too — what it stands as. */
export function standing(node: Node): Node {
  let at = node;
  while (
    isParenthesizedExpression(at.parent) ||
    isAsExpression(at.parent) ||
    isSatisfiesExpression(at.parent) ||
    isNonNullExpression(at.parent) ||
    isTypeAssertion(at.parent)
  ) {
    at = at.parent;
  }
  return at;
}

/** Whether `node` is the element or a member's value of a literal, written in turn where it is. */
function patternOf(node: Node): Node | undefined {
  const { parent } = node;
  if (isArrayLiteralExpression(parent)) {
    return parent;
  }
  if (isSpreadElement(parent) || isSpreadAssignment(parent)) {
    return parent.parent;
  }
  return isPropertyAssignment(parent) && parent.initializer === node ? parent.parent : undefined;
}

/**
 * Whether the code writes into `node` where it stands: assigns it, counts it up or down, deletes it,
 * a loop writes it, or a pattern an assignment takes apart holds it.
 */
export function writesInto(node: Node): boolean {
  for (let at: Node | undefined = node; at !== undefined;) {
    const { parent } = at;
    if (isBinaryExpression(parent)) {
      return parent.left === at && isAssignmentOperator(parent.operatorToken.kind);
    }
    if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) {
      return (
        parent.operator === SyntaxKind.PlusPlusToken ||
        parent.operator === SyntaxKind.MinusMinusToken
      );
    }
    if (isForInStatement(parent) || isForOfStatement(parent)) {
      return parent.initializer === at;
    }
    if (isDeleteExpression(parent)) {
      return true;
    }
    const pattern = patternOf(at);
    at = pattern === undefined ? undefined : standing(pattern);
  }
  return false;
}

/**
 * Whether `binary` reads `operand`, what it is handed, into a primitive alone: of an operator of
 * primitives, and what a count adds of its right.
 */
export function primitiveOperand(binary: BinaryExpression, operand: Node): boolean {
  const kind = binary.operatorToken.kind;
  return PRIMITIVE_OPERATORS.has(kind) || (binary.right === operand && COUNTING.has(kind));
}

/** Whether the write `used` — what the code writes into, as it stands — stands in puts no object (above). */
export function primitiveWrite(used: Node): boolean {
  const { parent } = used;
  if (
    isPrefixUnaryExpression(parent) ||
    isPostfixUnaryExpression(parent) ||
    isDeleteExpression(parent)
  ) {
    return true;
  }
  if (!isBinaryExpression(parent) || parent.left !== used) {
    return false;
  }
  const written = unwrapped(parent.right);
  return (
    COUNTING.has(parent.operatorToken.kind) ||
    PRIMITIVES.has(written.kind) ||
    (isBinaryExpression(written) && PRIMITIVE_OPERATORS.has(written.operatorToken.kind))
  );
}
