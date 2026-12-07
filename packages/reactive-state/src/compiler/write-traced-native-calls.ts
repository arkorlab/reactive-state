import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isOmittedExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  type Node,
  type SpreadElement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedCallsOf } from './cross-calls.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { branchArms } from './write-branch-arms.ts';

/** The source values a given origin reader can follow. */
export type LeafValues = (value: Expression) => readonly Expression[];

interface ArrayLeaves {
  readonly relayed: LeafValues;
  readonly own: LeafValues;
}

interface TraceContext {
  readonly leaves: ArrayLeaves;
  readonly seen: ReadonlySet<Node>;
}

const TRACE_DEPTH = 32;
const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const PROMISE_FACTORIES: ReadonlySet<string> = new Set([
  'Promise.all',
  'Promise.allSettled',
  'Promise.any',
  'Promise.race',
  'Promise.reject',
  'Promise.resolve',
]);
const PROMISE_CONTINUATIONS: ReadonlySet<string> = new Set(['catch', 'finally', 'then']);
const ARRAY_CONSTRUCTORS: ReadonlySet<string> = new Set(['Array']);
const ARRAY_COPY_METHODS: ReadonlySet<string> = new Set([
  'concat',
  'filter',
  'slice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'with',
]);
const ARRAY_OWN_COPY_METHODS: ReadonlySet<string> = new Set(['copyWithin', 'flat', 'splice']);
const ARRAY_ELEMENT_METHODS: ReadonlySet<string> = new Set([
  'at',
  'find',
  'findLast',
  'pop',
  'shift',
]);
const ARRAY_CALLBACK_METHODS: ReadonlySet<string> = new Set([
  'flatMap',
  'map',
  'reduce',
  'reduceRight',
]);
const ARRAY_PRIMITIVE_METHODS: ReadonlySet<string> = new Set([
  'every',
  'findIndex',
  'findLastIndex',
  'includes',
  'indexOf',
  'join',
  'lastIndexOf',
  'push',
  'some',
  'toLocaleString',
  'toString',
  'unshift',
]);
const MAP_CONSTRUCTORS: ReadonlySet<string> = new Set(['Map', 'WeakMap']);
const MAP_PRIMITIVE_METHODS: ReadonlySet<string> = new Set(['delete', 'has']);
const SET_CONSTRUCTORS: ReadonlySet<string> = new Set(['Set']);
const SET_VALUE_METHODS: ReadonlySet<string> = new Set(['add', 'entries', 'keys', 'values']);
const SET_PRIMITIVE_METHODS: ReadonlySet<string> = new Set([
  'delete',
  'has',
  'isDisjointFrom',
  'isSubsetOf',
  'isSupersetOf',
]);
const PRIMITIVE_METHODS: ReadonlySet<string> = new Set([
  'at',
  'charAt',
  'charCodeAt',
  'codePointAt',
  'concat',
  'endsWith',
  'includes',
  'indexOf',
  'isWellFormed',
  'lastIndexOf',
  'localeCompare',
  'normalize',
  'padEnd',
  'padStart',
  'repeat',
  'slice',
  'startsWith',
  'substring',
  'toExponential',
  'toFixed',
  'toLocaleLowerCase',
  'toLocaleString',
  'toLocaleUpperCase',
  'toLowerCase',
  'toPrecision',
  'toString',
  'toUpperCase',
  'toWellFormed',
  'trim',
  'trimEnd',
  'trimStart',
  'valueOf',
]);

/** Whether every leaf of `value` satisfies `check` without repeating an ancestor node. */
function everyLeaf(
  value: Expression,
  seen: ReadonlySet<Node>,
  leaves: LeafValues,
  check: (at: Expression, next: ReadonlySet<Node>) => boolean,
): boolean {
  const found = leaves(value);
  return (
    found.length > 0 &&
    found.every((leaf) => !seen.has(leaf) && check(leaf, new Set([...seen, leaf])))
  );
}

