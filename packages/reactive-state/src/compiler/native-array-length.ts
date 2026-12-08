import { type Expression, isArrayLiteralExpression, isSpreadElement } from 'typescript/ast';

import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { nativePropertySelection } from './native-property-selection.ts';

const LENGTH = new Set(['length']);

/** A source-known array's own length data property is always a Number. */
export function nativeArrayLengthValue(expression: Expression): boolean {
  const source = framedQuietSource(expression, undefined, expression.end);
  if (source === undefined) return false;
  const selected = nativePropertySelection(source, LENGTH);
  if (selected === undefined) return false;
  const receiver = framedQuietSource(selected.receiver, undefined, selected.point.end);
  return (
    receiver !== undefined &&
    isArrayLiteralExpression(receiver) &&
    !receiver.elements.some((element) => isSpreadElement(element)) &&
    framedQuietInputs([receiver], new Set())
  );
}
