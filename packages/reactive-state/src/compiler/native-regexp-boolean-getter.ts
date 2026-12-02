import type { Expression } from 'typescript/ast';

import { framedQuietSource } from './framed-native-evaluation.ts';
import { nativeRegExpInstance, regexpGetterSelection } from './native-regexp-string-getter.ts';

/** Only native RegExp flag accessors return primitive Booleans. */
const REGEXP_BOOLEAN_FIELDS: ReadonlySet<string> = new Set([
  'dotAll',
  'global',
  'hasIndices',
  'ignoreCase',
  'multiline',
  'sticky',
  'unicode',
  'unicodeSets',
]);

/** Original native flag reads retain Boolean and Object prototype dependencies. */
export function nativeRegExpBooleanValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = regexpGetterSelection(value);
  if (selected?.keys.some((key) => REGEXP_BOOLEAN_FIELDS.has(key)) !== true) return false;
  if (!nativeRegExpInstance(selected.receiver, selected.point)) return false;
  if (
    selected.explicitReceiver !== undefined &&
    !nativeRegExpInstance(selected.explicitReceiver, selected.point)
  )
    return false;
  return true;
}