/** Whether `at` is a literal or template primitive value. */
function primitiveLeaf(at: Expression): boolean {
  return (
    isStringLiteral(at) ||
    isNumericLiteral(at) ||
    isNoSubstitutionTemplateLiteral(at) ||
    isTemplateExpression(at) ||
    at.kind === SyntaxKind.BigIntLiteral ||
    at.kind === SyntaxKind.TrueKeyword ||
    at.kind === SyntaxKind.FalseKeyword
  );
}

/** Whether an optional callback argument is omitted, nullish, or resolved by `functionSources`. */
function tracedCallback(argument: Expression | undefined, sourceOnly = false): boolean {
  if (argument === undefined) return true;
  if (isSpreadElement(argument)) return false;
  const at = unwrapped(argument);
  if (at.kind === SyntaxKind.NullKeyword || globalPathOf(at)?.join('.') === 'undefined')
    return true;
  const { functions, imports, opaque } = functionSources(at, [], 'complete');
  if (opaque) return false;
  return sourceOnly
    ? functions.length > 0 && imports.length === 0
    : functions.length > 0 || imports.length > 0;
}

/** Whether `fn` is an `async` non-generator function, which always produces a native Promise. */
export function asyncNonGenerator(fn: Node): boolean {
  const callable = fn as Node & {
    readonly asteriskToken?: Node;
    readonly modifiers?: readonly Node[];
  };
  return (
    callable.asteriskToken === undefined &&
    callable.modifiers?.some((each) => each.kind === SyntaxKind.AsyncKeyword) === true
  );
}

/** Whether `items` contains no spread element. */
function spreadFree(items: readonly Expression[] | undefined): boolean {
  return (items ?? []).every((each) => !isSpreadElement(each));
}

/** Whether a Promise continuation's handler arguments are traced by the fulfillment readers. */
function tracedContinuation(call: CallExpression, method: string): boolean {
  if (!spreadFree(call.arguments)) return false;
  return (
    method === 'finally' || (tracedCallback(call.arguments[0]) && tracedCallback(call.arguments[1]))
  );
}

/** Native containers preserve input origins only where the reader can follow those values. */
function tracedPayload(value: Expression, leaves: LeafValues, seen: ReadonlySet<Node>): boolean {
  if (seen.size >= TRACE_DEPTH) return false;
  const own = { own: leaves, relayed: leaves };
  return everyLeaf(value, seen, leaves, (at, next) => {
    if (isCallExpression(at)) return tracedCallAt(at, own, next);
    if (isArrayLiteralExpression(at)) return tracedElements(at.elements, own, next);
    if (isNewExpression(at) && framedNativeConstructor(at.expression, ARRAY_CONSTRUCTORS))
      return tracedArrayArguments(at.arguments, own, next);
    return true;
  });
}

/** A single settlement value or a written array of settlement inputs keeps its origins. */
function promiseFactoryInputs(
  call: CallExpression,
  global: string,
  leaves: LeafValues,
  seen: ReadonlySet<Node>,
): boolean {
  if (!spreadFree(call.arguments)) return false;
  const [source] = call.arguments;
  if (global === 'Promise.resolve' || global === 'Promise.reject')
    return source === undefined || tracedPayload(source, leaves, seen);
  return source !== undefined && provenArray(source, { own: leaves, relayed: leaves }, seen);
}

/** Known array factories keep only the inputs that can supply a result element. */
function arrayFactoryInputs(
  call: CallExpression,
  global: string | undefined,
  leaves: LeafValues,
  seen: ReadonlySet<Node>,
): boolean | undefined {
  const source = call.arguments[0];
  const own = { own: leaves, relayed: leaves };
  if (global === 'Array' || global === 'Array.of')
    return tracedArrayArguments(call.arguments, own, seen);
  if (global === 'Object.keys') return true;
  if (global === 'Object.entries' || global === 'Object.values')
    return source !== undefined && !isSpreadElement(source) && tracedPayload(source, leaves, seen);
  if (global !== 'Array.from') return undefined;
  return (
    spreadFree(call.arguments) &&
    source !== undefined &&
    provenArray(source, own, seen) &&
    tracedCallback(call.arguments[1], true)
  );
}

