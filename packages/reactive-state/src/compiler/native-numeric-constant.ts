import type { Expression } from 'typescript/ast';

import { isNativeConstant } from './native-member-values.ts';
import { nativeCallableSource } from './native-out-writes.ts';

/** Additional Number data fields are numeric even when non-finite. */
const NON_FINITE: ReadonlySet<string> = new Set([
  'Number.NaN',
  'Number.NEGATIVE_INFINITY',
  'Number.POSITIVE_INFINITY',
]);

/** Original native constant aliases retain both inherited numeric and Object holders. */
export function nativeNumericConstantHolders(
  value: Expression,
  keys: readonly string[],
): readonly string[] {
  const path = nativeCallableSource(value).path;
  if (path === undefined) return [];
  const selected = [...path, ...keys];
  return isNativeConstant(selected) || NON_FINITE.has(selected.join('.'))
    ? ['literal:Number', 'Object.prototype']
    : [];
}
