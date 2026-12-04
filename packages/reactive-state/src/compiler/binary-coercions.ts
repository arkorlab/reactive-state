import {
  type BinaryExpression,
  type Expression,
  type Node,
  isBinaryExpression,
  isPrefixUnaryExpression,
  isPostfixUnaryExpression,
  isComputedPropertyName,
  isTemplateExpression,
  isTaggedTemplateExpression,
  isForOfStatement,
  isIdentifier,
  isBigIntLiteral,
  isTypeOfExpression,
  isVoidExpression,
  isDeleteExpression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { framedHeldValues } from './framed-held-members.ts';
import {
  framedQuietData,
  framedQuietPrimitive,
  framedQuietSource,
} from './framed-native-evaluation.ts';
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

const COMPARISON_RESULTS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.InKeyword,
  SyntaxKind.InstanceOfKeyword,
]);
const NATIVE_INSTANCE_TARGETS = new Set([
  'Array',
  'Date',
  'Error',
  'Map',
  'Object',
  'RegExp',
  'Set',
]);
const SYMBOL_KEYS = new Set([
  'Symbol.asyncIterator',
  'Symbol.hasInstance',
  'Symbol.iterator',
  'Symbol.toPrimitive',
]);

/** Both statement evaluation and argument expansion check these implicit calls at their execution site. */
export function implicitOperandMayInvoke(node: Node): boolean {
  if (isBinaryExpression(node)) return binaryMayInvokeConversion(node);
  if (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node))
    return node.operator !== SyntaxKind.ExclamationToken && !quietConversion(node.operand);
  if (isTemplateExpression(node))
    return (
      !isTaggedTemplateExpression(node.parent) &&
      node.templateSpans.some((span) => !quietConversion(span.expression))
    );
  if (isComputedPropertyName(node)) return !quietConversion(node.expression);
  if (isForOfStatement(node)) {
    const value = framedQuietSource(node.expression, true);
    return (
      value === undefined ||
      (!isArrayLiteralExpression(value) && !primitiveResult(value) && !framedQuietPrimitive(value))
    );
  }
  return false;
}

/** Child evaluations are walked separately even when their completed results are always primitive. */
function primitiveResult(value: Expression): boolean {
  if (isBinaryExpression(value))
    return (
      COERCING_OPERATORS.has(value.operatorToken.kind) ||
      COMPARISON_RESULTS.has(value.operatorToken.kind)
    );
  return (
    isPrefixUnaryExpression(value) ||
    isPostfixUnaryExpression(value) ||
    isBigIntLiteral(value) ||
    isTemplateExpression(value) ||
    isTypeOfExpression(value) ||
    isVoidExpression(value) ||
    isDeleteExpression(value)
  );
}

/** Reading a well-known symbol from the native Symbol constructor returns a primitive. */
export function wellKnownCoercionKey(value: Expression): boolean {
  return SYMBOL_KEYS.has(globalPathOf(value)?.join('.') ?? '');
}

function quietConversion(value: Expression): boolean {
  const at = framedQuietSource(value) ?? unwrapped(value);
  if (primitiveResult(at) || framedQuietData(at)) return true;
  if (wellKnownCoercionKey(at)) return true;
  if (!isIdentifier(at)) return false;
  const held = framedHeldValues(at, [], at);
  if (held === undefined) return false;
  const choices = held.initial === undefined ? held.held : [held.initial, ...held.held];
  return (
    choices.length > 0 &&
    choices.every(
      ({ value: part, keys }) =>
        keys.length === 0 && (primitiveResult(part) || framedQuietPrimitive(part)),
    )
  );
}

/** Numeric or text conversion can execute an operand's own primitive conversion method. */
function binaryMayInvokeConversion(node: BinaryExpression): boolean {
  const operator = node.operatorToken.kind;
  if (operator === SyntaxKind.InstanceOfKeyword) return instanceMayInvoke(node);
  if (operator === SyntaxKind.InKeyword) {
    const holder = framedQuietSource(node.right, true);
    return !quietConversion(node.left) || holder === undefined || !literalObject(holder);
  }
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
  return !quietConversion(node.left) || !quietConversion(node.right);
}

function instanceMayInvoke(node: BinaryExpression): boolean {
  const left = framedQuietSource(node.left, true);
  const right = framedQuietSource(node.right, true);
  return (
    left === undefined ||
    !literalObject(left) ||
    !framedQuietData(left) ||
    right === undefined ||
    !NATIVE_INSTANCE_TARGETS.has(globalPathOf(right)?.join('.') ?? '')
  );
}

function literalObject(node: Expression): boolean {
  return isArrayLiteralExpression(node) || isObjectLiteralExpression(node);
}
