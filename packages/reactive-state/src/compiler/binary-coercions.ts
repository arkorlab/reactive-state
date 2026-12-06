import {
  type BinaryExpression,
  type Expression,
  type Node,
  isBinaryExpression,
  isArrowFunction,
  isAwaitExpression,
  isExpression,
  isReturnStatement,
  isGetAccessorDeclaration,
  isSpreadAssignment,
  isSetAccessorDeclaration,
  isPrefixUnaryExpression,
  isPostfixUnaryExpression,
  isComputedPropertyName,
  isTemplateExpression,
  isTaggedTemplateExpression,
  isForOfStatement,
  isFunctionLikeDeclaration,
  isSourceFile,
  isIdentifier,
  isBigIntLiteral,
  isTypeOfExpression,
  isVoidExpression,
  isDeleteExpression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  isOmittedExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { framedHeldValues } from './framed-held-members.ts';
import {
  framedQuietData,
  framedQuietGetter,
  framedQuietPrimitive,
  framedQuietSource,
} from './framed-native-evaluation.ts';
import { framedCondition } from './framed-sources.ts';
import { isNullishExpression } from './framed-template-argument-receivers.ts';
import { asyncNonGenerator } from './write-traced-native-calls.ts';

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
/** The operators whose result is one of their operands, unconverted. */
const SELECTING_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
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
  const adoption = adoptedValue(node);
  if (adoption !== undefined && adoptionReadsGetter(adoption)) return true;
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
    if (value !== undefined && isArrayLiteralExpression(value))
      return (
        node.awaitModifier !== undefined &&
        value.elements.some((item) => !isOmittedExpression(item) && adoptionReadsGetter(item))
      );
    return value === undefined || (!primitiveResult(value) && !framedQuietPrimitive(value));
  }
  return false;
}

/** An await or an async function return reads the supplied value’s then property immediately. */
function adoptedValue(node: Node): Expression | undefined {
  if (isAwaitExpression(node)) return node.expression;
  if (isReturnStatement(node))
    return asyncNonGenerator(returnOwner(node)) ? node.expression : undefined;
  return isExpression(node) &&
    isArrowFunction(node.parent) &&
    node.parent.body === node &&
    asyncNonGenerator(node.parent)
    ? node
    : undefined;
}

/** A return completes its nearest function, even a synchronous one invoked where it is written. */
function returnOwner(node: Node): Node {
  let at = node.parent;
  while (!isSourceFile(at) && !isFunctionLikeDeclaration(at)) at = at.parent;
  return at;
}

/** A logical or comma expression settles with one of its operands, which is adopted unconverted. */
function adoptionReadsGetter(value: Expression): boolean {
  const pending = [value];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const part = unwrapped(at);
    if (isBinaryExpression(part) && part.operatorToken.kind === SyntaxKind.CommaToken)
      pending.push(part.right);
    else if (isBinaryExpression(part) && SELECTING_OPERATORS.has(part.operatorToken.kind))
      pending.push(...settlingOperands(part));
    else if (settledReadsGetter(at)) return true;
  }
  return false;
}

/** A constant condition on the left of `&&` or `||` skips one operand, which is then never settled with. */
function settlingOperands(part: BinaryExpression): Expression[] {
  const condition = framedCondition(part.left);
  const operator = part.operatorToken.kind;
  if (condition === false && operator === SyntaxKind.AmpersandAmpersandToken) return [part.left];
  if (condition !== undefined && operator === SyntaxKind.BarBarToken)
    return [condition ? part.left : part.right];
  return [part.left, part.right];
}

/** Adopting a primitive result, such as `1 + 2`, fulfills the promise without reading any then property. */
function settledReadsGetter(value: Expression): boolean {
  if (framedQuietData(value)) return false;
  const source = framedQuietSource(value, true);
  if (source !== undefined && primitiveResult(source)) return false;
  if (source === undefined || !isObjectLiteralExpression(source)) return true;
  for (const property of source.properties.toReversed()) {
    if (isSpreadAssignment(property) || isSetAccessorDeclaration(property)) continue;
    const key = writtenArrayKey(property.name);
    if (isGetAccessorDeclaration(property) && (key === 'then' || key === undefined)) {
      const answer = framedQuietGetter(property);
      if (answer === undefined || !framedQuietData(answer)) return true;
    }
    if (key === 'then') return false;
  }
  return source.properties.some((property) => isPrototypeEntry(property));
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