/** Whether `at` is a call expression producing a native Promise whose inputs are traced. */
function promiseCallLeaf(at: CallExpression, leaves: LeafValues, seen: ReadonlySet<Node>): boolean {
  const callee = unwrapped(at.expression);
  const global = globalPathOf(callee)?.join('.');
  if (global !== undefined && PROMISE_FACTORIES.has(global))
    return promiseFactoryInputs(at, global, leaves, seen);
  if (global === 'Promise.try') return tracedCallback(at.arguments[0]);
  const { functions, imports, opaque } = functionSources(callee, [], 'complete');
  if (functions.length > 0 || imports.length > 0)
    return !opaque && imports.length === 0 && functions.every((each) => asyncNonGenerator(each));
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const method = frameMemberName(callee);
  return (
    method !== undefined &&
    PROMISE_CONTINUATIONS.has(method) &&
    tracedContinuation(at, method) &&
    provenPromise(callee.expression, leaves, seen)
  );
}

/** Whether `value` is a syntax-proven native Promise whose settlement inputs are traced. */
export function provenPromise(
  value: Expression,
  leaves: LeafValues,
  seen: ReadonlySet<Node>,
): boolean {
  return everyLeaf(value, seen, leaves, (at, next) => {
    if (isNewExpression(at))
      return framedNativeConstructor(at.expression, PROMISES) && tracedCallback(at.arguments?.[0]);
    if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
      return (
        frameMemberName(at) === 'promise' &&
        everyLeaf(at.expression, next, leaves, (record) => {
          return (
            isCallExpression(record) &&
            globalPathOf(unwrapped(record.expression))?.join('.') === 'Promise.withResolvers'
          );
        })
      );
    }
    return isCallExpression(at) && promiseCallLeaf(at, leaves, next);
  });
}

/** Whether `at` is a call expression producing a native Array whose elements are traced. */
function arrayCallLeaf(at: CallExpression, leaves: ArrayLeaves, seen: ReadonlySet<Node>): boolean {
  if (!spreadFree(at.arguments)) return false;
  const callee = unwrapped(at.expression);
  const global = globalPathOf(callee)?.join('.');
  const factory = arrayFactoryInputs(at, global, leaves.own, seen);
  if (factory !== undefined) return factory;
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const method = frameMemberName(callee);
  if (method === undefined || !provenArray(callee.expression, leaves, seen)) return false;
  if (method === 'concat') return at.arguments.every((each) => provenArray(each, leaves, seen));
  if (ARRAY_COPY_METHODS.has(method)) return true;
  const ownOnly: ArrayLeaves = { relayed: leaves.own, own: leaves.own };
  if (ARRAY_OWN_COPY_METHODS.has(method)) return provenArray(callee.expression, ownOnly, seen);
  return (
    (method === 'map' || method === 'flatMap') &&
    tracedCallback(at.arguments[0], true) &&
    provenArray(callee.expression, ownOnly, seen)
  );
}

/**
 * Whether the source a spread copies is a native Array whose elements are traced: not a branch
 * (`...(flag ? a : b)`), whose arms the origin readers cannot descend into.
 */
function provenSpread(
  spread: SpreadElement,
  leaves: ArrayLeaves,
  seen: ReadonlySet<Node>,
): boolean {
  return (
    branchArms(unwrapped(spread.expression)) === undefined &&
    provenArray(spread.expression, leaves, seen)
  );
}

/** A written array entry retains its value or the input of its source-known spread. */
function tracedElements(
  entries: readonly Expression[],
  leaves: ArrayLeaves,
  seen: ReadonlySet<Node>,
): boolean {
  return entries.every((each) => {
    if (isOmittedExpression(each)) return true;
    return isSpreadElement(each)
      ? provenSpread(each, leaves, seen)
      : tracedPayload(each, leaves.own, seen);
  });
}

/** The fixed inputs of Array or Array.of can become its elements. */
function tracedArrayArguments(
  args: readonly Expression[] | undefined,
  leaves: ArrayLeaves,
  seen: ReadonlySet<Node>,
): boolean {
  return spreadFree(args) && tracedElements(args ?? [], leaves, seen);
}

