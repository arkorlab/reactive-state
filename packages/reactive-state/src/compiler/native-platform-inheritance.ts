import { type NewExpression, isObjectLiteralExpression } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { literalInheritsObject } from './native-literal-prototype.ts';

/** Native namespace objects and primitive constants are not callable global values. */
const NON_CALLABLE: ReadonlySet<string> = new Set([
  'Atomics',
  'console',
  'Infinity',
  'Intl',
  'JSON',
  'Math',
  'NaN',
  'Reflect',
  'WebAssembly',
]);

/** Native namespaces with Object.prototype as their immediate prototype. */
const OBJECT_PROTOTYPE_NAMESPACES: ReadonlySet<string> = new Set([
  'Atomics',
  'Intl',
  'JSON',
  'Math',
  'Reflect',
  'WebAssembly',
]);

export function nativeObjectPrototypeNamespace(name: string): boolean {
  return OBJECT_PROTOTYPE_NAMESPACES.has(name);
}

/** These native constructors can return an instance inheriting Object.prototype. */
const INSTANCES: ReadonlySet<string> = new Set([
  'AbortController',
  'AggregateError',
  'Array',
  'ArrayBuffer',
  'BigInt64Array',
  'BigUint64Array',
  'Blob',
  'Boolean',
  'ByteLengthQueuingStrategy',
  'CompressionStream',
  'CountQueuingStrategy',
  'DataView',
  'Date',
  'DecompressionStream',
  'DOMException',
  'Error',
  'EvalError',
  'Event',
  'EventTarget',
  'File',
  'FinalizationRegistry',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'FormData',
  'Function',
  'Headers',
  'Int8Array',
  'Int16Array',
  'Int32Array',
  'Map',
  'Number',
  'Object',
  'Promise',
  'Proxy',
  'RangeError',
  'ReadableStream',
  'ReferenceError',
  'RegExp',
  'Request',
  'Response',
  'Set',
  'SharedArrayBuffer',
  'String',
  'SyntaxError',
  'TextDecoder',
  'TextDecoderStream',
  'TextEncoder',
  'TextEncoderStream',
  'TransformStream',
  'TypeError',
  'Uint8Array',
  'Uint8ClampedArray',
  'Uint16Array',
  'Uint32Array',
  'URIError',
  'URL',
  'URLSearchParams',
  'WeakMap',
  'WeakRef',
  'WeakSet',
  'WritableStream',
]);

/** Native callable globals inherit Function.prototype, including transitive constructor chains. */
export function nativeCallableInheritsFunction(name: string): boolean {
  return (BUILT_INS.has(name) || PLATFORM_ALIKE.has(name)) && !NON_CALLABLE.has(name);
}

/** Source-known direct native constructions preserve a possible instance holder. */
export function nativeInstanceConstructor(name: string): boolean {
  return INSTANCES.has(name);
}

/** A fresh null-prototype argument stays null through Object and a proxy with an empty handler. */
export function nullPrototypeInstance(value: NewExpression, name: string): boolean {
  if (name !== 'Object' && name !== 'Proxy') return false;
  const source = value.arguments?.[0];
  if (source === undefined) return false;
  const target = unwrapped(source);
  if (!isObjectLiteralExpression(target) || literalInheritsObject(target)) return false;
  if (name === 'Object') return true;
  const handler = value.arguments?.[1];
  if (handler === undefined) return false;
  const own = unwrapped(handler);
  return isObjectLiteralExpression(own) && own.properties.length === 0;
}
