import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeCallableSource } from './native-out-writes.ts';

/** These source-known native prototypes have Object.prototype as their immediate parent. */
const OBJECT_PARENTS = new Set([
  'AbortController',
  'Array',
  'ArrayBuffer',
  'BigInt',
  'Blob',
  'Boolean',
  'ByteLengthQueuingStrategy',
  'CountQueuingStrategy',
  'DataView',
  'Date',
  'Error',
  'Event',
  'EventTarget',
  'FinalizationRegistry',
  'FormData',
  'Function',
  'Headers',
  'Map',
  'Number',
  'Promise',
  'ReadableStream',
  'RegExp',
  'Set',
  'SharedArrayBuffer',
  'String',
  'Symbol',
  'TextDecoder',
  'TextEncoder',
  'TransformStream',
  'URL',
  'URLSearchParams',
  'WeakMap',
  'WeakRef',
  'WeakSet',
  'WritableStream',
]);

/** These prototypes have Object.prototype as a possible parent across supported runtimes. */
const POSSIBLE_OBJECT_PARENTS = new Set([
  'CompressionStream',
  'DecompressionStream',
  'Request',
  'Response',
  'TextDecoderStream',
  'TextEncoderStream',
]);

/** An unchanged native prototype can retain its possible Object parent. */
export function nativePrototypeObjectParent(
  value: Expression | undefined,
  original: Expression,
  call: CallExpression,
): boolean {
  if (value === undefined) return false;
  const target = unwrapped(value);
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return false;
  if (frameMemberName(target) !== 'prototype') return false;
  const path = nativeCallableSource(target).path;
  const name = path?.length === 2 ? path[0] : undefined;
  if (name === undefined || (!OBJECT_PARENTS.has(name) && !POSSIBLE_OBJECT_PARENTS.has(name)))
    return false;
  const constructors = new Set([name]);
  const identities = new Set([`${name}.prototype`, name]);
  const quiet = new Set([
    ...identities,
    'Object',
    'Object.getPrototypeOf',
    'Reflect',
    'Reflect.getPrototypeOf',
  ]);
  return (
    framedNativeConstructor(target.expression, constructors) &&
    unchangedNativeBind(target.expression, call, identities) &&
    call.arguments.every(
      (argument) => argument === original || framedQuietInputs([argument], quiet),
    )
  );
}
