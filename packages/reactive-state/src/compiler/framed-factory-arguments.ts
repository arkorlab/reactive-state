import {
  type CallExpression,
  type ConstructorDeclaration,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isSpreadElement,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  type NewExpression,
  type Node,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { constantValue } from './numbers.ts';

/** Source-known call arguments retained by directly returned factory parameters. */

type Resolve = (name: Identifier) => Node | undefined;

interface WrittenArguments {
  readonly given: readonly Expression[] | null;
  /** An environment write reads actual values at later spread positions. */
  readonly laterSpreadPositions?: true;
}

interface FactoryArguments extends WrittenArguments {
  readonly resolve: Resolve;
}

/** A returned bare parameter or immutable alias keeps its call-site value and selected default. */
export function framedFactoryArguments(
  returned: Expression,
  call: CallExpression | NewExpression,
  fn: Answering | ConstructorDeclaration,
  context: Resolve | FactoryArguments,
): readonly Expression[] {
  const args = argumentContext(call, context);
  const parameter = returnedParameter(returned, fn, args.resolve);
  if (parameter === undefined) return [returned];
  return parameterInputs(call, fn, parameter, args) ?? [returned];
}

/** Possible actual values of one formal, including its default when the argument can be undefined. */
export function framedParameterInputs(
  call: CallExpression,
  fn: Answering,
  parameter: ParameterDeclaration,
  given: readonly Expression[] | null,
): readonly Expression[] | undefined {
  return parameterInputs(call, fn, parameter, { given, laterSpreadPositions: true });
}

/** Existing return readers keep the formal's type past the first two spread positions. */
function parameterInputs(
  call: CallExpression | NewExpression,
  fn: Answering | ConstructorDeclaration,
  parameter: ParameterDeclaration,
  { given, laterSpreadPositions }: WrittenArguments,
): readonly Expression[] | undefined {
  if (given === null) return undefined;
  const parameters = fn.parameters.filter(
    (each) => !isIdentifier(each.name) || each.name.text !== 'this',
  );
  const index = parameters.indexOf(parameter);
  if (index === -1 || parameter.dotDotDotToken !== undefined) return undefined;
  const widened = laterSpreadPositions === true;
  const direct = !widened && given.every((argument) => !isSpreadElement(argument));
  if (!widened && !direct && index >= 2) return undefined;
  const prefix = framedArgumentPrefix(call, given, widened ? index + 1 : undefined);
  if (prefix.alternatives !== undefined) return undefined;
  const argument = direct ? given[index] : prefix.values[index];
  if (argument === undefined && prefix.unknown) return undefined;
  return valuesWithDefault(argument, parameter.initializer);
}

/** A missing or possibly undefined actual retains the formal's written default. */
function valuesWithDefault(
  argument: Expression | undefined,
  fallback: Expression | undefined,
): readonly Expression[] {
  if (argument === undefined) {
    return fallback === undefined ? [] : [fallback];
  }
  const values = undefinedValue(argument) ? [] : [argument];
  if (fallback !== undefined && !presentValue(argument)) values.push(fallback);
  return values;
}

/** Immutable aliases retain the original read position; visible writes leave the prior proof opaque. */
function returnedParameter(
  returned: Expression,
  fn: Answering | ConstructorDeclaration,
  resolve: Resolve,
): ParameterDeclaration | undefined {
  let value = unwrapped(returned);
  const seen = new Set<Node>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    if (framedAssignedValues(value).length > 0) return undefined;
    const declared = resolve(value);
    if (declared === undefined) return undefined;
    if (isParameterDeclaration(declared)) {
      return isIdentifier(declared.name) && fn.parameters.includes(declared) ? declared : undefined;
    }
    const initializer = constantAlias(declared);
    if (initializer === undefined) return undefined;
    value = unwrapped(initializer);
  }
  return undefined;
}

/** A whole immutable alias retains its initializer's original lexical read. */
function constantAlias(declared: Node): Expression | undefined {
  if (
    !isVariableDeclaration(declared) ||
    !isIdentifier(declared.name) ||
    declared.initializer === undefined
  )
    return undefined;
  const statement = declared.parent.parent;
  return isVariableStatement(statement) &&
    /^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
    ? declared.initializer
    : undefined;
}

/** Native undefined and void arguments select a written parameter default. */
function undefinedValue(value: Expression): boolean {
  const actual = unwrapped(value);
  return isVoidExpression(actual) || globalPathOf(actual)?.join('.') === 'undefined';
}

/** Source-proven present values skip the default; unknown arguments retain both possibilities. */
function presentValue(value: Expression): boolean {
  const actual = unwrapped(value);
  return (
    isObjectLiteralExpression(actual) ||
    isArrayLiteralExpression(actual) ||
    isNewExpression(actual) ||
    actual.kind === SyntaxKind.NullKeyword ||
    actual.kind === SyntaxKind.TrueKeyword ||
    actual.kind === SyntaxKind.FalseKeyword ||
    constantValue(actual) !== undefined
  );
}

/** An ordinary invocation uses its own arguments; normalized wrappers retain that original call identity. */
function argumentContext(
  call: CallExpression | NewExpression,
  context: Resolve | FactoryArguments,
): FactoryArguments {
  return typeof context === 'function'
    ? { resolve: context, given: call.arguments ?? [] }
    : context;
}
