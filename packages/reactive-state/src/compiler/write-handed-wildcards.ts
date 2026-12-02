import type { Keys } from './write-declarations.ts';
import { SPREAD_KEY } from './write-handed-keys.ts';
import { isLanguageMethod } from './write-handed-methods.ts';

/**
 * Which members of what holds the formal's value a key the walk cannot name stands for, for
 * `write-handed-climb.ts`.
 */

/** The methods of the language's arrays, `Map`s and `Set`s that store what they are given, by its first position. */
export const STORING: ReadonlyMap<string, number> = new Map([
  ['add', 0],
  ['fill', 0],
  ['push', 0],
  ['set', 1],
  ['splice', 2],
  ['unshift', 0],
]);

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
  return key === 'length' || isLanguageMethod(key) || STORING.has(key);
}
