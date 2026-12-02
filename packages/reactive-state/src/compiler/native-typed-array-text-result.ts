import { type CallExpression } from 'typescript/ast';

import { nativeTypedArrayMethodResult } from './native-typed-array-predicate-result.ts';

const JOIN = new Set(['join']);
const TO_STRING = new Set(['toString']);

/** Native typed-array text results retain String when the selected method completes. */
export function nativeTypedArrayTextResult(call: CallExpression): boolean {
  if (nativeTypedArrayMethodResult(call, JOIN)) return true;
  return nativeTypedArrayMethodResult(call, TO_STRING);
}
