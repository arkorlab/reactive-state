import { type CallExpression, type Expression } from 'typescript/ast';

import { framedMapResult } from './framed-map-results.ts';

const NO_MAP_TYPES: ReadonlySet<string> = new Set();
const LIMIT = 2048;

/** A native Map lookup retains selected original values and fails closed on overflow. */
export function regexpMapSource(
  call: CallExpression,
  selected: (value: Expression) => boolean,
): boolean {
  let visits = 0;
  return (
    framedMapResult(call, { made: false, nativeCopies: true }, NO_MAP_TYPES, (value) => {
      visits += 1;
      return visits > LIMIT || selected(value);
    }) === true
  );
}
