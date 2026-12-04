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
export function getterReturnBranches(
  answer: Expression,
  onGuard?: (guard: Expression) => void,
): readonly Expression[] | undefined {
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
    const guard = branchGuard(value);
    if (guard !== undefined) onGuard?.(guard);
    const branches = guard === undefined ? undefined : framedSourceValues(value);
    if (branches === undefined) answers.push(next);
    else pending.push(...branches);
  }
  return answers;
}

/** The expression evaluated before selecting a ternary or short-circuit result. */
function branchGuard(value: Expression): Expression | undefined {
  if (isConditionalExpression(value)) return value.condition;
  if (!isBinaryExpression(value)) return undefined;
  return [
    SyntaxKind.AmpersandAmpersandToken,
    SyntaxKind.BarBarToken,
    SyntaxKind.QuestionQuestionToken,
  ].includes(value.operatorToken.kind)
    ? value.left
    : undefined;
}
