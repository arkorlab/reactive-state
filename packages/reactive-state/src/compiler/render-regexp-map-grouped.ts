import type { CallExpression } from 'typescript/ast';

import { framedMapGroupedResult } from './framed-map-grouped-results.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';

const LIMIT = 2048;

/** Source-known finite native Map groups retain their selected original element. */
export function regexpMapGroupedSelections(
  call: CallExpression,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  if (keys.length === 0) return [];
  const first = keys[0] ?? '\0';
  const found: RegexpSelection[] = [];
  const overflow = framedMapGroupedResult(
    call,
    { made: false, keys: [first] },
    (value) => {
      if (found.length >= LIMIT) return true;
      found.push({ value, keys: keys.slice(1) });
      return false;
    },
    true,
  );
  return overflow === true ? undefined : found;
}
