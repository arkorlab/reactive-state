import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isBlock,
  isElementAccessExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const PARSE = new Set(['JSON.parse']);
const JSON_OWNERS = new Set(['JSON', 'JSON.parse']);
const REFLECT = new Set(['Reflect']);

/** Original native frame and source-written JSON text without running application code. */
export function nativeJsonInput(
  call: CallExpression,
): { readonly text: string; readonly reviver: Expression | undefined } | undefined {
  const args = nativePrefixArguments(call, PARSE, 2);
  if (args === undefined || !unchangedJsonParse(call)) return undefined;
  const text = args[0];
  if (text === undefined) return undefined;
  const source = framedQuietSource(text, undefined, call.end);
  if (
    source === undefined ||
    (!isStringLiteral(source) && !isNoSubstitutionTemplateLiteral(source))
  )
    return undefined;
  return { text: source.text, reviver: args[1] };
}

/** An omitted or proven undefined reviver leaves parsed data unchanged. */
export function nativeJsonNoReviver(reviver: Expression | undefined): boolean {
  if (reviver === undefined) return true;
  const value = unwrapped(reviver);
  return (
    globalPathOf(value)?.join('.') === 'undefined' ||
    (isVoidExpression(value) && framedQuietPrimitive(value.expression))
  );
}

/** A source-known native parse retains its root kind or a literal reviver replacement. */
function nativeJsonParsedHolder(call: CallExpression): string | undefined {
  const input = nativeJsonInput(call);
  if (input === undefined) return undefined;
  if (input.reviver !== undefined) {
    const replaced = literalReviverHolder(unwrapped(input.reviver));
    if (replaced !== undefined) return replaced;
  }
  return nativeJsonNoReviver(input.reviver) ? jsonTextHolder(input.text) : undefined;
}

/** The native holder determined by the written JSON root. */
function jsonTextHolder(text: string): string | undefined {
  const first = text.trimStart()[0];
  if (first === '[') return 'Array';
  if (first === '"') return 'String';
  if (first === 't' || first === 'f') return 'Boolean';
  if (first === '-' || (first !== undefined && first >= '0' && first <= '9')) return 'Number';
  return undefined;
}

/** A side-effect-free direct reviver replaces the root with its written literal. */
function literalReviverHolder(value: Expression): string | undefined {
  if (
    !isArrowFunction(value) ||
    value.parameters.length > 0 ||
    isBlock(value.body) ||
    value.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true
  )
    return undefined;
  const result = unwrapped(value.body);
  if (isStringLiteral(result) || isNoSubstitutionTemplateLiteral(result)) return 'String';
  if (isNumericLiteral(result)) return 'Number';
  if (result.kind === SyntaxKind.TrueKeyword || result.kind === SyntaxKind.FalseKeyword)
    return 'Boolean';
  if (isArrayLiteralExpression(result) && result.elements.length === 0) return 'Array';
  return undefined;
}

/** Primitive results retain their original boxed native holder. */
export function nativeJsonParsedPrimitiveHolders(call: CallExpression): readonly string[] {
  const parsed = nativeJsonParsedHolder(call);
  return parsed === undefined || parsed === 'Array' ? [] : [parsed];
}

/** A source-known JSON array keeps the existing factory proof. */
export function nativeJsonParsedArray(call: CallExpression): boolean {
  return nativeJsonParsedHolder(call) === 'Array';
}

/** Original native target and Reflect.apply keep their own distinct identity checks. */
function unchangedJsonParse(call: CallExpression): boolean {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, JSON_OWNERS) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const name = frameMemberName(callee);
    if (name === 'call' || name === 'apply')
      return unchangedNativeBind(callee.expression, call, JSON_OWNERS);
  }
  return unchangedNativeBind(callee, call, JSON_OWNERS);
}
