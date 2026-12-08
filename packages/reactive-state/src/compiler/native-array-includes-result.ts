import type { CallExpression } from 'typescript/ast';

import { nativeArrayMethodResult } from './native-array-method-result.ts';

const ARRAY = new Set(['Array', 'Array.prototype.includes']);

/** A source-known native Array.includes call returns a Boolean whenever it completes. */
export function nativeArrayIncludesResult(call: CallExpression): boolean {
  return nativeArrayMethodResult(call, ARRAY);
}
