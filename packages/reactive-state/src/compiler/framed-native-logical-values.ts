import {
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isClassExpression,
  isRegularExpressionLiteral,
  isFunctionExpression,
  isNewExpression,
  isObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedSourceValues } from './framed-sources.ts';

/** Comma, assignment and logical results retain original operands under source-known choices. */
export function framedLogicalValues(value: Expression): readonly Expression[] | undefined {
  if (
    !isBinaryExpression(value) ||
    ![
      SyntaxKind.AmpersandAmpersandEqualsToken,
      SyntaxKind.AmpersandAmpersandToken,
      SyntaxKind.BarBarEqualsToken,
      SyntaxKind.BarBarToken,
      SyntaxKind.CommaToken,
      SyntaxKind.EqualsToken,
      SyntaxKind.QuestionQuestionEqualsToken,
      SyntaxKind.QuestionQuestionToken,
    ].includes(value.operatorToken.kind)
  )
    return undefined;
  if (
    value.operatorToken.kind === SyntaxKind.CommaToken ||
    value.operatorToken.kind === SyntaxKind.EqualsToken
  )
    return [value.right];
  if (
    [
      SyntaxKind.AmpersandAmpersandEqualsToken,
      SyntaxKind.BarBarEqualsToken,
      SyntaxKind.QuestionQuestionEqualsToken,
    ].includes(value.operatorToken.kind)
  )
    return framedSourceValues(value);
  const left = unwrapped(value.left);
  if (
    isClassExpression(left) ||
    isRegularExpressionLiteral(left) ||
    isObjectLiteralExpression(left) ||
    isArrayLiteralExpression(left) ||
    isArrowFunction(left) ||
    isFunctionExpression(left) ||
    isNewExpression(left)
  )
    return [
      value.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken ? value.right : value.left,
    ];
  return framedSourceValues(value);
}
