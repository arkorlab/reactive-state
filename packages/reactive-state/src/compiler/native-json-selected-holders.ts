import { type Expression, isCallExpression } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { nativeJsonInput, nativeJsonNoReviver } from './native-json-parsed-array.ts';

const OBJECT_PROTOTYPE = 'Object.prototype';
const MAX_TEXT = 65_536;
const MAX_KEYS = 64;
const ALL = [
  'literal:Number',
  'literal:String',
  'literal:Boolean',
  'literal:Array',
  OBJECT_PROTOTYPE,
];

/** Select only own data from bounded source-written JSON; never execute a reviver. */
export function nativeJsonSelectedHolders(
  expression: Expression,
  keys: readonly string[],
): readonly string[] {
  if (keys.length === 0) return [];
  const call = unwrapped(expression);
  if (!isCallExpression(call)) return [];
  const input = nativeJsonInput(call);
  if (input === undefined || !nativeJsonNoReviver(input.reviver)) return [];
  if (input.text.length > MAX_TEXT || keys.length > MAX_KEYS) return ALL;
  let value: unknown;
  try {
    value = JSON.parse(input.text) as unknown;
  } catch {
    return [];
  }
  for (const [index, key] of keys.entries()) {
    if (value === null || value === undefined) return [];
    const own = Object.getOwnPropertyDescriptor(value, key);
    if (own === undefined) return index === keys.length - 1 ? parsedValueHolders(value) : ALL;
    value = own.value as unknown;
  }
  return parsedValueHolders(value);
}

function parsedValueHolders(value: unknown): readonly string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return ['literal:Array', OBJECT_PROTOTYPE];
  if (typeof value === 'number') return ['literal:Number', OBJECT_PROTOTYPE];
  if (typeof value === 'string') return ['literal:String', OBJECT_PROTOTYPE];
  if (typeof value === 'boolean') return ['literal:Boolean', OBJECT_PROTOTYPE];
  return typeof value === 'object' ? [OBJECT_PROTOTYPE] : [];
}
