import {
  type Expression,
  type Node,
  SyntaxKind,
  isArrowFunction,
  isBinaryExpression,
  isBlock,
  isConditionalExpression,
  isExpressionStatement,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isReturnStatement,
  isStringLiteral,
  isTypeNode,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { readsBinding } from './scope.ts';
import { callableAnswers } from './write-call-returns.ts';

/** Whether original lexical reads refer to any of the written callback parameters. */
export function readsReviverParameters(node: Node | undefined, fn: Answering): boolean {
  if (node === undefined) return false;
  const parameters = new Set<Node>(fn.parameters);
  const pending: Node[] = [node];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    if (isTypeNode(current)) continue;
    if (isIdentifier(current) && readsBinding(current)) {
      const declared = frameDeclarationOf(current);
      if (declared !== undefined && parameters.has(declared)) return true;
    }
    current.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** A single unconditional return keeps its own independent source, not parameter defaults. */
export function independentReviverAnswers(fn: Answering, input: Expression): readonly Expression[] {
  if (fn.body === undefined || !straightBody(fn.body)) return [];
  const answers = callableAnswers(fn);
  if (answers.length !== 1 || answers[0] === undefined) return [];
  const answer = unwrapped(answers[0]);
  if (!readsReviverParameters(answer, fn)) return [answer];
  if (!isArrowFunction(fn) || isBlock(fn.body) || fn.parameters.length > 2 || !scalarInput(input))
    return [];
  if (!isConditionalExpression(answer)) return [];
  const selected = rootKeyCondition(answer.condition, fn);
  if (selected === undefined) return [];
  const branch = selected ? answer.whenTrue : answer.whenFalse;
  return readsReviverParameters(branch, fn) ? [] : [branch];
}

/** Straight-line statements cannot condition whether the final return runs. */
function straightBody(body: Node): boolean {
  return (
    !isBlock(body) ||
    body.statements.every(
      (statement) => isExpressionStatement(statement) || isReturnStatement(statement),
    )
  );
}

/** Scalar JSON invokes the callback once, with an empty root key and a supplied value. */
function scalarInput(input: Expression): boolean {
  const value = framedQuietSource(input);
  if (value === undefined || (!isStringLiteral(value) && !isNoSubstitutionTemplateLiteral(value)))
    return false;
  try {
    const parsed: unknown = JSON.parse(value.text);
    return parsed === null || typeof parsed !== 'object';
  } catch {
    return false;
  }
}

/** A strict comparison of the original first formal uses the native root key, not its default. */
function rootKeyCondition(condition: Expression, fn: Answering): boolean | undefined {
  const value = unwrapped(condition);
  if (!isBinaryExpression(value)) return undefined;
  const kind = value.operatorToken.kind;
  if (
    kind !== SyntaxKind.EqualsEqualsEqualsToken &&
    kind !== SyntaxKind.ExclamationEqualsEqualsToken
  )
    return undefined;
  const left = unwrapped(value.left);
  const right = unwrapped(value.right);
  const parameter = fn.parameters[0];
  let key: Expression | undefined;
  if (isIdentifier(left) && frameDeclarationOf(left) === parameter) key = right;
  else if (isIdentifier(right) && frameDeclarationOf(right) === parameter) key = left;
  if (key === undefined || (!isStringLiteral(key) && !isNoSubstitutionTemplateLiteral(key)))
    return undefined;
  const equal = key.text === '';
  return kind === SyntaxKind.EqualsEqualsEqualsToken ? equal : !equal;
}
