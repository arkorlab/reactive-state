import {
  type CallExpression,
  type Expression,
  isBinaryExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isSpreadElement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix, framedPossibleArguments } from './framed-keys.ts';
import { framedNativeArguments, framedUnresolvedCall } from './framed-native-arguments.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { argumentValues, nativeArgumentAt } from './native-call-arguments.ts';
import { assignArguments } from './write-assign-members.ts';
import { spreadElements } from './write-spread-elements.ts';

const COLLECTION_MUTATORS: ReadonlySet<string> = new Set([
  'add',
  'fill',
  'push',
  'set',
  'splice',
  'unshift',
]);
const BORROWED_MAP_SETTERS = new Set(['Map.prototype.set', 'WeakMap.prototype.set']);
const BORROWED_SINGLE_VALUE = new Set([
  'Array.prototype.fill',
  'Set.prototype.add',
  'WeakSet.prototype.add',
]);
const BORROWED_SPLICE = new Set(['Array.prototype.splice']);
const BORROWED_MUTATORS = new Set([
  ...BORROWED_MAP_SETTERS,
  ...BORROWED_SINGLE_VALUE,
  ...BORROWED_SPLICE,
  'Array.prototype.push',
  'Array.prototype.unshift',
]);

interface CollectionCall {
  readonly receiver: Expression;
  readonly values: readonly Expression[];
  readonly returnsReceiver: boolean;
  readonly copiesMembers?: true;
  readonly directMethod?: string;
}

interface BorrowedArguments {
  readonly args: readonly Expression[] | undefined;
  readonly applied?: Expression | undefined;
}

const BORROWED_INPUTS = new WeakMap<CallExpression, CollectionCall | null>();

/** An unread spread keeps its carrier and any elements written in the array it may spread. */
function spreadValues(value: Expression): readonly Expression[] {
  return [value, ...spreadElements(value)];
}

function insertedArguments(given: readonly Expression[]): readonly Expression[] {
  return given.flatMap((value) =>
    isSpreadElement(value) ? spreadValues(value.expression) : [value],
  );
}

function insertedAt(
  call: CallExpression,
  given: readonly Expression[],
  slot: number,
): readonly Expression[] {
  return nativeArgumentAt(call, given, slot).flatMap((value) =>
    isSpreadElement(value.parent) ? spreadValues(value) : [value],
  );
}

/** The first two proved runtime positions of native splice are controls, even through a spread. */
function spliceInsertions(
  call: CallExpression,
  given: readonly Expression[],
): readonly Expression[] {
  let controls = 2;
  for (const [index, argument] of given.entries()) {
    if (controls === 0) return insertedArguments(given.slice(index));
    if (!isSpreadElement(argument)) {
      controls -= 1;
      continue;
    }
    const prefix = framedArgumentPrefix(call, [argument], Infinity);
    if (prefix.unknown || prefix.alternatives !== undefined) {
      const known = prefix.knownLength ?? prefix.values.length;
      if (known < controls) return insertedArguments(given.slice(index));
      const tail = unreadSpliceTail(prefix, argument.expression, controls);
      return [...tail, ...insertedArguments(given.slice(index + 1))];
    }
    if (prefix.values.length > controls) {
      return [...prefix.values.slice(controls), ...insertedArguments(given.slice(index + 1))];
    }
    controls -= prefix.values.length;
  }
  return [];
}

/** A known control position excludes its occurrence, while a later use can still supply data. */
function unreadSpliceTail(
  prefix: ReturnType<typeof framedArgumentPrefix>,
  carrier: Expression,
  controls: number,
): readonly Expression[] {
  const excluded = new Set(prefix.values.slice(0, controls));
  return [
    ...prefix.values.slice(controls),
    ...framedPossibleArguments(prefix),
    ...spreadElements(carrier).filter((value) => !excluded.has(value)),
  ];
}

