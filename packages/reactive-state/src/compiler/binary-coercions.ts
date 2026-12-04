import {
  type BinaryExpression,
  type Expression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedQuietData, framedQuietSource } from './framed-native-evaluation.ts';
import { isNullishExpression } from './framed-template-argument-receivers.ts';

/** The operators that make a number of each value beside them, or text where one is text: `+`, `<`. */
export const COERCING_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.AmpersandToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.AsteriskAsteriskToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.AsteriskToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.BarToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.CaretToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.LessThanLessThanToken,
  SyntaxKind.LessThanToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.MinusToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.PercentToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.PlusToken,
  SyntaxKind.SlashEqualsToken,
  SyntaxKind.SlashToken,
]);

/** Numeric or text conversion can execute an operand's own primitive conversion method. */
export function binaryMayInvokeConversion(node: BinaryExpression): boolean {
  const operator = node.operatorToken.kind;
  if (operator === SyntaxKind.EqualsEqualsToken || operator === SyntaxKind.ExclamationEqualsToken) {
    const left = framedQuietSource(node.left) ?? unwrapped(node.left);
    const right = framedQuietSource(node.right) ?? unwrapped(node.right);
    if (
      isNullishExpression(left) ||
      isNullishExpression(right) ||
      (literalObject(left) && literalObject(right))
    )
      return false;
  } else if (!COERCING_OPERATORS.has(operator)) return false;
  return !framedQuietData(node.left) || !framedQuietData(node.right);
}

function literalObject(node: Expression): boolean {
  return isArrayLiteralExpression(node) || isObjectLiteralExpression(node);
}
