import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix, framedKeyNames } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { reflectedRead } from './render-intl-reflections.ts';

/** These standard URL accessors return primitive strings, unlike searchParams. */
const URL_STRING_FIELDS: ReadonlySet<string> = new Set([
  'hash',
  'host',
  'hostname',
  'href',
  'origin',
  'password',
  'pathname',
  'port',
  'protocol',
  'search',
  'username',
]);
const URLS = new Set(['URL']);
const REFLECT = new Set(['Reflect']);

/** A selected original native URL string getter retains String and Object prototype reads. */
export function nativeUrlStringValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = urlGetterSelection(value);
  if (selected?.keys.some((key) => URL_STRING_FIELDS.has(key)) !== true) return false;
  if (!nativeUrlInstance(selected.receiver, selected.point)) return false;
  if (
    selected.explicitReceiver !== undefined &&
    !nativeUrlInstance(selected.explicitReceiver, selected.point)
  )
    return false;
  return true;
}

/** Original direct and reflected member frames retain their own key and optional receiver. */
function urlGetterSelection(value: Expression):
  | {
      readonly receiver: Expression;
      readonly keys: readonly string[];
      readonly point: Expression;
      readonly explicitReceiver?: Expression;
    }
  | undefined {
  const target = unwrapped(value);
  if (isPropertyAccessExpression(target) || isElementAccessExpression(target)) {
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

/** A fresh native URL and unexposed whole aliases keep their original accessor identity. */
function nativeUrlInstance(receiver: Expression, point: Expression): boolean {
  const source = framedQuietSource(receiver, undefined, point.end);
  if (source === undefined || !isNewExpression(source)) return false;
  if (!framedNativeConstructor(source.expression, URLS)) return false;
  if (!unchangedNativeBind(source.expression, point, URLS)) return false;
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  return (
    !prefix.unknown &&
    prefix.alternatives === undefined &&
    prefix.values.every(framedQuietPrimitive)
  );
}
