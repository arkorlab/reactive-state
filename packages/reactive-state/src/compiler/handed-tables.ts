/**
 * The language's functions and methods that run a function the code hands them, by what they hand
 * it (`handed-invocations.ts`, `lent-values.ts`, `handed-this.ts`): the elements of what they are
 * handed first or are called of, what `reduce` starts from, and a value for its `this`.
 */

/**
 * The `from` of each of the language's typed arrays, which hands its callback, handed second, each
 * element of what it is handed first, and the third for its `this`, as `Array.from` does.
 */
const TYPED_FROM: readonly string[] = [
  'BigInt64Array',
  'BigUint64Array',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'Int16Array',
  'Int32Array',
  'Int8Array',
  'Uint16Array',
  'Uint32Array',
  'Uint8Array',
  'Uint8ClampedArray',
].map((name) => `${name}.from`);

/** `Array.from`, `Array.fromAsync` and a typed array's `from` (`TYPED_FROM`). */
const FROM: readonly string[] = ['Array.from', 'Array.fromAsync', ...TYPED_FROM];

/**
 * The language's functions that hand the callback they are handed second the elements of what they
 * are handed first: `Array.from(targets, mark)`, a typed array's `from` (`TYPED_FROM`),
 * `Map.groupBy(targets, (each) => …)` — and `JSON.stringify(target, replacer)`, what it serializes,
 * the value itself among it, and what the replacer answers in turn.
 */
export const CALLING: ReadonlySet<string> = new Set([
  ...FROM,
  'JSON.stringify',
  'Map.groupBy',
  'Object.groupBy',
]);

/** The language's methods that hand a function the elements of what they are called of. */
export const HANDING: ReadonlySet<string> = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'map',
  'reduce',
  'reduceRight',
  'some',
  'sort',
  'toSorted',
]);

/** The language's methods whose callback is handed what they start from beside the elements. */
export const REDUCING: ReadonlySet<string> = new Set(['reduce', 'reduceRight']);

/**
 * The language's methods that run the callback they are handed first with what they are handed
 * after it for its `this`: `items.forEach(function () { … }, that)`.
 */
export const THIS_AFTER: ReadonlySet<string> = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'map',
  'some',
]);

/** The language's functions that run their callback, handed second, with the third for its `this`. */
export const THIS_THIRD: ReadonlySet<string> = new Set(FROM);

/**
 * The language's functions that run the function they are handed first with what they are handed
 * from a place on: `Promise.try(run, …)` after it, a timer after the delay,
 * `setTimeout(run, 0, …)`.
 */
export const RUNNING: ReadonlyMap<string, number> = new Map([
  ['Promise.try', 1],
  ['setImmediate', 1],
  ['setInterval', 2],
  ['setTimeout', 2],
]);

/**
 * The language's methods, and a library's of the platform's kind, that register a listener they are
 * handed second, which they hand what any code dispatches, emits or registers later:
 * `target.addEventListener(type, listener)`, `emitter.on(name, listener)`.
 */
export const LISTENING: ReadonlySet<string> = new Set([
  'addEventListener',
  'addListener',
  'on',
  'once',
  'prependListener',
  'prependOnceListener',
]);

/**
 * The language's methods, and a library's of their kind, that hand the listeners registered with
 * `LISTENING` what they are handed from a place on: `target.dispatchEvent(event)`,
 * `emitter.emit(name, …values)`.
 */
export const BROADCASTING: ReadonlyMap<string, number> = new Map([
  ['dispatchEvent', 0],
  ['emit', 1],
]);

/**
 * The language's methods that hand the function they are handed second what they are handed first:
 * a `DisposableStack`'s `adopt` its cleanup, what it adopts, as the stack is disposed of; a map's
 * `getOrInsertComputed` its callback, the key it holds nothing of.
 */
export const HANDING_FIRST: ReadonlySet<string> = new Set(['adopt', 'getOrInsertComputed']);

/** The methods of a set that ask what they are handed first, a set-like, of its elements: by its `has`. */
export const SET_ASKING: ReadonlySet<string> = new Set([
  'difference',
  'intersection',
  'isDisjointFrom',
  'isSubsetOf',
  'isSupersetOf',
  'symmetricDifference',
  'union',
]);

/**
 * The place of what a function is handed for its `this`, as though at a place of its own: what a
 * method of the language's hands a function it is given by name (`lentOf`, `handed-invocations.ts`).
 */
export const SELF = -2;
