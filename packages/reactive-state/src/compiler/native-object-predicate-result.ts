import {
  type CallExpression,
  type Identifier,
  isElementAccessExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedLiteralObject } from './framed-literal-data.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { originalNativeReads } from './framed-native-reads.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const METHODS = new Set([
  'Object.prototype.hasOwnProperty',
  'Object.prototype.isPrototypeOf',
  'Object.prototype.propertyIsEnumerable',
]);
const OWNERS = new Set(['Object', ...METHODS]);
const REFLECT = new Set(['Reflect']);
const NAMES = new Set(['hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable']);

/** Proven native Object prototype predicates retain their Boolean result holder. */
export function nativeObjectPredicateResult(call: CallExpression): boolean {
  const borrowed = borrowedTextCall(call);
  if (nativePrefixArguments(call, METHODS, 0) !== undefined)
    return unchangedObjectPredicate(call, borrowed !== undefined);
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const name = frameMemberName(callee);
  if (name === undefined || !NAMES.has(name)) return false;
  const source = framedQuietSource(callee.expression, undefined, call.end);
  return (
    source !== undefined &&
    isObjectLiteralExpression(source) &&
    framedLiteralObject(source, name) &&
    unchangedNativeBind(callee, call, OWNERS)
  );
}

/** Preserve the original selected method and Reflect forwarding identity. */
function unchangedObjectPredicate(call: CallExpression, borrowed: boolean): boolean {
  const callee = unwrapped(call.expression);
  const frame = borrowedTextCall(call);
  const quiet =
    frame === undefined ? new Set<Identifier>() : originalNativeReads(frame.receiver, call, true);
  const quietRead = (name: Identifier): boolean => quiet.has(name);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, OWNERS, quietRead) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  if (borrowed && (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)))
    return unchangedNativeBind(callee.expression, call, OWNERS, quietRead);
  return unchangedNativeBind(callee, call, OWNERS);
}
