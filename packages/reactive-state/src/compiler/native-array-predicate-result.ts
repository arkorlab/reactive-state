import type { CallExpression } from 'typescript/ast';

import { nativeArrayMethodResult } from './native-array-method-result.ts';

const ARRAY = new Set(['Array', 'Array.prototype.every', 'Array.prototype.some']);

/** A source-known native array predicate returns a Boolean whenever it completes. */
export function nativeArrayPredicateResult(call: CallExpression): boolean {
  return nativeArrayMethodResult(call, ARRAY);
}
