import {
  type Expression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isStringLiteral,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeNumericGetterSelection } from './native-typed-array-length.ts';

const BUFFER_BRANDS = new Set(['ArrayBuffer', 'SharedArrayBuffer']);
const NUMBER_FIELDS = new Set(['byteLength', 'maxByteLength']);

/** Proven native backing-buffer length getters return Number on their original receiver. */
export function nativeBufferNumberValue(expression: Expression): boolean {
  const value = framedQuietSource(expression, undefined, expression.end);
  if (value === undefined) return false;
  const selected = nativeNumericGetterSelection(value, NUMBER_FIELDS);
  if (selected === undefined) return false;
  const brand = nativeBufferBrand(selected.receiver, selected.point);
  if (brand === undefined) return false;
  return (
    selected.explicitReceiver === undefined ||
    nativeBufferBrand(selected.explicitReceiver, selected.point) === brand
  );
}

/** An unexposed native construction keeps its getter and converted input identities. */
export function nativeBufferBrand(receiver: Expression, point: Expression): string | undefined {
  const source = framedQuietSource(receiver, undefined, point.end);
  if (source === undefined || !isNewExpression(source)) return undefined;
  if (!unchangedNativeBind(source.expression, point, BUFFER_BRANDS)) return undefined;
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  if (prefix.unknown || prefix.alternatives !== undefined) return undefined;
  if (
    prefix.values.some(
      (value, index) => !(framedQuietPrimitive(value) || (index === 1 && quietOptions(value))),
    )
  )
    return undefined;
  for (const brand of BUFFER_BRANDS)
    if (framedNativeConstructor(source.expression, new Set([brand]))) return brand;
  return undefined;
}

/** Written plain options keep the consumed maxByteLength as a quiet own primitive value. */
function quietOptions(expression: Expression): boolean {
  const value = unwrapped(expression);
  if (!isObjectLiteralExpression(value)) return false;
  let maximum = false;
  for (const property of value.properties) {
    if (!isPropertyAssignment(property)) return false;
    const name = property.name;
    if (!isIdentifier(name) && !isStringLiteral(name)) return false;
    if (name.text === '__proto__' || !framedQuietPrimitive(property.initializer)) return false;
    if (name.text === 'maxByteLength') maximum = true;
  }
  return maximum;
}
