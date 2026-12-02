import {
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix, framedKeyNames, framedMemberNames } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { TYPED_ARRAY_CONSTRUCTORS } from './native-constructor-ancestors.ts';
import { reflectedRead } from './render-intl-reflections.ts';

const REFLECT = new Set(['Reflect']);
const BIGINT_ARRAYS = new Set(['BigInt64Array', 'BigUint64Array']);
const TYPED_ARRAY_FIELDS = new Set(['byteLength', 'byteOffset', 'length']);
const TYPED_ARRAY_BUFFER = new Set(['buffer']);

/** A native typed-array numeric getter retains the Number prototype of its result. */
export function nativeTypedArrayLengthValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativeNumericGetterSelection(value, TYPED_ARRAY_FIELDS);
  if (selected === undefined || !nativeTypedArray(selected.receiver, selected.point)) return false;
  return (
    selected.explicitReceiver === undefined ||
    nativeTypedArray(selected.explicitReceiver, selected.point)
  );
}

/** A fresh native typed array with primitive inputs owns an ArrayBuffer. */
export function nativeTypedArrayBufferValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativeNumericGetterSelection(value, TYPED_ARRAY_BUFFER);
  if (selected === undefined || !nativeTypedArray(selected.receiver, selected.point)) return false;
  return (
    selected.explicitReceiver === undefined ||
    nativeTypedArray(selected.explicitReceiver, selected.point)
  );
}

/** Indexed native typed-array elements retain their Number or BigInt holder when present. */
export function nativeTypedArrayElementHolders(expression: Expression): readonly string[] {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return [];
  const selected = nativeTypedArrayElementSelection(value);
  if (selected === undefined || !nativeTypedArray(selected.receiver, selected.point)) return [];
  const source = framedQuietSource(selected.receiver, undefined, selected.point.end);
  if (source === undefined || !isNewExpression(source)) return [];
  return [framedNativeConstructor(source.expression, BIGINT_ARRAYS) ? 'BigInt' : 'Number'];
}

/** A direct or native reflected finite nonnegative integer key keeps the original target. */
function nativeTypedArrayElementSelection(value: Expression):
  | {
      readonly receiver: Expression;
      readonly point: Expression;
    }
  | undefined {
  const target = unwrapped(value);
  if (isElementAccessExpression(target))
    return framedMemberNames(target)?.some((key) => typedArrayIndex(key)) === true
      ? { receiver: target.expression, point: target }
      : undefined;
  if (!isCallExpression(target)) return undefined;
  const read = reflectedRead(target);
  if (read?.key === undefined || !unchangedNativeBind(target.expression, target, REFLECT))
    return undefined;
  if (framedKeyNames(read.key)?.some((key) => typedArrayIndex(key)) !== true) return undefined;
  return {
    receiver: read.target,
    point: target,
  };
}

/** Canonical nonnegative integer keys may select a native typed-array element. */
function typedArrayIndex(key: string): boolean {
  const value = Number(key);
  return Number.isSafeInteger(value) && value >= 0 && String(value) === key;
}

/** Direct and reflected numeric getter frames retain target, point and optional receiver. */
export function nativeNumericGetterSelection(
  value: Expression,
  fields: ReadonlySet<string>,
):
  | {
      readonly receiver: Expression;
      readonly point: Expression;
      readonly explicitReceiver?: Expression;
    }
  | undefined {
  const target = unwrapped(value);
  if (isPropertyAccessExpression(target) || isElementAccessExpression(target))
    return fields.has(frameMemberName(target) ?? '')
      ? { receiver: target.expression, point: target }
      : undefined;
  if (!isCallExpression(target)) return undefined;
  const read = reflectedRead(target);
  if (read?.key === undefined || !unchangedNativeBind(target.expression, target, REFLECT))
    return undefined;
  const keys = framedKeyNames(read.key);
  if (keys?.some((key) => fields.has(key)) !== true) return undefined;
  return {
    receiver: read.target,
    point: target,
    ...(read.receiver !== undefined && { explicitReceiver: read.receiver }),
  };
}

/** An unexposed native typed-array construction keeps its inherited getter identity. */
export function nativeTypedArray(
  receiver: Expression,
  point: Expression,
  quietRead?: (name: Identifier) => boolean,
): boolean {
  const source = framedQuietSource(receiver, undefined, point.end);
  if (source === undefined || !isNewExpression(source)) return false;
  if (!framedNativeConstructor(source.expression, TYPED_ARRAY_CONSTRUCTORS)) return false;
  if (!unchangedNativeBind(source.expression, point, TYPED_ARRAY_CONSTRUCTORS, quietRead))
    return false;
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  return (
    !prefix.unknown &&
    prefix.alternatives === undefined &&
    prefix.values.every(framedQuietPrimitive)
  );
}
