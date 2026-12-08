import type { Expression } from 'typescript/ast';

import { nativeRegExpPropertyKeys, REGEXP_STRING_FIELDS } from './native-regexp-string-getter.ts';

/** Only native RegExp flag accessors return primitive Booleans. */
const FLAG_NAMES = [
  'dotAll',
  'global',
  'hasIndices',
  'ignoreCase',
  'multiline',
  'sticky',
  'unicode',
  'unicodeSets',
] as const;
const REGEXP_BOOLEAN_FIELDS = new Set<string>(FLAG_NAMES);
const REGEXP_GETTERS = new Set(REGEXP_STRING_FIELDS);
for (const name of FLAG_NAMES) REGEXP_GETTERS.add(name);

/** Original native flag reads retain Boolean and Object prototype dependencies. */
export function nativeRegExpBooleanValue(expression: Expression): boolean {
  return nativeRegExpPropertyKeys(expression, REGEXP_BOOLEAN_FIELDS) !== undefined;
}

/** A finite key can select both a Boolean flag and a String getter on the same native instance. */
export function nativeRegExpPropertyHolders(expression: Expression): readonly string[] {
  const keys = nativeRegExpPropertyKeys(expression, REGEXP_GETTERS);
  return keys === undefined
    ? []
    : [...new Set(keys.map((key) => (REGEXP_STRING_FIELDS.has(key) ? 'String' : 'Boolean')))];
}
