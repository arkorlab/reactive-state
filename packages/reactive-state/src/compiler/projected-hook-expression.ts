/** Whether expressions in a hook and its imported helpers are total and free of observable effects. */

import {
  type Expression,
  type FunctionDeclaration,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isNumericLiteral,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isReturnStatement,
  isStringLiteral,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { typeOnlyDependency } from './module-dependencies.ts';

/** A retained import may not stand under a directive changing type checking or emitted code. */
export function plainHookSource(source: SourceFile): boolean {
  return !/@ts-(?:nocheck|ignore|expect-error)|@jsx(?:importsource|runtime|frag)?\b|\/\/\/\s*<reference\b/iu.test(
    source.text,
  );
}

/** The single ordinary function and argument used by a projected hook or its leaf helper. */
export function plainHookParameter(fn: FunctionDeclaration): string | undefined {
  const [parameter] = fn.parameters;
  if (
    parameter === undefined ||
    fn.modifiers?.length !== 1 ||
    fn.modifiers[0]?.kind !== SyntaxKind.ExportKeyword ||
    fn.asteriskToken !== undefined ||
    fn.typeParameters !== undefined ||
    fn.parameters.length !== 1 ||
    parameter.modifiers !== undefined ||
    parameter.initializer !== undefined ||
    parameter.questionToken !== undefined ||
    parameter.dotDotDotToken !== undefined ||
    !isIdentifier(parameter.name)
  )
    return undefined;
  return parameter.name.text;
}

const TOTAL_BINARY: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

function literalValue(value: Expression): boolean {
  return (
    isStringLiteral(value) ||
    isNumericLiteral(value) ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword ||
    value.kind === SyntaxKind.NullKeyword
  );
}

/** Each admitted operation is total for all inputs, even objects with observable coercion. */
export function totalHookExpression(
  value: Expression,
  bound: ReadonlySet<string>,
  helpers?: ReadonlySet<string>,
): boolean {
  const total = (child: Expression): boolean => totalHookExpression(child, bound, helpers);
  if (isParenthesizedExpression(value)) return total(value.expression);
  if (isIdentifier(value)) return bound.has(value.text);
  if (isBinaryExpression(value))
    return TOTAL_BINARY.has(value.operatorToken.kind) && total(value.left) && total(value.right);
  if (isConditionalExpression(value))
    return total(value.condition) && total(value.whenTrue) && total(value.whenFalse);
  if (isPrefixUnaryExpression(value))
    return value.operator === SyntaxKind.ExclamationToken && total(value.operand);
  if (!isCallExpression(value)) return literalValue(value);
  const [argument] = value.arguments;
  return (
    value.questionDotToken === undefined &&
    value.typeArguments === undefined &&
    value.arguments.length === 1 &&
    argument !== undefined &&
    isIdentifier(value.expression) &&
    helpers?.has(value.expression.text) === true &&
    !bound.has(value.expression.text) &&
    total(argument)
  );
}

/** Whether the browser implementation of the shared helper has a single, total return expression. */
export function totalHookHelper(source: SourceFile, exported: string): boolean {
  if (!plainHookSource(source)) return false;
  const runtime = source.statements.filter(
    (s) => !isImportDeclaration(s) || !typeOnlyDependency(s),
  );
  const [fn] = runtime;
  if (
    fn === undefined ||
    runtime.length !== 1 ||
    !isFunctionDeclaration(fn) ||
    fn.name?.text !== exported ||
    fn.body?.statements.length !== 1
  )
    return false;
  const parameter = plainHookParameter(fn);
  const [returned] = fn.body.statements;
  return (
    parameter !== undefined &&
    returned !== undefined &&
    isReturnStatement(returned) &&
    returned.expression !== undefined &&
    totalHookExpression(returned.expression, new Set([parameter]))
  );
}
