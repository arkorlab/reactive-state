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
  isTaggedTemplateExpression,
  isVoidExpression,
  SyntaxKind,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { metadataArguments, metadataParameters } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { metadataTagBindings } from './input-tags.ts';

/** Source-helper defaults add possible installations, never caller or completion proof. */

/** Direct literal arguments retain projections; unknown values and callers retain possible defaults. */
export function accessorHelperDefaults(
  call: CallExpression | TaggedTemplateExpression,
  source: Answering,
  wrapped: boolean,
): readonly Expression[] {
  const roots = isTaggedTemplateExpression(call)
    ? metadataDefaults(source, metadataTagBindings(call, source, new Map()), {
        provesMembers: accessorLiteralArgument,
      })
    : callDefaults(call, source, wrapped);
  return roots.filter((root) => {
    const value = unwrapped(root);
    return !isArrowFunction(value) && !isFunctionExpression(value);
  });
}

function callDefaults(
  call: CallExpression,
  source: Answering,
  wrapped: boolean,
): readonly Expression[] {
  const prefix = wrapped ? undefined : framedArgumentPrefix(call, call.arguments, Infinity);
  return prefix === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0 ||
    prefix.values.some((value) => !accessorLiteralArgument(value))
    ? possibleDefaults(source)
    : metadataDefaults(source, metadataArguments(source, prefix.values, new Map()));
}

/** A finite binding-name walk reads initializers as roots, never their children or deferred bodies. */
function possibleDefaults(source: Answering): readonly Expression[] {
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

/** A proved literal's inner values need no second syntax walk when a pattern selects them. */
const LITERAL_ARGUMENTS = new WeakSet<Expression>();

/** A source-written literal tree contains no opaque actual value that may instead be undefined. */
export function accessorLiteralArgument(argument: Expression): boolean {
  const pending: Expression[] = [argument];
  const literals: Expression[] = [];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const value = unwrapped(each);
    if (LITERAL_ARGUMENTS.has(value)) continue;
    const parts = literalParts(value);
    if (parts === undefined) return false;
    literals.push(value);
    pending.push(...parts);
  }
  for (const literal of literals) LITERAL_ARGUMENTS.add(literal);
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
