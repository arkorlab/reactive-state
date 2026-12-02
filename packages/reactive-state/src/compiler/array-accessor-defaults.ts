import {
  type BindingName,
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isBindingElement,
  isFunctionExpression,
  isIdentifier,
  isLiteralExpression,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isPrefixUnaryExpression,
  isStringLiteral,
  isVoidExpression,
  type ParameterDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { metadataArguments, metadataParameters } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';

/** Source-helper defaults add possible installations, never caller or completion proof. */

/** Direct literal arguments retain projections; unknown values and callers retain possible defaults. */
export function accessorHelperDefaults(
  call: CallExpression,
  source: Answering,
  wrapped: boolean,
): readonly Expression[] {
  const prefix = wrapped ? undefined : framedArgumentPrefix(call, call.arguments, Infinity);
  const roots =
    prefix === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0 ||
    prefix.values.some((value) => !literalArgument(value))
      ? accessorPossibleDefaults(source)
      : metadataDefaults(source, metadataArguments(source, prefix.values, new Map()));
  return roots.filter((root) => {
    const value = unwrapped(root);
    return !isArrowFunction(value) && !isFunctionExpression(value);
  });
}

/** A finite binding-name walk reads initializers as roots, never their children or deferred bodies. */
export function accessorPossibleDefaults(source: {
  readonly parameters: readonly ParameterDeclaration[];
}): readonly Expression[] {
  const roots: Expression[] = [];
  const pending: BindingName[] = [];
  for (const parameter of metadataParameters(source)) {
    if (parameter.initializer !== undefined) roots.push(parameter.initializer);
    pending.push(parameter.name);
  }
  for (let binding = pending.pop(); binding !== undefined; binding = pending.pop()) {
    if (isIdentifier(binding)) continue;
    for (const element of binding.elements) {
      if (!isBindingElement(element) || element.name === undefined) continue;
      if (element.initializer !== undefined) roots.push(element.initializer);
      pending.push(element.name);
    }
  }
  return roots;
}

/** A source-written literal tree contains no opaque actual value that may instead be undefined. */
function literalArgument(argument: Expression): boolean {
  const pending: Expression[] = [argument];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    const parts = literalParts(unwrapped(value));
    if (parts === undefined) return false;
    pending.push(...parts);
  }
  return true;
}

/** Literal data permits no getter, spread, prototype setter or source computation as a supplied proof. */
function literalParts(value: Expression): readonly Expression[] | undefined {
  if (
    isLiteralExpression(value) ||
    (isPrefixUnaryExpression(value) && framedQuietPrimitive(value)) ||
    value.kind === SyntaxKind.NullKeyword ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword ||
    value.kind === SyntaxKind.OmittedExpression ||
    globalPathOf(value)?.join('.') === 'undefined'
  )
    return [];
  if (isVoidExpression(value)) return [value.expression];
  if (isArrayLiteralExpression(value)) return value.elements;
  if (!isObjectLiteralExpression(value)) return undefined;
  const parts: Expression[] = [];
  for (const property of value.properties) {
    if (!isPropertyAssignment(property)) return undefined;
    const name = property.name;
    if (
      (!isIdentifier(name) && !isStringLiteral(name) && !isNumericLiteral(name)) ||
      name.text === '__proto__'
    )
      return undefined;
    parts.push(property.initializer);
  }
  return parts;
}
