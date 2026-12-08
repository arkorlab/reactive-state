import {
  type Expression,
  isArrowFunction,
  isCallExpression,
  isClassExpression,
  isElementAccessExpression,
  isFunctionExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { nativeExtraFunctionLength } from './native-extra-function-length.ts';
import {
  nativeClassLengthQuiet,
  nativeSourceFunctionLength,
} from './native-source-function-prototype.ts';
import { reflectedRead } from './render-intl-reflections.ts';

const REFLECT = new Set(['Reflect']);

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
  const selected = functionMetadataSelection(value, name);
  if (selected === undefined) return false;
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

/** Keep the original target and read point, including fixed Reflect.get. */
function functionMetadataSelection(
  source: Expression,
  name: 'length' | 'name',
): { readonly receiver: Expression; readonly point: Expression } | undefined {
  const value = unwrapped(source);
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const keys = isElementAccessExpression(value)
      ? framedKeyNames(value.argumentExpression)
      : [frameMemberName(value)];
    return selectsMetadata(keys, name) ? { receiver: value.expression, point: value } : undefined;
  }
  if (!isCallExpression(value)) return undefined;
  const read = reflectedRead(value);
  if (read?.key === undefined || !unchangedNativeBind(value.expression, value, REFLECT))
    return undefined;
  const keys = framedKeyNames(read.key);
  return selectsMetadata(keys, name) ? { receiver: read.target, point: value } : undefined;
}

/**
 * Whether every key a read may select is an own metadata member of the callable, `name` among them:
 * the holders this answer names (Number for the length, String for the name) are then all that the
 * read can produce. A key beside them (`bind`, `call`) could produce a function, so it is no answer.
 */
function selectsMetadata(keys: readonly (string | undefined)[] | undefined, name: string): boolean {
  return (
    keys !== undefined &&
    keys.includes(name) &&
    keys.every((key) => key === 'length' || key === 'name')
  );
}
