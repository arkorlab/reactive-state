import type { CallExpression } from 'typescript/ast';

import { nativeArrayMethodResult } from './native-array-method-result.ts';

const ARRAY = new Set(['Array', 'Array.prototype.indexOf', 'Array.prototype.lastIndexOf']);
const CALLBACK_ARRAY = new Set([
  'Array',
  'Array.prototype.findIndex',
  'Array.prototype.findLastIndex',
]);

/** A source-known native array index search returns a Number whenever it completes. */
export function nativeArrayIndexResult(call: CallExpression): boolean {
  return nativeArrayMethodResult(call, ARRAY, CALLBACK_ARRAY);
}
