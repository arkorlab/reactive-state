import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
  isRegularExpressionLiteral,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix, framedKeyNames } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { reflectedRead } from './render-intl-reflections.ts';

/** Only native RegExp source and flags return primitive strings. */
export const REGEXP_STRING_FIELDS: ReadonlySet<string> = new Set(['flags', 'source']);
const REGEXP = new Set(['RegExp']);
const REFLECT = new Set(['Reflect']);

/** A selected original native RegExp string getter retains String and Object prototype reads. */
export function nativeRegExpStringValue(expression: Expression): boolean {
  return nativeRegExpPropertyKeys(expression, REGEXP_STRING_FIELDS) !== undefined;
}

/** The original getter and any explicit receiver must both have the native RegExp brand. */
export function nativeRegExpPropertyKeys(
  expression: Expression,
  fields: ReadonlySet<string>,
): readonly string[] | undefined {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return undefined;
  const selected = regexpGetterSelection(value);
  if (
    selected === undefined ||
    selected.keys.some((key) => !fields.has(key)) ||
    !nativeRegExpInstance(selected.receiver, selected.point)
  )
    return undefined;
  if (
    selected.explicitReceiver !== undefined &&
    !nativeRegExpInstance(selected.explicitReceiver, selected.point)
  )
    return undefined;
  return selected.keys;
}

/** Original direct and reflected member frames retain their own key and optional receiver. */
export function regexpGetterSelection(value: Expression):
  | {
      readonly receiver: Expression;
      readonly keys: readonly string[];
      readonly point: Expression;
      readonly explicitReceiver?: Expression;
    }
  | undefined {
  const target = unwrapped(value);
  if (isElementAccessExpression(target)) {
    const keys = framedKeyNames(target.argumentExpression);
    return keys === undefined ? undefined : { receiver: target.expression, keys, point: target };
  }
  if (isPropertyAccessExpression(target)) {
    const name = frameMemberName(target);
    return name === undefined
      ? undefined
      : { receiver: target.expression, keys: [name], point: target };
  }
  if (!isCallExpression(target)) return undefined;
  const read = reflectedRead(target);
  if (read?.key === undefined || !unchangedNativeBind(target.expression, target, REFLECT))
    return undefined;
  const keys = framedKeyNames(read.key);
  return keys === undefined
    ? undefined
    : {
        receiver: read.target,
        keys,
        point: target,
        ...(read.receiver !== undefined && { explicitReceiver: read.receiver }),
      };
}

/** A fresh native RegExp and unexposed whole aliases keep their original accessor identity. */
export function nativeRegExpInstance(receiver: Expression, point: Expression): boolean {
  const source = framedQuietSource(receiver, undefined, point.end);
  if (source === undefined) return false;
  if (isRegularExpressionLiteral(source)) return unchangedNativeBind(receiver, point, REGEXP);
  if (!isNewExpression(source) || !framedNativeConstructor(source.expression, REGEXP)) return false;
  if (!unchangedNativeBind(source.expression, point, REGEXP)) return false;
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  return (
    !prefix.unknown &&
    prefix.alternatives === undefined &&
    prefix.values.every(framedQuietPrimitive)
  );
}
