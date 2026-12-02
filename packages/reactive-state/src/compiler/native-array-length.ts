import {
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedKeyNames } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { reflectedRead } from './render-intl-reflections.ts';

const REFLECT = new Set(['Reflect']);

/** A source-known array's own length data property is always a Number. */
export function nativeArrayLengthValue(expression: Expression): boolean {
  const source = framedQuietSource(expression, undefined, expression.end);
  if (source === undefined) return false;
  const selected = arrayLengthSelection(source);
  if (selected === undefined) return false;
  const receiver = framedQuietSource(selected.receiver, undefined, selected.point.end);
  return (
    receiver !== undefined &&
    isArrayLiteralExpression(receiver) &&
    !receiver.elements.some((element) => isSpreadElement(element)) &&
    framedQuietInputs([receiver], new Set())
  );
}

/** Native own data reads retain their original target and read point. */
function arrayLengthSelection(
  value: Expression,
): { readonly receiver: Expression; readonly point: Expression } | undefined {
  const target = unwrapped(value);
  if (isPropertyAccessExpression(target) || isElementAccessExpression(target))
    return frameMemberName(target) === 'length'
      ? { receiver: target.expression, point: target }
      : undefined;
  if (!isCallExpression(target)) return undefined;
  const read = reflectedRead(target);
  if (read?.key === undefined || !unchangedNativeBind(target.expression, target, REFLECT))
    return undefined;
  const keys = framedKeyNames(read.key);
  return keys?.includes('length') === true ? { receiver: read.target, point: target } : undefined;
}
