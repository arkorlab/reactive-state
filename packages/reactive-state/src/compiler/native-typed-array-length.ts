import { type Expression, type Identifier, isNewExpression } from 'typescript/ast';

import { arrayIntegerBound } from './framed-array-index.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { TYPED_ARRAY_CONSTRUCTORS } from './native-constructor-ancestors.ts';
import { nativePropertySelection } from './native-property-selection.ts';

const NUMERIC_INDICES = { has: typedArrayIndex };
const PROTOTYPE_READS = new Set(['Object.getPrototypeOf', 'Reflect.getPrototypeOf']);
const BIGINT_ARRAYS = new Set(['BigInt64Array', 'BigUint64Array']);
const TYPED_ARRAY_FIELDS = new Set(['byteLength', 'byteOffset', 'length']);
const TYPED_ARRAY_BUFFER = new Set(['buffer']);

/** A native typed-array numeric getter retains the Number prototype of its result. */
export function nativeTypedArrayLengthValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativePropertySelection(value, TYPED_ARRAY_FIELDS);
  if (
    selected === undefined ||
    !nativeTypedArray(selected.receiver, selected.point) ||
    !unchangedNativeBind(selected.receiver, selected.point, PROTOTYPE_READS, { members: true })
  )
    return false;
  return (
    selected.explicitReceiver === undefined ||
    nativeTypedArray(selected.explicitReceiver, selected.point)
  );
}

/** A fresh native typed array with primitive inputs owns an ArrayBuffer. */
export function nativeTypedArrayBufferValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativePropertySelection(value, TYPED_ARRAY_BUFFER);
  if (
    selected === undefined ||
    !nativeTypedArray(selected.receiver, selected.point) ||
    !unchangedNativeBind(selected.receiver, selected.point, PROTOTYPE_READS, { members: true })
  )
    return false;
  return (
    selected.explicitReceiver === undefined ||
    nativeTypedArray(selected.explicitReceiver, selected.point)
  );
}

/** Indexed native typed-array elements retain their Number or BigInt holder when present. */
export function nativeTypedArrayElementHolders(expression: Expression): readonly string[] {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return [];
  const selected = nativePropertySelection(value, NUMERIC_INDICES);
  if (selected === undefined || !nativeTypedArray(selected.receiver, selected.point)) return [];
  const source = framedQuietSource(selected.receiver, undefined, selected.point.end);
  if (source === undefined || !isNewExpression(source)) return [];
  const argumentsRead = framedArgumentPrefix(source, source.arguments ?? [], 1);
  if (argumentsRead.unknown || argumentsRead.alternatives !== undefined) return [];
  const length = arrayIntegerBound(argumentsRead.values[0], 0);
  if (length === undefined || selected.keys.some((key) => Number(key) >= length)) return [];
  return [framedNativeConstructor(source.expression, BIGINT_ARRAYS) ? 'BigInt' : 'Number'];
}

/** Canonical nonnegative integer keys may select a native typed-array element. */
function typedArrayIndex(key: string): boolean {
  const value = Number(key);
  return Number.isSafeInteger(value) && value >= 0 && String(value) === key;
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
