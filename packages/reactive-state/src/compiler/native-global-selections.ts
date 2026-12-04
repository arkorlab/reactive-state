import { type Expression, type Node } from 'typescript/ast';

import { framedSelectedValues } from './framed-forwarded-selections.ts';

interface Selection {
  readonly value: Expression;
  readonly point: Node;
  readonly keys: readonly string[];
}

/** Original member prefixes retain their source values and the remaining selected path. */
export function nativeGlobalSelections(
  value: Expression,
  keys: readonly string[],
  point: Node,
): readonly Selection[] {
  const found: Selection[] = [];
  for (let end = 1; end <= keys.length; end += 1) {
    const sources = framedSelectedValues(value, keys.slice(0, end), point);
    for (const selected of sources)
      found.push({
        value: selected.value,
        point,
        keys: [...selected.keys, ...keys.slice(end)],
      });
  }
  return found;
}
