import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isTaggedTemplateExpression,
  isSpreadElement,
  isVariableDeclarationList,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { bodyOwner } from './body-owners.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { initializerOf } from './framed-declarations.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { calleeOf, type Invocation } from './method-invocations.ts';
import { nativeBodyCall } from './native-body-consumers.ts';
import {
  borrowedDecode,
  changesKept,
  keptDecoderRead,
  keptHandedBodies,
} from './native-body-writes.ts';
import { withBoundNativeArguments } from './native-bound-arguments.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource, nativeOutWrites } from './native-out-writes.ts';
import { nativePipeWrites } from './native-pipe-writes.ts';
import { nativeStreamLockWrites } from './native-stream-lock-writes.ts';
import {
  heldByImport,
  isStickyPattern,
  keepsPatternIndex,
  symbolPatternChanges,
} from './pattern-writes.ts';
import { transferWrites } from './transfer-writes.ts';
import {
  argumentAt,
  asCallArguments,
  globalCallOf,
  lentMethodOf,
  memberNameOf,
} from './written-arguments.ts';
import { dispatchEventTargets, reflectSetReceivers } from './written-slot-targets.ts';
import { isStream } from './written-streams.ts';
import { transferredBy } from './written-transfers.ts';

/**
 * What of a shared module's code writes into what it is given, where it writes it (`settled.ts`):
 * what an assignment, a count or a `delete` writes, what a loop of no declaration writes into, what
 * a method changes of what it is called on, borrowed too, and what a global's function changes of
 * what it is given.
 */

/**
 * The methods that change what they are called on in place: an array's, a typed array's, a `Map`'s,
 * a `Set`'s; Object's legacy accessor definitions; a date's setters, in UTC as in local time,
 * `setUTCSeconds` and `setTime`; a
 * `DataView`'s; a pattern's `compile`; a buffer's `resize`, `grow` and `transfer`, which detaches
 * it; the platform's — `append` of a `URLSearchParams`, a `Headers`, a `FormData`, `abort` of an
 * `AbortController`, an `EventTarget`'s listeners, including one a dispatch consumes once; an
 * event's cancellation and propagation flags or its initialized type; what locks a stream or queues
 * in it — and
 * what advances an iterator, or ends it: `next`, `return`, `throw`.
 */
const CHANGING_METHODS: ReadonlySet<string> = new Set([
  '__defineGetter__',
  '__defineSetter__',
  'abort',
  'add',
  'addEventListener',
  'append',
  'clear',
  'compile',
  'copyWithin',
  'delete',
  'dispatchEvent',
  'enqueue',
  'fill',
  'getOrInsert',
  'getOrInsertComputed',
  'getReader',
  'getWriter',
  'grow',
  'initEvent',
  'next',
  'pipeThrough',
  'pipeTo',
  'pop',
  'prepend',
  'preventDefault',
  'push',
  'releaseLock',
  'removeEventListener',
  'resize',
  'return',
  'reverse',
  'set',
  'setBigInt64',
  'setBigUint64',
  'setDate',
  'setFloat16',
  'setFloat32',
  'setFloat64',
  'setFullYear',
  'setHours',
  'setInt8',
  'setInt16',
  'setInt32',
  'setMilliseconds',
  'setMinutes',
  'setMonth',
  'setSeconds',
  'setTime',
  'setUint8',
  'setUint16',
  'setUint32',
  'setUTCDate',
  'setUTCFullYear',
  'setUTCHours',
  'setUTCMilliseconds',
  'setUTCMinutes',
  'setUTCMonth',
  'setUTCSeconds',
  'setYear',
  'shift',
  'sort',
  'splice',
  'stopImmediatePropagation',
  'stopPropagation',
  'tee',
  'throw',
  'transfer',
  'transferToFixedLength',
  'unshift',
]);

