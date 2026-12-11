import {
  type CallExpression,
  type Expression,
  isObjectLiteralExpression,
  isSpreadElement,
} from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { storedRange } from './framed-tuple-entries.ts';
import { selected } from './input-selections.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import type { Keys } from './write-declarations.ts';
import { SPREAD_KEY } from './write-handed-keys.ts';
import { isContainerMember } from './write-handed-methods.ts';

/**
 * Which members of what holds the formal's value a key the walk cannot name stands for, for
 * `write-handed-climb.ts`.
 */

const FILL_ARGUMENTS = 3;

/** The positions consumed by fixed-arity storing methods; later arguments are ignored. */
const FIXED: ReadonlyMap<string, readonly [number, number]> = new Map([
  ['add', [0, 1]],
  ['fill', [0, FILL_ARGUMENTS]],
  ['set', [1, 2]],
]);

/** Where a local container method stores the argument, ignores it, or otherwise uses it. */
export function storageUse(
  call: CallExpression,
  name: string,
  value: Expression,
): 'stored' | 'ignored' | undefined {
  const index = call.arguments.indexOf(value);
  if (index === -1 || isSpreadElement(value)) return undefined;
  const fixed = FIXED.get(name);
  if (fixed !== undefined) {
    const [slot, arity] = fixed;
    if (nativeArgumentAt(call, call.arguments, slot).includes(value)) return 'stored';
    for (let position = 0; position < arity; position += 1) {
      if (nativeArgumentAt(call, call.arguments, position).includes(value)) return undefined;
    }
    return 'ignored';
  }
  const range = storedRange(name);
  if (range === undefined) return undefined;
  const [from] = range;
  if (from === 0) return 'stored';
  const before = call.arguments.slice(0, index);
  if (before.every((argument) => !isSpreadElement(argument)))
    return index >= from ? 'stored' : undefined;
  const prefix = framedArgumentPrefix(call, before, from);
  return prefix.unknown || prefix.values.length >= from ? 'stored' : undefined;
}

/**
 * Whether a member `key` of what holds the formal's value at the head of `path` is none of it: of a
 * key the head names, any other; of an unnamed head, a method or a length of the language's — which an
 * array's elements are not — but not of what an object spread copied (`SPREAD_KEY`), whose members
 * may bear those names.
 */
export function diverges(path: Keys, key: string | undefined): boolean {
  if (key === undefined) return false;
  const [head] = path;
  if (head === SPREAD_KEY) return false;
  if (head !== undefined) return head !== key;
  return isContainerMember(key);
}

/** A final named data property masks an earlier computed entry or spread under the same key. */
export function overwrittenObjectEntry(
  head: string | undefined,
  receiver: Expression,
  key: string | undefined,
): boolean {
  if (head !== SPREAD_KEY || key === undefined) return false;
  const object = framedQuietSource(receiver);
  return (
    object !== undefined &&
    isObjectLiteralExpression(object) &&
    selected(object, key).value !== undefined
  );
}
