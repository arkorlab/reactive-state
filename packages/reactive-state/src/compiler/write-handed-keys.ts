import type { Keys } from './write-declarations.ts';

/**
 * A path uses this key for an unknown computed object property or any member an object spread copied. `{ ...target }`
 * holds what `target` holds at every name it has, among them `length` and the names of the
 * language's methods — carried in the path itself, which every copy of it keeps, for
 * `write-handed-climb.ts`, `write-handed-copies.ts` and `write-handed-getters.ts`.
 */
export const SPREAD_KEY = '\0spread';

/** Whether `key`, of a path, stands for any member: one the compile cannot read, or one an object spread copied. */
export function isWild(key: string | undefined): boolean {
  return key === undefined || key === SPREAD_KEY;
}

/**
 * Where what holds the formal's value, `path`, holds it in the object `{ ...held }` makes: a part of
 * it, at the key it was at, and of `held` itself, at any member the object copied.
 */
export function spreadPath(path: Keys): Keys {
  return path.length === 0 ? [SPREAD_KEY] : path;
}