/** Native prototype owners of the receiver methods this module already classifies. */
const NATIVE_PROTOTYPES: ReadonlySet<string> = new Set([
  'AbortController',
  'Array',
  'ArrayBuffer',
  'BigInt64Array',
  'BigUint64Array',
  'DataView',
  'Date',
  'Event',
  'EventTarget',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'FormData',
  'Headers',
  'Int8Array',
  'Int16Array',
  'Int32Array',
  'Map',
  'Object',
  'ReadableStream',
  'ReadableStreamBYOBReader',
  'ReadableStreamDefaultController',
  'ReadableStreamDefaultReader',
  'RegExp',
  'Request',
  'Response',
  'Set',
  'SharedArrayBuffer',
  'TransformStream',
  'TransformStreamDefaultController',
  'Uint8Array',
  'Uint8ClampedArray',
  'Uint16Array',
  'Uint32Array',
  'URLSearchParams',
  'WeakMap',
  'WeakSet',
  'WritableStream',
  'WritableStreamDefaultController',
  'WritableStreamDefaultWriter',
]);
const NATIVE_PATH = { parts: 3 } as const;

/**
 * The methods of a pattern that move where it matches from next, its `lastIndex`, where it is of
 * `g` or `y` (`keepsPatternIndex`): `exec`, `test`.
 */
const INDEXING_METHODS: ReadonlySet<string> = new Set(['exec', 'test']);

/** The methods of text that move where a pattern of `y` and no `g` they are given matches from (`isStickyPattern`). */
const STICKY_TAKERS: ReadonlySet<string> = new Set(['match', 'replace']);

/** The path of `Reflect.set`, which writes its receiver argument as well as its target. */
const REFLECT_SET = 'Reflect.set';

/**
 * The functions of globals that change what they are given first: `Atomics`' that write among them;
 * `Object`'s and `Reflect`'s that set, define or delete its entries, set its prototype, or lock it —
 * `Object.freeze`, `Object.seal`, `preventExtensions` — of which `Object.isFrozen` answers otherwise.
 */
export const CHANGING_FUNCTIONS: ReadonlySet<string> = new Set([
  'Atomics.add',
  'Atomics.and',
  'Atomics.compareExchange',
  'Atomics.exchange',
  'Atomics.or',
  'Atomics.store',
  'Atomics.sub',
  'Atomics.xor',
  'Object.assign',
  'Object.defineProperties',
  'Object.defineProperty',
  'Object.freeze',
  'Object.preventExtensions',
  'Object.seal',
  'Object.setPrototypeOf',
  'Reflect.defineProperty',
  'Reflect.deleteProperty',
  'Reflect.preventExtensions',
  'Reflect.setPrototypeOf',
  REFLECT_SET,
]);

const NATIVE_ARGUMENTS = { reflectSetReceiver: 3 } as const;
const PRIMITIVE_GLOBALS: ReadonlySet<string> = new Set(['Infinity', 'NaN', 'undefined']);

/** The operators that assign what stands on their right to what stands on their left. */
const ASSIGNING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.SlashEqualsToken,
]);

/**
 * The methods of a stream, its reader, its writer or its controller that change it — what ends it,
 * `close`, `cancel`, `error`, `terminate`, and what reads of it or writes into it, `read`, `write`,
 * `values` — which text and the platform's other values hold of those names too, `console.error`,
 * so of what the code shows is one alone (`isStream`).
 */
const STREAMING: ReadonlySet<string> = new Set([
  'cancel',
  'close',
  'error',
  'read',
  'terminate',
  'values',
  'write',
]);

/** The name of the method `call` calls, by its name or by text in brackets; none of another call. */
export function methodOf(call: Invocation): string | undefined {
  return memberNameOf(calleeOf(call));
}