/** Whether `value` is a syntax-proven native Array whose elements are traced. */
function provenArray(value: Expression, leaves: ArrayLeaves, seen: ReadonlySet<Node>): boolean {
  return everyLeaf(value, seen, leaves.relayed, (at, next) => {
    if (isArrayLiteralExpression(at)) return tracedElements(at.elements, leaves, next);
    if (isNewExpression(at)) {
      return (
        framedNativeConstructor(at.expression, ARRAY_CONSTRUCTORS) &&
        tracedArrayArguments(at.arguments, leaves, next)
      );
    }
    return isCallExpression(at) && arrayCallLeaf(at, leaves, next);
  });
}

/** Whether `argument` is an empty/nullish Map input or an array literal of key/value pairs. */
function literalMapEntries(argument: Expression | undefined): boolean {
  if (argument === undefined) return true;
  if (isSpreadElement(argument)) return false;
  const entries = unwrapped(argument);
  if (entries.kind === SyntaxKind.NullKeyword || globalPathOf(entries)?.join('.') === 'undefined')
    return true;
  if (!isArrayLiteralExpression(entries)) return false;
  return entries.elements.every((element) => {
    if (isOmittedExpression(element) || isSpreadElement(element)) return false;
    const tuple = unwrapped(element);
    if (!isArrayLiteralExpression(tuple) || !spreadFree(tuple.elements)) return false;
    const [key, entryValue] = tuple.elements;
    return (
      key !== undefined &&
      entryValue !== undefined &&
      !isOmittedExpression(key) &&
      !isOmittedExpression(entryValue)
    );
  });
}

