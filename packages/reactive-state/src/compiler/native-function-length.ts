import {
  type Expression,
  isArrowFunction,
  isClassExpression,
  isFunctionExpression,
} from 'typescript/ast';

import { framedQuietSource } from './framed-native-evaluation.ts';
import { nativeExtraFunctionLength } from './native-extra-function-length.ts';
import { nativePropertySelection } from './native-property-selection.ts';
import {
  nativeClassLengthQuiet,
  nativeSourceFunctionLength,
} from './native-source-function-prototype.ts';

const METADATA = new Set(['length', 'name']);

/** Source-known callable own lengths retain their Number prototype. */
export function nativeFunctionLengthValue(expression: Expression): boolean {
  return nativeFunctionMetadataValue(expression, 'length');
}

/** Source-known callable own names retain their String prototype. */
export function nativeFunctionNameValue(expression: Expression): boolean {
  return nativeFunctionMetadataValue(expression, 'name');
}

function nativeFunctionMetadataValue(expression: Expression, name: 'length' | 'name'): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativePropertySelection(value, METADATA);
  if (selected?.keys.includes(name) !== true) return false;
  const receiver = framedQuietSource(selected.receiver, undefined, selected.point.end);
  if (receiver === undefined) return false;
  return (
    isArrowFunction(receiver) ||
    isFunctionExpression(receiver) ||
    (isClassExpression(receiver) && nativeClassLengthQuiet(receiver)) ||
    nativeSourceFunctionLength(selected.receiver, selected.point) ||
    nativeExtraFunctionLength(selected.receiver, selected.point)
  );
}
