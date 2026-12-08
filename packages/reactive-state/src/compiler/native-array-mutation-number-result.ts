import type { CallExpression } from 'typescript/ast';

import { nativeArrayMethodResult } from './native-array-method-result.ts';

const ARRAY = new Set(['Array', 'Array.prototype.push', 'Array.prototype.unshift']);

/** A source-known native array insertion method returns a Number whenever it completes. */
export function nativeArrayMutationNumberResult(call: CallExpression): boolean {
  return nativeArrayMethodResult(call, ARRAY);
}
