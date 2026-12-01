import {
  type CallExpression,
  type Expression,
  type Identifier,
  type ParameterDeclaration,
  isArrayLiteralExpression,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { answersLater, isAnswering, type Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { environmentArrayLikeInputs } from './environment-arraylike-inputs.ts';
import { eventSourceCalls } from './event-parameter-inputs.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { selectedError } from './framed-array-selections.ts';
import { smallLiteral } from './framed-array-sorting.ts';
import { arrayMethodMayBeOverridden, framedArrayWrittenWords } from './framed-arrays.ts';
import { frameBindingOf, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { quietNativeCallbackRest } from './framed-callback-rest-patterns.ts';
import { framedCallbackSpreadInput } from './framed-callback-spreads.ts';
import { framedCollectionCallbackError } from './framed-collection-callbacks.ts';
import { namesTypedElements } from './framed-iterated-types.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedLiteralObject } from './framed-literal-data.ts';
import { framedMapKey } from './framed-map-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { framedPrefixSameOwner } from './framed-native-prefix.ts';
import { framedNativeErrorCreation } from './framed-receivers.ts';
import { framedLocalCallable } from './framed-values.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { regexpCapturedCallback } from './render-regexp-callback-alias.ts';

/** Synchronous native callbacks retain their written array and collection parameter origins. */

const METHODS = new Set([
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

const BORROWED_METHODS = new Set([...METHODS].map((name) => `Array.prototype.${name}`));
const BORROWED_SORT = new Set(['Array.prototype.sort']);
const BORROWED_TO_SORTED = new Set(['Array.prototype.toSorted']);
const COMPARATORS = new Set(['sort', 'toSorted']);
const ARRAY_FROM = new Set([
  'Array.from',
  ...[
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
  ].map((name) => `${name}.from`),
]);
const ARRAY_FROM_ASYNC = new Set(['Array.fromAsync']);
const REGEXP_BORROWED_METHODS = new Set(
  [...METHODS, ...COMPARATORS].map((name) => `Array.prototype.${name}`),
);
const CALLBACK_INDEX = /^(?:0|[1-9]\d*)$/u;

type ErrorValue = (
  value: Expression,
  made: boolean,
  keys?: readonly string[],
  awaited?: boolean,
) => boolean;

interface CallbackSource {
  readonly receiver: Expression;
  readonly call: CallExpression;
  readonly parameter: number;
  readonly method: string;
  readonly borrowed: boolean;
  /** The file may give an array a method of this name of its own: what it passes is not read. */
  readonly overridden: boolean;
}

/** Native callback positions retain original selected paths, including known call/apply wrappers. */
export function framedArrayCallbackError(
  name: Identifier,
  made: boolean,
  names: ReadonlySet<string>,
  error: ErrorValue,
): boolean {
  return callbackInputError(name, { made, names, error, keys: [] });
}

/** Native fromAsync mappers retain their original callback input and fulfillment boundary. */
export function framedAsyncFactoryCallbackError(
  name: Identifier,
  made: boolean,
  names: ReadonlySet<string>,
  error: ErrorValue,
): boolean {
  return callbackInputError(name, {
    made,
    names,
    error,
    keys: [],
    allowAsync: true,
    allowFactoryAsync: true,
  });
}

/** Environment writes use the same explicit factory callback proof. */
export function framedEnvironmentArrayCallbackError(
  name: Identifier,
  made: boolean,
  names: ReadonlySet<string>,
  error: ErrorValue,
): boolean {
  return framedAsyncFactoryCallbackError(name, made, names, error);
}

interface CallbackRead {
  readonly made: boolean;
  readonly names: ReadonlySet<string>;
  readonly error: ErrorValue;
  readonly keys: readonly string[];
  readonly allowAsync?: boolean;
  readonly allowFactoryAsync?: boolean;
}

/** Each callback keeps its native argument number separately from its remaining member path. */
function callbackInputError(name: Identifier, read: CallbackRead): boolean {
  const binding = frameBindingOf(name);
  if (binding === undefined || !isParameterDeclaration(binding.binding)) return false;
  const parameter = binding.binding;
  const sources = callbackSources(parameter, name, read);
  if (sources === undefined) return true;
  return sources.some((source) => sourceInputError(source, parameter, name, read));
}

/** Each original native invocation supplies its own receiver and selected parameter path. */
function sourceInputError(
  source: CallbackSource,
  binding: ParameterDeclaration,
  name: Identifier,
  read: CallbackRead,
): boolean {
  if (source.overridden) return true;
  const { names, keys: selectedKeys } = read;
  const selected = frameBindingOf(name);
  if (selected === undefined) return false;
  const input = callbackInput(source.parameter, binding, [...selected.keys, ...selectedKeys]);
  if (input === undefined || input.parameter > 1) return false;
  if (
    (selectedKeys.length > 0 || binding.dotDotDotToken !== undefined) &&
    !framedCallbackSpreadInput(
      source.call,
      source.receiver,
      name,
      quietNativeCallbackRest(binding, source) ? binding : undefined,
    )
  )
    return false;
  if (binding.dotDotDotToken !== undefined && framedAssignedValues(name).length > 0) return false;
  const arrayLike = callbackArrayLike(source, read);
  const proof = callbackProof(source, input, read, arrayLike);
  if (arrayLike !== undefined)
    return input.parameter === 0 && arrayLike.some((each) => proof.error(each));
  const collection = callbackCollection(source, input, names, proof);
  if (collection !== undefined) return collection;
  const tooFew = COMPARATORS.has(source.method) && tooFewSortElements(source.receiver, source.call);
  return (
    !tooFew &&
    (input.parameter === 0 || COMPARATORS.has(source.method)) &&
    selectedError(source.receiver, undefined, proof, name)
  );
}

/** Native forEach collection callbacks retain their existing source proof. */
function callbackCollection(
  source: CallbackSource,
  input: NonNullable<ReturnType<typeof callbackInput>>,
  names: ReadonlySet<string>,
  proof: ReturnType<typeof callbackProof>,
): boolean | undefined {
  if (source.borrowed || source.method !== 'forEach') return undefined;
  return framedCollectionCallbackError(source.receiver, proof, {
    parameter: input.parameter,
    keys: input.keys,
    names,
    call: source.call,
  });
}

/** The environment-specific factory proof may read a literal array-like's own elements. */
function callbackArrayLike(
  source: CallbackSource,
  read: CallbackRead,
): readonly Expression[] | undefined {
  return read.allowFactoryAsync === true &&
    (source.method === 'from' || source.method === 'fromAsync')
    ? environmentArrayLikeInputs(source.receiver)
    : undefined;
}

/** The original callback path is retained, with an await only for a proven synchronous source. */
function callbackProof(
  source: CallbackSource,
  input: NonNullable<ReturnType<typeof callbackInput>>,
  read: CallbackRead,
  arrayLike: readonly Expression[] | undefined,
) {
  return {
    error: (each: Expression, path: readonly string[] = []) => {
      return read.error(
        each,
        read.made,
        [...path, ...input.keys],
        source.method === 'fromAsync' &&
          (arrayLike !== undefined || syncArraySource(source.receiver)),
      );
    },
    typed: (each: Expression, index: number | undefined) => {
      return (
        input.keys.length === 0 &&
        callbackArrayType(each, index, { made: read.made, names: read.names })
      );
    },
  };
}

/** Literal members of a native callback rest binding retain its selected argument's source path. */
export function framedArrayCallbackMemberError(
  value: Expression,
  made: boolean,
  names: ReadonlySet<string>,
  read: Pick<CallbackRead, 'error' | 'keys'> & { readonly observer: Node },
): boolean {
  const path = [...read.keys];
  let receiver = unwrapped(value);
  while (isPropertyAccessExpression(receiver) || isElementAccessExpression(receiver)) {
    const key = frameMemberName(receiver);
    if (
      key === undefined ||
      (isElementAccessExpression(receiver) &&
        framedMapKey(receiver.argumentExpression) === undefined)
    )
      return false;
    path.unshift(key);
    receiver = unwrapped(receiver.expression);
  }
  if (path.length === 0 || !isIdentifier(receiver)) return false;
  const binding = frameBindingOf(receiver)?.binding;
  return (
    binding !== undefined &&
    isParameterDeclaration(binding) &&
    binding.dotDotDotToken !== undefined &&
    framedPrefixSameOwner(binding, read.observer) &&
    callbackInputError(receiver, { made, names, error: read.error, keys: path })
  );
}

/** A rest binding first selects a native argument, then retains that argument's member path. */
function callbackInput(
  parameter: number,
  binding: ParameterDeclaration,
  keys: readonly string[],
): { readonly parameter: number; readonly keys: readonly string[] } | undefined {
  if (binding.dotDotDotToken === undefined) return { parameter, keys };
  const [key, ...members] = keys;
  if (key === undefined || !CALLBACK_INDEX.test(key)) return undefined;
  const selected = parameter + Number(key);
  return Number.isSafeInteger(selected) ? { parameter: selected, keys: members } : undefined;
}

const CALLBACK_LIMIT = 2048;

/** Each native call preserves the original callback and its own receiver. */
function callbackSources(
  parameter: ParameterDeclaration,
  name: Identifier,
  read: CallbackRead,
): readonly CallbackSource[] | undefined {
  const allowAsync = read.allowAsync === true;
  const fn = parameter.parent;
  if (!isAnswering(fn)) return [];
  if (answersLater(fn) && !asyncCallback(fn, allowAsync)) return [];
  const parameters = fn.parameters.filter(
    (each) => !isIdentifier(each.name) || each.name.text !== 'this',
  );
  const index = parameters.indexOf(parameter);
  if (index === -1 || index > 1) return [];
  const direct = isExpression(fn) ? callbackCall(fn) : undefined;
  if (!allowAsync && direct === undefined) return [];
  const calls = direct === undefined ? eventSourceCalls(fn.getSourceFile()) : [direct];
  const found: CallbackSource[] = [];
  for (const call of calls) {
    const source = callbackSource(call, fn, {
      index,
      read: name,
      named: allowAsync,
      asyncFactory: read.allowFactoryAsync === true,
    });
    if (source !== undefined) found.push(source);
    if (found.length > CALLBACK_LIMIT) return undefined;
  }
  return found;
}

/** One native invocation chooses a factory, borrowed method or ordinary receiver. */
function callbackSource(
  call: CallExpression,
  fn: Answering,
  context: { index: number; read: Identifier; named: boolean; asyncFactory: boolean },
): CallbackSource | undefined {
  const factory = context.named
    ? fromCallback(call, fn, context.index, context.asyncFactory)
    : undefined;
  if (factory !== undefined) return factory;
  const borrowed = borrowedCallback(call, fn, context.named);
  return borrowed === undefined
    ? directCallback(call, fn, context)
    : { ...borrowed, parameter: context.index };
}

/** Constant callable aliases retain the exact original lexical function node. */
function sameCallback(value: Expression, fn: Answering, named: boolean): boolean {
  const source = unwrapped(value);
  return (
    (isExpression(fn) && source === fn) ||
    (named &&
      (framedLocalCallable(source, frameDeclarationOf) === fn ||
        regexpCapturedCallback(source, fn)))
  );
}

/** Only an explicitly opted-in async nongenerator callback adds delayed input sources. */
function asyncCallback(fn: Answering, allowed: boolean): boolean {
  if (!allowed) return false;
  return (
    (isArrowFunction(fn) || fn.asteriskToken === undefined) &&
    fn.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true
  );
}

/** A direct native callback keeps its original receiver; only added spread inputs need the new proof. */
function directCallback(
  call: CallExpression,
  fn: Answering,
  context: { index: number; read: Identifier; named: boolean },
): CallbackSource | undefined {
  const { index, read, named } = context;
  const args = framedArgumentPrefix(call, call.arguments, 1);
  const first = args.values[0];
  if (first === undefined || args.unknown || !sameCallback(first, fn, named)) return undefined;
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const method = frameMemberName(member);
  if (method === undefined || (!METHODS.has(method) && !(named && COMPARATORS.has(method))))
    return undefined;
  const receiver = member.expression;
  if (sourceArrayFunction(member)) return undefined;
  const raw = call.arguments[0];
  if (raw !== undefined && isSpreadElement(raw) && !framedCallbackSpreadInput(call, receiver, read))
    return undefined;
  const overridden = arrayMethodMayBeOverridden(call, method);
  return { receiver, method, call, parameter: index, borrowed: false, overridden };
}

/** Native Array.from calls its mapper with an original iterable element and numeric index. */
function fromCallback(
  call: CallExpression,
  fn: Answering,
  parameter: number,
  allowFactoryAsync: boolean,
): CallbackSource | undefined {
  const asynchronous = allowFactoryAsync
    ? framedNativeArguments(call, ARRAY_FROM_ASYNC)
    : undefined;
  const native = asynchronous ?? framedNativeArguments(call, ARRAY_FROM);
  if (native === undefined || native.constructed || native.args === undefined) return undefined;
  const prefix = framedArgumentPrefix(call, native.args, 2);
  const [receiver, callback] = prefix.values;
  if (
    receiver === undefined ||
    callback === undefined ||
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0
  )
    return undefined;
  if (!sameCallback(callback, fn, true)) return undefined;
  return {
    receiver,
    call,
    method: asynchronous === undefined ? 'from' : 'fromAsync',
    parameter,
    borrowed: true,
    overridden: false,
  };
}

/** A written unexposed array uses synchronous iteration, whose elements fromAsync awaits. */
function syncArraySource(receiver: Expression): boolean {
  const source = framedQuietSource(receiver);
  return source !== undefined && isArrayLiteralExpression(unwrapped(source));
}

/** An inline callback may stand inside the literal list supplied to a native apply wrapper. */
function callbackCall(fn: Expression): CallExpression | undefined {
  let node: Node = fn;
  for (;;) {
    const { parent } = useOf(node);
    if (isCallExpression(parent)) return parent;
    if (!isArrayLiteralExpression(parent) && !isSpreadElement(parent)) return undefined;
    node = parent;
  }
}

/** Known borrowed native targets bypass receiver own methods and keep the first runtime callback. */
function borrowedCallback(
  call: CallExpression,
  fn: Answering,
  named: boolean,
): Omit<CallbackSource, 'parameter'> | undefined {
  const native = framedNativeArguments(call, named ? REGEXP_BORROWED_METHODS : BORROWED_METHODS);
  if (native === undefined || native.constructed || native.args === undefined) return undefined;
  const callback = framedArgumentPrefix(call, native.args, 1).values[0];
  if (callback === undefined || !sameCallback(callback, fn, named)) return undefined;
  const reflected = globalPathOf(unwrapped(call.expression))?.join('.') === 'Reflect.apply';
  const receiver = framedArgumentPrefix(call, call.arguments).values[reflected ? 1 : 0];
  const method = borrowedComparator(call, named);
  return receiver === undefined
    ? undefined
    : { receiver, call, method, borrowed: true, overridden: false };
}

/** RegExp-only borrowed comparators retain which native operation invokes them. */
function borrowedComparator(call: CallExpression, named: boolean): string {
  if (!named) return '';
  if (framedNativeArguments(call, BORROWED_SORT) !== undefined) return 'sort';
  return framedNativeArguments(call, BORROWED_TO_SORTED) === undefined ? '' : 'toSorted';
}

/** An unexposed written array with fewer than two present elements cannot call its comparator. */
function tooFewSortElements(receiver: Expression, call: CallExpression): boolean {
  const count = smallLiteral(receiver, call, true);
  return count !== undefined && count < 2;
}

/** A written native element type remains available unless every source is local words or literal data. */
function callbackArrayType(
  value: Expression,
  index: number | undefined,
  context: { readonly made: boolean; readonly names: ReadonlySet<string> },
): boolean {
  if (
    framedArrayWrittenWords(value, (each) => {
      return (
        framedLiteralObject(each) ||
        (!context.made && framedNativeErrorCreation(each, context.names, false))
      );
    })
  )
    return false;
  return namesTypedElements(value, index, context.names);
}
