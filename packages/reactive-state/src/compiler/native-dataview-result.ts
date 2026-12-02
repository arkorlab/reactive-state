import {
  type CallExpression,
  type Expression,
  type Identifier,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { originalNativeReads } from './framed-native-reads.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeBufferBrand } from './native-buffer-number.ts';

const NUMBER_READS = new Set([
  'getFloat16',
  'getFloat32',
  'getFloat64',
  'getInt8',
  'getInt16',
  'getInt32',
  'getUint8',
  'getUint16',
  'getUint32',
]);
const BIGINT_READS = new Set(['getBigInt64', 'getBigUint64']);
const DATAVIEW = new Set([
  'DataView',
  ...[...NUMBER_READS, ...BIGINT_READS].map((name) => `DataView.prototype.${name}`),
]);
const REFLECT = new Set(['Reflect']);

/** Proven native DataView read methods retain their Number or BigInt result holder. */
export function nativeDataViewPrimitiveHolders(call: CallExpression): readonly string[] {
  const frame = dataViewFrame(call);
  if (frame === undefined) return [];
  const reads = originalNativeReads(frame.receiver, call, frame.borrowed);
  const quietRead = (name: Identifier): boolean => reads.has(name);
  if (!nativeDataView(frame.receiver, call, quietRead)) return [];
  if (!unchangedMethod(call, frame.borrowed, quietRead)) return [];
  return [NUMBER_READS.has(frame.name) ? 'Number' : 'BigInt'];
}

/** Original direct and borrowed read frames keep the native callable and receiver. */
function dataViewFrame(
  call: CallExpression,
):
  | { readonly name: string; readonly receiver: Expression; readonly borrowed: boolean }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.slice(0, -1).join('.') === 'DataView.prototype') {
    const name = borrowed.path.at(-1);
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    return given !== undefined && readMethod(name)
      ? { name, receiver: borrowed.receiver, borrowed: true }
      : undefined;
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const name = frameMemberName(callee);
  return readMethod(name) ? { name, receiver: callee.expression, borrowed: false } : undefined;
}

/** Only the finite native numeric read methods establish a primitive result kind. */
function readMethod(name: string | undefined): name is string {
  return name !== undefined && (NUMBER_READS.has(name) || BIGINT_READS.has(name));
}

/** Quiet native backing storage and unexposed DataView aliases retain their original brand. */
function nativeDataView(
  receiver: Expression,
  point: Expression,
  quietRead: (name: Identifier) => boolean,
): boolean {
  const source = framedQuietSource(receiver, undefined, point.end);
  if (source === undefined || !isNewExpression(source)) return false;
  if (!framedNativeConstructor(source.expression, DATAVIEW)) return false;
  if (!unchangedNativeBind(source.expression, point, DATAVIEW, quietRead)) return false;
  const prefix = framedArgumentPrefix(source, source.arguments ?? [], Infinity);
  if (prefix.unknown || prefix.alternatives !== undefined) return false;
  const [buffer, ...offsets] = prefix.values;
  return (
    buffer !== undefined &&
    nativeBufferBrand(buffer, source) !== undefined &&
    offsets.every(framedQuietPrimitive)
  );
}

/** Reflected borrowing proves both the original native read method and Reflect owner. */
function unchangedMethod(
  call: CallExpression,
  borrowed: boolean,
  quietRead: (name: Identifier) => boolean,
): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, DATAVIEW, quietRead);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, DATAVIEW, quietRead) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, DATAVIEW, quietRead)
  );
}
