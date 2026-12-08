import { heldByReflectedRead } from './write-reflect-get-origins.ts';
import { heldBySetComposition } from './write-set-composition-origins.ts';

/** Source-known native result alternatives retain their original writer query and order. */
export function heldByNativeResult(
  ...query: Parameters<typeof heldBySetComposition>
): ReturnType<typeof heldBySetComposition> {
  return heldBySetComposition(...query) ?? heldByReflectedRead(...query);
}
