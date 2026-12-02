/** Standard error constructors inherit static members of Error. */
const ERROR_SUBCLASSES: ReadonlySet<string> = new Set([
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);

/** Each standard error subclass also inherits static properties of Error itself. */
export function inheritedErrorConstructor(name: string): boolean {
  return ERROR_SUBCLASSES.has(name);
}

/** Native Error instances also include DOMException on supported runtimes. */
export function inheritedErrorInstance(name: string): boolean {
  return name === 'DOMException' || inheritedErrorConstructor(name);
}

/** Standard typed-array constructors share one unnamed intrinsic constructor parent. */
export const TYPED_ARRAY_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'BigInt64Array',
  'BigUint64Array',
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

export const TYPED_ARRAY_CONSTRUCTOR = '%TypedArray%';
export const TYPED_ARRAY_PROTOTYPE = '%TypedArray%.prototype';

/** Constructor static reads can observe their shared native parent. */
export function inheritedTypedArrayConstructor(name: string): boolean {
  return TYPED_ARRAY_CONSTRUCTORS.has(name);
}
