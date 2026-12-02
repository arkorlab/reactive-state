import {
  type Expression,
  isBinaryExpression,
  isConditionalExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedSourceValues } from './framed-sources.ts';

const LIMIT = 2048;

/** Original getter answers selected by source-known logical and conditional branches. */
export function getterReturnBranches(answer: Expression): readonly Expression[] | undefined {
  const pending = [answer];
  const seen = new Set<Expression>();
  const answers: Expression[] = [];
  while (pending.length > 0) {
    if (seen.size >= LIMIT || pending.length + answers.length > LIMIT) return undefined;
    const next = pending.pop();
    if (next === undefined) break;
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    const logical =
      isBinaryExpression(value) &&
      [
        SyntaxKind.AmpersandAmpersandToken,
        SyntaxKind.BarBarToken,
        SyntaxKind.QuestionQuestionToken,
      ].includes(value.operatorToken.kind);
    const branches =
      logical || isConditionalExpression(value) ? framedSourceValues(value) : undefined;
    if (branches === undefined) answers.push(next);
    else pending.push(...branches);
  }
  return answers;
}
