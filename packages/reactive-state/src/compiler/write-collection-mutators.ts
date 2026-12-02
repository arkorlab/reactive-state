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
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments, framedUnresolvedCall } from './framed-native-arguments.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import {
  argumentValues,
  nativeArgumentAt,
  nativeSpliceArguments,
} from './native-call-arguments.ts';
import { assignArguments } from './write-assign-members.ts';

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
}

interface BorrowedArguments {
  readonly args: readonly Expression[] | undefined;
  readonly applied?: Expression | undefined;
}

const BORROWED_INPUTS = new WeakMap<CallExpression, CollectionCall | null>();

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
      ? nativeArgumentAt(call, call.arguments, 0)
      : argumentValues(nativeSpliceArguments(call.arguments));
  }
  return argumentValues(call.arguments);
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
    return { receiver, values: applied === undefined ? [] : [applied], returnsReceiver };
  }
  const slots = map ? [0, 1] : [0];
  if (returnsReceiver) {
    const values = slots.flatMap((slot) => nativeArgumentAt(call, args, slot));
    return { receiver, values, returnsReceiver };
  }
  const inserted = framedNativeConstructor(target, BORROWED_SPLICE)
    ? nativeSpliceArguments(args)
    : args;
  return { receiver, values: argumentValues(inserted), returnsReceiver };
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
    returnsReceiver: method === 'set' || method === 'add' || method === 'fill',
  };
}
