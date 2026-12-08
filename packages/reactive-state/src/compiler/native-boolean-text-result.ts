import { type CallExpression, type Expression, SyntaxKind } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { nativeTextMethodReceiver, unchangedNativeMethod } from './native-method-forwarding.ts';

const BOOLEAN_OWNERS = new Set(['Boolean', 'Boolean.prototype.toString']);
const METHODS = new Set(['toString']);

/** A source-known native Boolean toString call returns text whenever it completes. */
export function nativeBooleanTextResult(call: CallExpression): boolean {
  const receiver = nativeTextMethodReceiver(call, 'Boolean.prototype', METHODS);
  if (receiver === undefined) return false;
  const value = framedQuietSource(receiver, undefined, call.end);
  return (
    value !== undefined && writtenBoolean(value) && unchangedNativeMethod(call, BOOLEAN_OWNERS)
  );
}

/** Boolean literals require no application coercion. */
function writtenBoolean(value: Expression): boolean {
  const source = unwrapped(value);
  return source.kind === SyntaxKind.TrueKeyword || source.kind === SyntaxKind.FalseKeyword;
}
