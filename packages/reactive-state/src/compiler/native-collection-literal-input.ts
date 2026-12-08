import {
  type Expression,
  type NewExpression,
  isArrayLiteralExpression,
  isOmittedExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietData, framedQuietSource } from './framed-native-evaluation.ts';

const ITERATOR_OWNERS = new Set(['Array', 'Symbol']);

/** Only a quiet dense literal iterable can establish a filled native collection. */
export function quietCollectionLiteralInput(
  constructor: NewExpression,
  point: Expression,
  name: string,
): boolean {
  const args = constructor.arguments ?? [];
  if (args.length !== 1) return false;
  const first = args[0];
  if (first === undefined) return false;
  const input = framedQuietSource(first, undefined, point.end);
  if (input === undefined || !isArrayLiteralExpression(input) || !framedQuietData(input))
    return false;
  if (input.elements.some((element) => isSpreadElement(element) || isOmittedExpression(element)))
    return false;
  if (name === 'Map' && !input.elements.every((entry) => quietMapEntry(entry))) return false;
  return unchangedNativeBind(input, point, ITERATOR_OWNERS);
}

/** Map reads both original entry slots; holes or spreads could invoke inherited accessors. */
function quietMapEntry(entry: Expression): boolean {
  const source = unwrapped(entry);
  return (
    isArrayLiteralExpression(source) &&
    source.elements.length >= 2 &&
    source.elements.every((element) => !isSpreadElement(element) && !isOmittedExpression(element))
  );
}
