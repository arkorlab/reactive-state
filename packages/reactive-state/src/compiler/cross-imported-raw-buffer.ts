import {
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  type Identifier,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { declaredName } from './cross-declarations.ts';
import { exportedValue } from './cross-exports.ts';
import { originsOf } from './cross-write-origins.ts';
import type { WriteReading } from './cross-write-types.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { definiteBefore } from './framed-map-order.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor, framedSourceValues } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { receiverSources } from './receiver-sources.ts';
import { isScript } from './typescript.ts';
import { useOf } from './uses.ts';
import { heldByValue } from './write-origins.ts';

const VIEWS = new Set([
  'BigInt64Array',
  'BigUint64Array',
  'DataView',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'Int8Array',
  'Int16Array',
  'Int32Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Uint16Array',
  'Uint32Array',
]);
const BUFFERS = new Set(['ArrayBuffer', 'SharedArrayBuffer']);
const ARRAY_METHODS = new Set(['copyWithin', 'fill', 'reverse', 'set', 'sort']);
const DATA_METHODS = new Set([
  'setBigInt64',
  'setBigUint64',
  'setFloat16',
  'setFloat32',
  'setFloat64',
  'setInt8',
  'setInt16',
  'setInt32',
  'setUint8',
  'setUint16',
  'setUint32',
]);

/** A native view over an imported raw backing buffer writes its original module storage. */
export function importedRawBufferWrites(
  node: Node,
  written: Node | undefined,
  reading: WriteReading,
): readonly Expression[] {
  if (!isExpression(node)) return [];
  const receiver = writeReceiver(node, written);
  if (receiver === undefined) return [];
  const method = isCallExpression(node) ? frameMemberName(unwrapped(node.expression)) : undefined;
  const value = framedQuietSource(receiver, (use) => independentWrite(use, method, node), node.end);
  if (
    value === undefined ||
    !isNewExpression(value) ||
    !framedNativeConstructor(value.expression, VIEWS)
  )
    return [];
  const path = nativeCallableSource(value.expression).path;
  const root = path?.[0];
  if (root === undefined || !unchangedNativeBind(value.expression, node, new Set([root])))
    return [];
  if (!nativeViewMethod(node, root)) return [];
  const prefix = framedArgumentPrefix(value, value.arguments ?? [], 1);
  const input = prefix.values[0];
  if (input === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return [];
  return importedRawBuffer(input, reading) ? [input] : [];
}

/** An assignment to another slot leaves the selected operation available. A conditional
 * replacement can also leave the original method in place. */
function independentWrite(use: Identifier, name: string | undefined, read: Node): boolean {
  const member = useOf(use).parent;
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const assign = useOf(member).parent;
  if (
    !isBinaryExpression(assign) ||
    unwrapped(assign.left) !== member ||
    assign.operatorToken.kind !== SyntaxKind.EqualsToken
  )
    return false;
  const key = frameMemberName(member);
  if (key === undefined || key === '__proto__') return false;
  return key !== name || !definiteBefore(assign, read, executionOwner(read));
}

/** A mutating method or an indexed assignment retains its original view receiver. */
function writeReceiver(node: Node, written: Node | undefined): Expression | undefined {
  if (isCallExpression(node)) {
    const method = unwrapped(node.expression);
    return isPropertyAccessExpression(method) || isElementAccessExpression(method)
      ? method.expression
      : undefined;
  }
  if (
    written === undefined ||
    (!isBinaryExpression(node) &&
      !isPrefixUnaryExpression(node) &&
      !isPostfixUnaryExpression(node)) ||
    !isExpression(written)
  )
    return undefined;
  const target = unwrapped(written);
  if (!isElementAccessExpression(target)) return undefined;
  const key = frameMemberName(target);
  return key === undefined || /^(?:0|[1-9]\d*)$/u.test(key) ? target.expression : undefined;
}

/** DataView has setter methods, not indexed storage; typed arrays use their native mutators. */
function nativeViewMethod(node: Node, root: string): boolean {
  if (!isCallExpression(node)) return root !== 'DataView';
  const method = unwrapped(node.expression);
  const name = frameMemberName(method);
  return name !== undefined && (root === 'DataView' ? DATA_METHODS : ARRAY_METHODS).has(name);
}

/** Resolve original imported selections, including expression-valued default exports. */
function importedRawBuffer(input: Expression, reading: WriteReading): boolean {
  const from = input.getSourceFile().fileName;
  return heldByValue(input, []).some(({ imported, path }) => {
    const file = reading.targetOf(imported.specifier, from);
    if (file === undefined) return false;
    const origins = originsOf(file, imported.name, { reading, seen: new Set() }, path) ?? [];
    return origins.some((origin) => {
      if (!isScript(origin.holder)) return false;
      const source = reading.parse(origin.holder);
      const value = declaredName(source, origin.name) ?? exportedValue(source, origin.name);
      return (
        value !== undefined &&
        receiverSources(value, origin.path)
          .filter(isExpression)
          .some((candidate) => possibleBuffer(candidate))
      );
    });
  });
}

/** Written `.buffer` selections and native buffer allocations can provide shared storage. */
function possibleBuffer(input: Expression): boolean {
  const pending = [input];
  const seen = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (
      (isPropertyAccessExpression(value) || isElementAccessExpression(value)) &&
      frameMemberName(value) === 'buffer'
    )
      return true;
    if (isNewExpression(value) && framedNativeConstructor(value.expression, BUFFERS)) return true;
    pending.push(...(framedSourceValues(value) ?? []));
    if (isIdentifier(value)) {
      const initial = initializerOf(value);
      if (initial !== undefined) pending.push(initial);
    }
  }
  return false;
}