/** Whether `value` is a syntax-proven native Map or WeakMap whose entries `heldByMapGet` reads. */
function provenMap(value: Expression, leaves: LeafValues, seen: ReadonlySet<Node>): boolean {
  return everyLeaf(value, seen, leaves, (at, next) => {
    if (isCallExpression(at)) {
      const callee = unwrapped(at.expression);
      return (
        spreadFree(at.arguments) &&
        (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
        frameMemberName(callee) === 'set' &&
        provenMap(callee.expression, leaves, next)
      );
    }
    return (
      isNewExpression(at) &&
      framedNativeConstructor(at.expression, MAP_CONSTRUCTORS) &&
      literalMapEntries(at.arguments?.[0])
    );
  });
}

/** Whether `argument` is an empty/nullish Set input or a spread-free array literal. */
function literalSetItems(argument: Expression | undefined): boolean {
  if (argument === undefined) return true;
  if (isSpreadElement(argument)) return false;
  const items = unwrapped(argument);
  if (items.kind === SyntaxKind.NullKeyword || globalPathOf(items)?.join('.') === 'undefined')
    return true;
  return isArrayLiteralExpression(items) && spreadFree(items.elements);
}

/** Whether `value` is a syntax-proven native Set whose entries the Set readers trace. */
function provenSet(value: Expression, leaves: LeafValues, seen: ReadonlySet<Node>): boolean {
  return everyLeaf(value, seen, leaves, (at, next) => {
    if (isCallExpression(at)) {
      const callee = unwrapped(at.expression);
      return (
        spreadFree(at.arguments) &&
        (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
        frameMemberName(callee) === 'add' &&
        provenSet(callee.expression, leaves, next)
      );
    }
    return (
      isNewExpression(at) &&
      framedNativeConstructor(at.expression, SET_CONSTRUCTORS) &&
      literalSetItems(at.arguments?.[0])
    );
  });
}

/** Whether `call` invokes a traced or primitive-returning Array method on a proven native Array. */
function tracedArrayMethod(
  call: CallExpression,
  receiver: Expression,
  method: string,
  { leaves, seen }: TraceContext,
): boolean {
  if (!spreadFree(call.arguments)) return false;
  const ownOnly: ArrayLeaves = { relayed: leaves.own, own: leaves.own };
  if (ARRAY_CALLBACK_METHODS.has(method)) {
    return tracedCallback(call.arguments[0], true) && provenArray(receiver, ownOnly, seen);
  }
  if (ARRAY_OWN_COPY_METHODS.has(method)) return provenArray(receiver, ownOnly, seen);
  if (!provenArray(receiver, leaves, seen)) return false;
  if (ARRAY_PRIMITIVE_METHODS.has(method) || ARRAY_ELEMENT_METHODS.has(method)) return true;
  if (method === 'concat') return call.arguments.every((each) => provenArray(each, leaves, seen));
  return ARRAY_COPY_METHODS.has(method);
}

/** Whether `call` invokes `method` on a syntax-proven native receiver whose result is traced. */
function tracedReceiverMethod(
  call: CallExpression,
  receiver: Expression,
  method: string,
  context: TraceContext,
): boolean {
  const { leaves, seen } = context;
  if (
    PRIMITIVE_METHODS.has(method) &&
    everyLeaf(receiver, seen, leaves.relayed, (at) => primitiveLeaf(at))
  )
    return true;
  if (PROMISE_CONTINUATIONS.has(method))
    return tracedContinuation(call, method) && provenPromise(receiver, leaves.own, seen);
  if (tracedArrayMethod(call, receiver, method, context)) return true;
  if (
    (method === 'get' || MAP_PRIMITIVE_METHODS.has(method)) &&
    spreadFree(call.arguments) &&
    provenMap(receiver, leaves.relayed, seen)
  )
    return true;
  return (
    (SET_VALUE_METHODS.has(method) || SET_PRIMITIVE_METHODS.has(method)) &&
    spreadFree(call.arguments) &&
    provenSet(receiver, leaves.own, seen)
  );
}

/** Whether a method uses a proven native receiver in a caller's actual argument. */
export function tracedNativeReceiver(
  call: CallExpression,
  receiver: Expression,
  method: string,
  leaves: LeafValues,
): boolean {
  return tracedReceiverMethod(call, receiver, method, {
    leaves: { own: leaves, relayed: leaves },
    seen: new Set([call]),
  });
}

/** Whether a global native call `call` is traced by the origin readers or returns a primitive. */
function tracedGlobalCall(
  call: CallExpression,
  global: string,
  ownLeaves: LeafValues,
  seen: ReadonlySet<Node>,
): boolean {
  if (
    global === 'Reflect.apply' ||
    global === 'Reflect.construct' ||
    global.endsWith('.call') ||
    global.endsWith('.apply')
  ) {
    return false;
  }
  if (global === 'Promise.try') return tracedCallback(call.arguments[0]);
  if (PROMISE_FACTORIES.has(global)) return promiseFactoryInputs(call, global, ownLeaves, seen);
  return arrayFactoryInputs(call, global, ownLeaves, seen) ?? true;
}

/**
 * Whether `heldByCall` or a native origin reader can follow this result on its proven receiver, or
 * the call computes only a primitive value.
 */
export function tracedCall(
  call: CallExpression,
  ownLeaves: LeafValues,
  relayedLeaves: LeafValues = ownLeaves,
): boolean {
  return tracedCallAt(call, { own: ownLeaves, relayed: relayedLeaves }, new Set([call]));
}

function tracedCallAt(call: CallExpression, leaves: ArrayLeaves, seen: ReadonlySet<Node>): boolean {
  const callee = unwrapped(call.expression);
  const { functions, imports, opaque } = functionSources(callee, [], 'complete');
  if (functions.length > 0 || imports.length > 0) return !opaque;
  const borrowed = borrowedCallsOf(call);
  if (borrowed.length > 0) {
    return borrowed.every(({ source, sourceKeys }) => {
      const resolved = functionSources(source, sourceKeys, 'complete');
      return !resolved.opaque && (resolved.functions.length > 0 || resolved.imports.length > 0);
    });
  }
  const path = globalPathOf(callee);
  const root = path?.[0];
  if (path !== undefined && root !== undefined && (BUILT_INS.has(root) || PLATFORM_ALIKE.has(root)))
    return tracedGlobalCall(call, path.join('.'), leaves.own, seen);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  const method = frameMemberName(callee);
  return (
    method !== undefined && tracedReceiverMethod(call, callee.expression, method, { leaves, seen })
  );
}
