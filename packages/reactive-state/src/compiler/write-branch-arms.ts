import {
  type Expression,
  isBinaryExpression,
  isConditionalExpression,
  SyntaxKind,
} from 'typescript/ast';

/**
 * The arms of a branching expression, which a proof may split but the origin readers — that follow
 * a value by its syntax — cannot descend into: a condition's either answer, either operand of `&&`,
 * `||`, `??`, the right of `,` and `=`.
 */

/** The operators whose value is either operand: `&&`, `||`, `??`, and their assignments. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The operators whose value is their right operand: `,` and `=`. */
const RIGHT: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.CommaToken, SyntaxKind.EqualsToken]);

/** The arms `at` evaluates to one of: none of an expression that does not branch. */
export function branchArms(at: Expression): readonly Expression[] | undefined {
  if (isConditionalExpression(at)) return [at.whenTrue, at.whenFalse];
  if (!isBinaryExpression(at)) return undefined;
  const { kind } = at.operatorToken;
  if (EITHER.has(kind)) return [at.left, at.right];
  return RIGHT.has(kind) ? [at.right] : undefined;
}
