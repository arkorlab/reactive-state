import {
  type CallExpression,
  isArrayLiteralExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { unchangedNativeMethod } from './native-method-forwarding.ts';

/** A call of a native Array method on an unmodified array literal, directly or through a forwarder. */
export function nativeArrayMethodResult(
  call: CallExpression,
  methods: ReadonlySet<string>,
  alternatives?: ReadonlySet<string>,
): boolean {
  const borrowed = borrowedTextCall(call);
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const path =
    borrowed === undefined
      ? `Array.prototype.${frameMemberName(callee) ?? ''}`
      : borrowed.path.join('.');
  const owners = methods.has(path) ? methods : alternatives;
  if (owners?.has(path) !== true || (borrowed === undefined && sourceArrayFunction(callee)))
    return false;
  const source = framedQuietSource(borrowed?.receiver ?? callee.expression, undefined, call.end);
  return (
    source !== undefined &&
    isArrayLiteralExpression(source) &&
    framedQuietInputs([source], owners) &&
    unchangedNativeMethod(call, owners)
  );
}