/** What `node` writes into, where it writes: what it assigns, counts up, deletes, changes in place. */
export function writtenBy(node: Node): Node | undefined {
  if (isBinaryExpression(node) && ASSIGNING.has(node.operatorToken.kind)) {
    return node.left;
  }
  if (
    (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
    (node.operator === SyntaxKind.PlusPlusToken || node.operator === SyntaxKind.MinusMinusToken)
  ) {
    return node.operand;
  }
  if (isDeleteExpression(node)) {
    return node.expression;
  }
  const looped = loopWrite(node);
  if (looped !== undefined) return looped;
  // `decoder[key](…)`, `decoder.decode.call(…)`: what may be the `decode` of a decoder the module
  // keeps, read where the code does not call it, may stream into it.
  const decoder = keptDecoderRead(node);
  if (decoder !== undefined) return decoder;
  if (isCallExpression(node)) return calledWrite(node);
  if (!isTaggedTemplateExpression(node)) return undefined;
  const callee = unwrapped(node.tag);
  const method = methodOf(node);
  return method !== undefined &&
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    changes(method, callee.expression)
    ? callee.expression
    : undefined;
}

/**
 * What a loop writes: the stream `for await (… of response.body)` reads — the body it is of — and
 * what a loop of no declaration writes into each time it runs, `for (current of items)`.
 */
function loopWrite(node: Node): Node | undefined {
  if (!isForOfStatement(node) && !isForInStatement(node)) return undefined;
  if (
    isForOfStatement(node) &&
    node.awaitModifier !== undefined &&
    isStream(node.expression, new Set())
  )
    return bodyOwner(node.expression) ?? node.expression;
  return isVariableDeclarationList(node.initializer) ? undefined : node.initializer;
}

/** The argument expressions supplied to `call`, including prebound and applied arguments. */
export function writtenCallValues(call: CallExpression): readonly Expression[] {
  const globalCall = globalCallOf(call);
  if (globalCall !== undefined) {
    return globalCall.given.map((each) => each.expression);
  }
  const lent = lentMethodOf(call);
  if (lent !== undefined) {
    return lent.given.map((each) => each.expression);
  }
  return asCallArguments(call.arguments).map((each) => each.expression);
}

/**
 * What a call writes beside its receiver: the event `dispatchEvent` is given, whose target and
 * cancellation flags a dispatch changes, native transfer entries, or alternative native targets.
 */
export function writtenArgumentBy(node: Node): readonly Node[] {
  const ordinary = withBoundNativeArguments(
    node,
    ordinaryArgumentWrites(node),
    (call, forwarded) => {
      const targets = nativeTargets(call, forwarded);
      return [
        ...targets,
        ...(nativeOutWrites(call, forwarded) ?? []),
        ...nativePipeWrites(call, forwarded),
      ];
    },
  );
  return distinct(ordinary, nativePipeWrites(node), nativeStreamLockWrites(node));
}

/** Each node once, in the order the lists give them. */
function distinct(...lists: readonly (readonly Node[])[]): readonly Node[] {
  return [...new Set(lists.flat())];
}

/** Existing raw argument classification remains beside additional known bound positions. */
function ordinaryArgumentWrites(node: Node): readonly Node[] {
  const handed = keptHandedBodies(node);
  if (handed.length > 0) return handed;
  if (!isCallExpression(node)) return [];
  const invoked = borrowedOf(node) ?? boundOf(node);
  const targets = nativeTargets(node, invoked);
  if (targets.length > 0) {
    // What `calledWrite` answers is written beside this, as a receiver is: not told twice.
    const primary = calledWrite(node);
    const others = targets.filter((target) => target !== primary);
    return distinct(slotWrites(node, invoked), others);
  }
  const output = nativeOutWrites(node, invoked);
  if (output !== undefined) return output;
  const transferred = transferWrites(node, invoked);
  return distinct(slotWrites(node, invoked), transferred ?? []);
}

/**
 * The transfer list a structured clone detaches, the explicit receiver of `Reflect.set` and the
 * event `dispatchEvent` is given, through spreads, applied lists and mutated lists (`written-*`).
 */
function slotWrites(call: CallExpression, invoked: LentMethod | undefined): readonly Node[] {
  const globalCall = globalCallOf(call);
  if (globalCall?.path === 'structuredClone') {
    // What an imported module holds of the options is read there: its `transfer` member, by the
    // cross-module reading (`cloneTransferSelections`), not the options whole.
    return transferredBy(globalCall.given).filter((target) => !heldByImport(target));
  }
  if (globalCall?.path === REFLECT_SET) {
    return reflectSetReceivers(globalCall.given);
  }
  const lent = lentMethodOf(call);
  if ((lent?.method ?? invoked?.method ?? methodOf(call)) !== 'dispatchEvent') {
    return [];
  }
  return dispatchEventTargets(lent?.given ?? asCallArguments(invoked?.given ?? call.arguments));
}

/** Whether `node` is `undefined`, `NaN` or `Infinity`: no object, so no receiver a write reaches. */
function isPrimitiveGlobal(node: Expression): boolean {
  return PRIMITIVE_GLOBALS.has(globalPathOf(unwrapped(node))?.join('.') ?? '');
}

/** A native callable's global path retains immutable lexical aliases and selected bindings. */
function nativeNameOf(source: Expression): string {
  return nativeCallableSource(source).path?.join('.') ?? '';
}

/** Possible native targets retain Reflect.set's explicit receiver beside the first target. */
function nativeTargets(
  call: CallExpression,
  forwarded: Pick<LentMethod, 'source' | 'given'> | undefined,
): readonly Node[] {
  const source = forwarded?.source ?? call.expression;
  const native = nativeNameOf(source);
  if (!CHANGING_FUNCTIONS.has(native)) return [];
  const given = forwarded?.given ?? call.arguments;
  const targets = nativeArgumentAt(call, given, 0);
  return native === REFLECT_SET
    ? [
        ...targets,
        ...nativeArgumentAt(call, given, NATIVE_ARGUMENTS.reflectSetReceiver).filter(
          (receiver) => !isPrimitiveGlobal(receiver),
        ),
      ]
    : targets;
}

/**
 * What `call` writes into: what a global's function that changes what it is given is given first;
 * what a method that changes what it is called on is called on (`changes`), borrowed too.
 */
function calledWrite(call: CallExpression): Node | undefined {
  const callee = unwrapped(call.expression);
  // `Atomics.add(counts, …)`, `Reflect.set(target, …)`: what a global's function is given, not the
  // global, though its name is a method's that changes what it is called on.
  const globalCall = globalCallOf(call);
  // A name the code gives a global's function is one only where nothing assigns it anew
  // (`nativeNameOf`): `let write = Object.assign; write = () => {}` calls none.
  const named = !isIdentifier(callee) || CHANGING_FUNCTIONS.has(nativeNameOf(callee));
  if (globalCall !== undefined && named && CHANGING_FUNCTIONS.has(globalCall.path)) {
    return argumentAt(globalCall.given, 0);
  }
  if (CHANGING_FUNCTIONS.has(nativeNameOf(callee))) {
    return argumentAt(asCallArguments(call.arguments), 0);
  }
  const borrowed = borrowedOf(call) ?? boundOf(call);
  if (borrowed !== undefined) {
    if (nativeBodyCall(borrowed.source) || borrowedDecode(borrowed.source))
      return borrowed.receiver;
    if (CHANGING_FUNCTIONS.has(nativeNameOf(borrowed.source)))
      return forwardedTarget(call, borrowed.given);
  }
  const lent = lentMethodOf(call) ?? borrowed;
  if (lent !== undefined) {
    return changes(lent.method, lent.receiver) ? lent.receiver : undefined;
  }
  const method = methodOf(call);
  // `text.match(word)` of a pattern of `y` and no `g` moves where it matches from, as `exec` does.
  const [first] = call.arguments;
  if (
    method !== undefined &&
    first !== undefined &&
    STICKY_TAKERS.has(method) &&
    isStickyPattern(first)
  ) {
    return first;
  }
  return receiverChange(call, callee, method);
}

/**
 * What a method `call` changes of what it is called on (`changes`, `changesKept`); of a stream's
 * method the compile cannot name, `stream[key]()`, the stream, which any of its methods may change.
 */
function receiverChange(
  call: CallExpression,
  callee: Expression,
  method: string | undefined,
): Node | undefined {
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const changed =
    method === undefined
      ? isStream(callee.expression, new Set())
      : changes(method, callee.expression) || changesKept(method, call, callee.expression);
  // A body's stream changes the `Request` or the `Response` it is of, `const { body } = response`.
  return changed ? (bodyOwner(callee.expression) ?? callee.expression) : undefined;
}

/** A fixed tuple prefix supplies the native target; an uncertain spread retains its holder. */
function forwardedTarget(
  call: CallExpression,
  given: readonly Expression[],
): Expression | undefined {
  const prefix = framedArgumentPrefix(call, given, 1);
  const target =
    prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? given[0] : prefix.values[0];
  return target !== undefined && isSpreadElement(target) ? target.expression : target;
}

/**
 * Whether the method `method`, called on `receiver`, changes it: one that changes what it is called
 * on (`CHANGING_METHODS`), or `exec` and `test` of a pattern that keeps where it matches from.
 */
function changes(method: string, receiver: Expression): boolean {
  return (
    CHANGING_METHODS.has(method) ||
    (INDEXING_METHODS.has(method) && keepsPatternIndex(receiver)) ||
    symbolPatternChanges(method, receiver) ||
    (STREAMING.has(method) && isStream(receiver, new Set()))
  );
}

/**
 * The method `call` borrows of another value, and what it calls it on — of `call` and `apply`,
 * `RegExp.prototype.test.call(word, text)`, `Array.prototype.push.apply(list, items)`, and of
 * `Reflect.apply(Map.prototype.set, table, [key, value])` — none of another call.
 */
function borrowedOf(call: CallExpression): LentMethod | undefined {
  const callee = unwrapped(call.expression);
  const [first, second] = call.arguments;
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    return lentOf(first, second, appliedValues(call.arguments[2]));
  }
  const wrapper = memberNameOf(callee);
  if (
    (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) ||
    (wrapper !== 'call' && wrapper !== 'apply')
  ) {
    return undefined;
  }
  const given = wrapper === 'apply' ? appliedValues(second) : call.arguments.slice(1);
  return lentOf(callee.expression, first, given);
}

