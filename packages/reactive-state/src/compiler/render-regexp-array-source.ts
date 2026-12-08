import {
  type CallExpression,
  type Expression,
  type Node,
  isArrowFunction,
  isFunctionDeclaration,
  isFunctionExpression,
} from 'typescript/ast';

import { functionSources } from './cross-functions.ts';
import { framedArrayReduction } from './framed-array-reductions.ts';
import { framedArrayRemoval } from './framed-array-removals.ts';
import { framedArrayAt, framedArrayFind } from './framed-array-selections.ts';
import { framedSourceValues } from './framed-sources.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';

const LIMIT = { selections: 2048 } as const;

/** Native array selections retain original values and each source-written receiver alternative once. */
export function regexpArraySource(
  call: CallExpression,
  selected: (value: Expression, keys?: readonly string[]) => boolean,
  awaited = false,
): boolean {
  const arrays = new Map<Expression, Map<Node | undefined, Set<string>>>();
  const proof: Parameters<typeof framedArrayAt>[1] = {
    error: selected,
    typed: () => false,
    mutatorResults: true,
    sources: ({ value, index, keys, start, end, capture }) => {
      const times = arrays.get(value) ?? new Map<Node | undefined, Set<string>>();
      const paths = times.get(capture) ?? new Set<string>();
      const query = JSON.stringify([index, keys, start, end]);
      if (paths.has(query)) return [];
      paths.add(query);
      times.set(capture, paths);
      arrays.set(value, times);
      return framedSourceValues(value) ?? [];
    },
  };
  return (
    framedArrayRemoval(call, proof) === true ||
    framedArrayAt(call, proof) === true ||
    framedArrayFind(call, proof) === true ||
    framedArrayReduction(
      call,
      proof,
      (callback) => {
        return functionSources(callback).functions.filter(
          (fn) => isArrowFunction(fn) || isFunctionExpression(fn) || isFunctionDeclaration(fn),
        );
      },
      { projectMembers: true, awaited },
    ) === true
  );
}

/** Later member selections keep the original possible selected element and its remaining keys. */
export function regexpArraySelections(
  call: CallExpression,
  keys: RegexpSelection['keys'],
  awaited = false,
): readonly RegexpSelection[] | undefined {
  const found: RegexpSelection[] = [];
  const overflow = regexpArraySource(
    call,
    (value, selected = []) => {
      if (found.length >= LIMIT.selections) return true;
      found.push({ value, keys: [...selected, ...keys] });
      return false;
    },
    awaited,
  );
  return overflow ? undefined : found;
}
