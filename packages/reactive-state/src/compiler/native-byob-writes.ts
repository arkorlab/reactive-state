import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { type FrameBinding, frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedOwnOutputMethod } from './framed-encoder-methods.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { memberName } from './write-member-names.ts';

/** Positive native BYOB reader identity; default readers ignore an extra argument to read. */
const READERS = new Set(['ReadableStreamBYOBReader']);
const STREAMS = new Set(['ReadableStream']);

/** A native read selected from a directly constructed or source-known byte stream's BYOB reader. */
export function nativeByobRead(source: Expression): boolean {
  const value = unwrapped(source);
  if (
    (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) ||
    frameMemberName(value) !== 'read'
  )
    return false;
  const aliases = new Set<FrameBinding>();
  const reader = wholeValue(value.expression, aliases);
  return (
    ownReaderSource(reader) !== undefined &&
    !argumentArrayExposed(value.expression, aliases, directlyReads, true)
  );
}

/** A prior call to the native read does not replace its own method. */
function directlyReads(name: Identifier): boolean {
  const receiver = useOf(name);
  const member = receiver.parent;
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    member.expression !== receiver.at ||
    frameMemberName(member) !== 'read'
  )
    return false;
  const use = useOf(member);
  return isCallExpression(use.parent) && use.parent.expression === use.at;
}

/** A closed own replacement retains the same no-earlier-exposure proof as native encoders. */
export function ownByobRead(call: CallExpression, source?: Expression): boolean {
  return framedOwnOutputMethod(call, ownReaderSource, source);
}

/** A getReader call proves a fresh receiver only while its stream has not been exposed earlier. */
function ownReaderSource(expression: Expression): Expression | undefined {
  const source = byobReaderSource(expression);
  if (source === undefined || !isCallExpression(source)) return source;
  const member = unwrapped(source.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const aliases = new Set<FrameBinding>();
  wholeValue(member.expression, aliases);
  return argumentArrayExposed(source, aliases) ? undefined : source;
}

/** Whole immutable aliases retain a native reader construction or explicit BYOB acquisition. */
function byobReaderSource(expression: Expression): Expression | undefined {
  const value = wholeValue(expression);
  if (isNewExpression(value) && framedNativeConstructor(value.expression, READERS)) return value;
  if (!isCallExpression(value) || !propertyIs(value.arguments[0], 'mode', 'byob')) return undefined;
  const member = unwrapped(value.expression);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    frameMemberName(member) !== 'getReader'
  )
    return undefined;
  const stream = wholeValue(member.expression);
  return isNewExpression(stream) &&
    framedNativeConstructor(stream.expression, STREAMS) &&
    propertyIs(stream.arguments?.[0], 'type', 'bytes')
    ? value
    : undefined;
}

/** A definite own literal field, after any possible replacement, has the requested text value. */
function propertyIs(expression: Expression | undefined, key: string, expected: string): boolean {
  if (expression === undefined) return false;
  const aliases = new Set<FrameBinding>();
  const value = wholeValue(expression, aliases);
  if (
    !isObjectLiteralExpression(value) ||
    argumentArrayExposed(expression, aliases, undefined, true)
  )
    return false;
  for (const property of value.properties.toReversed()) {
    if (isSpreadAssignment(property)) return false;
    const named = memberName(property.name);
    if (named === undefined) return false;
    if (named !== key) continue;
    if (!isPropertyAssignment(property)) return false;
    const selected = wholeValue(property.initializer);
    return (
      (isStringLiteral(selected) || isNoSubstitutionTemplateLiteral(selected)) &&
      selected.text === expected
    );
  }
  return false;
}

/** Existing whole const binding identity, bounded by each original syntax node. */
function wholeValue(expression: Expression, bindings?: Set<FrameBinding>): Expression {
  const seen = new Set<Node>();
  let value = unwrapped(expression);
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const selected = frameBindingOf(value);
    const binding = selected?.binding;
    if (
      binding === undefined ||
      selected?.keys.length !== 0 ||
      !isVariableDeclaration(binding) ||
      binding.initializer === undefined ||
      !isVariableStatement(binding.parent.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile()))
    )
      break;
    bindings?.add(binding);
    value = unwrapped(binding.initializer);
  }
  return value;
}