/** The arguments written for `apply`, or their holder where the code does not write them apart. */
function appliedValues(node: Expression | undefined): readonly Expression[] {
  if (node === undefined) {
    return [];
  }
  const value = patternValue(node);
  // `null` and `undefined` are applied as no arguments at all.
  if (value.kind === SyntaxKind.NullKeyword || isPrimitiveGlobal(value)) {
    return [];
  }
  return isArrayLiteralExpression(value) ? value.elements : [value];
}

/**
 * The method a name `call` calls holds bound, and what it is bound to — `push` of `const push =
 * items.push.bind(items)`, of `Array.prototype.push.bind(items)` — none of another call.
 */
function boundOf(call: CallExpression): LentMethod | undefined {
  const bound = boundCallOf(call);
  return bound === undefined
    ? undefined
    : lentOf(bound.source, bound.binding.arguments[0], [
        ...bound.binding.arguments.slice(1),
        ...call.arguments,
      ]);
}

/** A borrowed or bound method's name, receiver and arguments, in the order it is given them. */
interface LentMethod {
  readonly source: Expression;
  readonly method: string;
  readonly receiver: Expression;
  readonly given: readonly Expression[];
}

/** The name of the method `method` reads, lent to `receiver`; none of a method the compile cannot name. */
function lentOf(
  method: Expression | undefined,
  receiver: Expression | undefined,
  given: readonly Expression[],
): LentMethod | undefined {
  if (method === undefined || receiver === undefined) return undefined;
  const native = nativeNameOf(method);
  // What `TextDecoder.prototype` answers of a key the compile cannot read is taken for `decode`.
  const name =
    memberNameOf(method) ??
    (CHANGING_FUNCTIONS.has(native) ? native.split('.', 2)[1] : nativeReceiverName(method)) ??
    (borrowedDecode(method) ? 'decode' : undefined);
  return name === undefined ? undefined : { given, method: name, receiver, source: method };
}

/** Only a selected source-known native prototype path names an aliased receiver method. */
function nativeReceiverName(method: Expression): string | undefined {
  return nativeReceiverMethod(nativeCallableSource(method).path);
}

/** A proven native prototype receiver follows the same receiver-sensitive writer checks. */
export function nativeReceiverChanges(
  path: readonly string[] | undefined,
  receiver: Expression,
): boolean {
  const method = nativeReceiverMethod(path);
  return method !== undefined && changes(method, receiver);
}

/** Only the existing closed native owner set supplies a selected prototype method. */
function nativeReceiverMethod(path: readonly string[] | undefined): string | undefined {
  return path?.length === NATIVE_PATH.parts &&
    path[1] === 'prototype' &&
    NATIVE_PROTOTYPES.has(path[0] ?? '')
    ? path[2]
    : undefined;
}

/** What a pattern's name is declared of, through other names; itself where it shows none. */
function patternValue(node: Expression): Expression {
  let value = unwrapped(node);
  const seen = new Set<Expression>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const declared = initializerOf(value);
    if (declared === undefined) {
      break;
    }
    value = unwrapped(declared);
  }
  return value;
}
