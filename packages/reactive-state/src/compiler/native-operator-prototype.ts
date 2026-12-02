import {
  type BinaryExpression,
  type Expression,
  isBinaryExpression,
  isDeleteExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isTypeOfExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';

/** Written operator results retain their possible boxed primitive kinds without evaluating values. */
const OPERATOR_LIMIT = 2048;
const FALLBACK_HOLDERS = ['Array', 'BigInt', 'Boolean', 'Function', 'Number', 'RegExp', 'String'];
const NULL = 'null';
const COMPOUND = new Map<SyntaxKind, SyntaxKind>([
  [SyntaxKind.AmpersandEqualsToken, SyntaxKind.AmpersandToken],
  [SyntaxKind.AsteriskAsteriskEqualsToken, SyntaxKind.AsteriskAsteriskToken],
  [SyntaxKind.AsteriskEqualsToken, SyntaxKind.AsteriskToken],
  [SyntaxKind.BarEqualsToken, SyntaxKind.BarToken],
  [SyntaxKind.CaretEqualsToken, SyntaxKind.CaretToken],
  [SyntaxKind.GreaterThanGreaterThanEqualsToken, SyntaxKind.GreaterThanGreaterThanToken],
  [
    SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
    SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  ],
  [SyntaxKind.LessThanLessThanEqualsToken, SyntaxKind.LessThanLessThanToken],
  [SyntaxKind.MinusEqualsToken, SyntaxKind.MinusToken],
  [SyntaxKind.PercentEqualsToken, SyntaxKind.PercentToken],
  [SyntaxKind.PlusEqualsToken, SyntaxKind.PlusToken],
  [SyntaxKind.SlashEqualsToken, SyntaxKind.SlashToken],
]);
const NUMERIC = new Set<SyntaxKind>([
  SyntaxKind.AmpersandToken,
  SyntaxKind.AsteriskAsteriskToken,
  SyntaxKind.AsteriskToken,
  SyntaxKind.BarToken,
  SyntaxKind.CaretToken,
  SyntaxKind.GreaterThanGreaterThanToken,
  SyntaxKind.LessThanLessThanToken,
  SyntaxKind.MinusToken,
  SyntaxKind.PercentToken,
  SyntaxKind.SlashToken,
]);
const BOOLEAN = new Set<SyntaxKind>([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.InKeyword,
  SyntaxKind.InstanceOfKeyword,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.LessThanToken,
]);

interface Work {
  readonly value: Expression;
  readonly after: boolean;
}

/** Each original operand is classified once; exhausted traversal retains every literal holder. */
export function operatorNativeHolders(
  expression: Expression,
  literal: (value: Expression) => readonly string[] | undefined,
): readonly string[] {
  const target = unwrapped(expression);
  const pending: Work[] = [{ value: target, after: false }];
  const results = new Map<Expression, readonly string[]>();
  let visits = 0;
  for (let work = pending.pop(); work !== undefined; work = pending.pop()) {
    const value = unwrapped(work.value);
    if (results.has(value)) continue;
    if (work.after) {
      results.set(value, computedHolders(value, results));
      continue;
    }
    if (visits >= OPERATOR_LIMIT) return FALLBACK_HOLDERS;
    visits += 1;
    const direct = fixedHolders(value) ?? literal(value);
    if (direct !== undefined) {
      results.set(value, direct);
      continue;
    }
    const inputs = operatorInputs(value);
    if (inputs.length === 0) {
      results.set(value, []);
      continue;
    }
    pending.push({ value, after: true });
    for (const input of inputs) pending.push({ value: unwrapped(input), after: false });
  }
  return (results.get(target) ?? []).filter((holder) => holder !== NULL);
}

/** These operators have a fixed primitive result whenever evaluation completes. */
function fixedHolders(value: Expression): readonly string[] | undefined {
  if (value.kind === SyntaxKind.NullKeyword) return [NULL];
  if (isTypeOfExpression(value)) return ['String'];
  if (isDeleteExpression(value)) return ['Boolean'];
  if (isPrefixUnaryExpression(value) && value.operator === SyntaxKind.ExclamationToken)
    return ['Boolean'];
  if (!isBinaryExpression(value)) return undefined;
  if (BOOLEAN.has(binaryOperator(value))) return ['Boolean'];
  if (binaryOperator(value) === SyntaxKind.GreaterThanGreaterThanGreaterThanToken)
    return ['Number'];
  return undefined;
}

/** Only original written operator operands extend this walk. */
function operatorInputs(value: Expression): readonly Expression[] {
  if (isPrefixUnaryExpression(value) || isPostfixUnaryExpression(value)) return [value.operand];
  if (!isBinaryExpression(value)) return [];
  const operator = binaryOperator(value);
  if (operator === SyntaxKind.PlusToken || NUMERIC.has(operator)) return [value.left, value.right];
  if (operator === SyntaxKind.CommaToken || operator === SyntaxKind.EqualsToken)
    return [value.right];
  return [];
}

/** Numeric operators require matching numeric kinds; addition also permits text concatenation. */
function computedHolders(
  value: Expression,
  results: ReadonlyMap<Expression, readonly string[]>,
): readonly string[] {
  if (isPrefixUnaryExpression(value) || isPostfixUnaryExpression(value)) {
    const operand = results.get(unwrapped(value.operand)) ?? [];
    if (isPrefixUnaryExpression(value) && value.operator === SyntaxKind.PlusToken)
      return operand.length === 0 || operand.some((holder) => holder !== 'BigInt')
        ? ['Number']
        : [];
    return coercionHolders(operand, false);
  }
  if (!isBinaryExpression(value)) return [];
  const right = results.get(unwrapped(value.right)) ?? [];
  const operator = binaryOperator(value);
  if (operator === SyntaxKind.CommaToken || operator === SyntaxKind.EqualsToken) return right;
  const additive = operator === SyntaxKind.PlusToken;
  const left = coercionHolders(results.get(unwrapped(value.left)) ?? [], additive);
  const other = coercionHolders(right, additive);
  if (!additive) return other.filter((holder) => left.includes(holder));
  return addedHolders(left, other);
}

/** Compound assignment returns the same primitive result as its corresponding binary operation. */
function binaryOperator(value: BinaryExpression): SyntaxKind {
  return COMPOUND.get(value.operatorToken.kind) ?? value.operatorToken.kind;
}

/** Addition preserves text concatenation and only matching successful numeric alternatives. */
function addedHolders(left: readonly string[], other: readonly string[]): readonly string[] {
  const found = new Set<string>();
  for (const first of left) {
    for (const second of other) {
      if (first === 'String' || second === 'String') found.add('String');
      else if (first === second) found.add(first);
    }
  }
  return [...found];
}

/** Opaque operands may convert to either numeric kind or, for addition, text. */
function coercionHolders(holders: readonly string[], additive: boolean): readonly string[] {
  const unknown = additive ? ['Number', 'BigInt', 'String'] : ['Number', 'BigInt'];
  if (holders.length === 0) return unknown;
  const found = new Set<string>();
  for (const holder of holders) {
    switch (holder) {
      case 'BigInt': {
        found.add('BigInt');
        break;
      }
      case 'String': {
        found.add(additive ? 'String' : 'Number');
        break;
      }
      case 'Number':
      case 'Boolean':
      case NULL: {
        found.add('Number');
        break;
      }
      default: {
        for (const candidate of unknown) found.add(candidate);
      }
    }
  }
  return [...found];
}