/** A proven native array method retains only its possible insertion arguments. */
function collectionMethodInputs(
  call: CallExpression,
  receiver: Expression,
  method: string,
): readonly Expression[] {
  if (
    (method === 'fill' || method === 'splice') &&
    framedWrittenArray(receiver, true) !== undefined
  ) {
    return method === 'fill'
      ? insertedAt(call, call.arguments, 0)
      : spliceInsertions(call, call.arguments);
  }
  return insertedArguments(call.arguments);
}

/** A borrowed native mutator stores the method's inputs on its explicit receiver. */
function borrowedWrite(
  call: CallExpression,
  target: Expression,
  receiver: Expression,
  input: BorrowedArguments,
): CollectionCall {
  const map = framedNativeConstructor(target, BORROWED_MAP_SETTERS);
  const returnsReceiver = map || framedNativeConstructor(target, BORROWED_SINGLE_VALUE);
  const { args, applied } = input;
  if (args === undefined) {
    return {
      receiver,
      values: applied === undefined ? [] : spreadValues(applied),
      returnsReceiver,
    };
  }
  const slots = map ? [0, 1] : [0];
  if (returnsReceiver) {
    const values = slots.flatMap((slot) => insertedAt(call, args, slot));
    return { receiver, values, returnsReceiver };
  }
  const values = framedNativeConstructor(target, BORROWED_SPLICE)
    ? spliceInsertions(call, args)
    : insertedArguments(args);
  return { receiver, values, returnsReceiver };
}

/** Resolve native call/apply arguments, keeping an unresolved applied list whole. */
function borrowedCollectionInputs(
  call: CallExpression,
  target: Expression,
): CollectionCall | undefined {
  const native = framedNativeArguments(call, BORROWED_MUTATORS);
  if (native === undefined) {
    const unresolved = framedUnresolvedCall(call, BORROWED_MUTATORS);
    return unresolved === undefined
      ? undefined
      : borrowedWrite(call, target, unresolved.receiver, unresolved);
  }
  const slot = globalPathOf(unwrapped(call.expression))?.join('.') === 'Reflect.apply' ? 1 : 0;
  const receiver = framedArgumentPrefix(call, call.arguments, slot + 1, false).values[slot];
  if (receiver === undefined) return undefined;
  return borrowedWrite(call, native.target, receiver, native);
}

/** A native copy keeps the possible contents of each source on its destination. */
function copiedCollectionInputs(
  call: CallExpression,
  callee: Expression,
): CollectionCall | undefined {
  const given =
    assignArguments(call) ??
    (globalPathOf(callee)?.join('.') === 'Object.assign' ? call.arguments : []);
  const [receiver, ...sources] = given;
  if (receiver === undefined || isSpreadElement(receiver)) return undefined;
  return { receiver, values: argumentValues(sources), returnsReceiver: true, copiesMembers: true };
}

/** The receiver and the arguments of a mutating collection call. */
export function mutatorCallInputs(call: CallExpression): CollectionCall | undefined {
  const callee = unwrapped(call.expression);
  const method = frameMemberName(callee);
  if (
    method === 'assign' ||
    method === 'call' ||
    method === 'apply' ||
    isIdentifier(callee) ||
    (isBinaryExpression(callee) && callee.operatorToken.kind === SyntaxKind.CommaToken)
  ) {
    const copied = copiedCollectionInputs(call, callee);
    if (copied !== undefined) return copied;
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  if (method === 'call' || method === 'apply') {
    const known = BORROWED_INPUTS.get(call);
    if (known !== undefined) return known ?? undefined;
    const borrowed = borrowedCollectionInputs(call, callee.expression);
    BORROWED_INPUTS.set(call, borrowed ?? null);
    return borrowed;
  }
  if (method === undefined || !COLLECTION_MUTATORS.has(method)) return undefined;
  return {
    receiver: callee.expression,
    values: collectionMethodInputs(call, callee.expression, method),
    directMethod: method,
    returnsReceiver: method === 'set' || method === 'add' || method === 'fill',
  };
}
