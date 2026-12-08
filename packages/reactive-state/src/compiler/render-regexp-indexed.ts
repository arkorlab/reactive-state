import { type Expression, type Node } from 'typescript/ast';

import { selectedError } from './framed-array-selections.ts';
import { framedSourceValues } from './framed-sources.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';

const LIMIT = { queries: 2048, selections: 2048 } as const;
const MAX_ARRAY_INDEX = 4_294_967_294;

/** An ordinary canonical array index selects original elements, never at-style negative positions. */
export function regexpIndexedSelections(
  value: Expression,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  if (keys.length === 0) return [];
  const first = keys[0];
  if (first !== undefined && (!/^(?:0|[1-9]\d*)$/u.test(first) || Number(first) > MAX_ARRAY_INDEX))
    return [];
  const index = first === undefined ? undefined : Number(first);
  const found: RegexpSelection[] = [];
  const seen = new Map<Expression, Map<Node | undefined, Set<string>>>();
  const budget = { queries: 0, exceeded: false };
  const overflow = selectedError(
    value,
    index,
    {
      typed: () => false,
      mutatorResults: true,
      error: (source, selected = []) => {
        if (found.length >= LIMIT.selections) return true;
        found.push({ value: source, keys: [...selected, ...keys.slice(1)] });
        return false;
      },
      sources: (reading) => {
        const { value: source, capture, index: position, keys: path, start, end } = reading;
        const captures = seen.get(source) ?? new Map<Node | undefined, Set<string>>();
        const paths = captures.get(capture) ?? new Set<string>();
        const query = JSON.stringify([position, path, start, end]);
        if (paths.has(query)) return [];
        budget.queries += 1;
        if (budget.queries > LIMIT.queries) {
          budget.exceeded = true;
          return [];
        }
        paths.add(query);
        captures.set(capture, paths);
        seen.set(source, captures);
        return framedSourceValues(source) ?? [];
      },
    },
    value,
  );
  return overflow || budget.exceeded ? undefined : found;
}
