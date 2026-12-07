import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  type ElementAccessExpression,
  type PropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { argumentArrayExposed } from './framed-array-exposure.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix, framedPossibleArguments } from './framed-keys.ts';
import { framedNativeArguments, framedUnresolvedCall } from './framed-native-arguments.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { constantOrigin, framedNativeConstructor } from './framed-sources.ts';
import { argumentValues, nativeArgumentAt } from './native-call-arguments.ts';
import { storedValue } from './native-prototype-lent-uses.ts';
import { useOf } from './uses.ts';
import { assignArguments } from './write-assign-members.ts';
import { collectionIdentity } from './write-collection-identity.ts';
import {
  collectionOverrides,
  overrideWrite,
  type CollectionOverride,
} from './write-collection-overrides.ts';
import {
  type CapturedInputs,
  capturedInputs,
  type ForwardedInputs,
  forwardedApply,
  forwardedCall,
} from './write-forwarded-inputs.ts';
import { membersGiven } from './write-members.ts';
import { spreadElements, spreadValues } from './write-spread-elements.ts';

const COLLECTION_MUTATORS: ReadonlySet<string> = new Set([
  'add',
  'fill',
  'push',
  'set',
  'splice',
  'unshift',
]);
const ARRAY_MUTATORS: ReadonlySet<string> = new Set(['fill', 'push', 'splice', 'unshift']);
const ARRAY = new Set(['Array']);
const ARRAY_MUTATOR_CONTROLS: ReadonlySet<string> = new Set(['fill', 'splice']);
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
  readonly receivers: readonly Expression[];
  readonly values: readonly Expression[];
  readonly returnsReceiver: boolean;
  readonly copiesMembers?: true;
  readonly directMethod?: string;
}

interface BorrowedArguments {
  readonly args: readonly Expression[] | undefined;
  readonly applied?: Expression | undefined;
}

const MUTATOR_INPUTS = new WeakMap<CallExpression, CollectionCall | null>();

type StoredInputs = 'pair' | 'single' | 'insertions' | 'all' | 'unknown';

interface BoundMutator extends CapturedInputs {
  readonly receivers: readonly Expression[];
  readonly stored: StoredInputs | CollectionOverride;
}

const BOUND_MUTATORS = new WeakMap<CallExpression, BoundMutator | null>();

/** These categories select the arguments the native actually stores and whether it returns its receiver. */
function prototypeInputs(target: Expression): StoredInputs {
  if (framedNativeConstructor(target, BORROWED_MAP_SETTERS)) return 'pair';
  if (framedNativeConstructor(target, BORROWED_SINGLE_VALUE)) return 'single';
  return framedNativeConstructor(target, BORROWED_SPLICE) ? 'insertions' : 'all';
}

/** A bound call can capture the prototype method from the native allocation held at that read. */
function boundInputsOf(target: Expression): Pick<BoundMutator, 'stored'> | undefined {
  if (framedNativeConstructor(target, BORROWED_MUTATORS))
    return { stored: prototypeInputs(target) };
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return undefined;
  const method = frameMemberName(target);
  if (method === undefined || !COLLECTION_MUTATORS.has(method)) return undefined;
  const native = receiverMutator(target.expression, method);
  if (native === undefined) return undefined;
  const override = collectionOverrides(target.expression, method, target.parent);
  return { stored: override ?? (native.exact ? native.stored : 'unknown') };
}

/** A mutable name can reach several allocations; any compatible native method can store its inputs. */
function receiverMutator(
  receiver: Expression,
  method: string,
): { stored: StoredInputs; exact: boolean } | undefined {
  const { known, unread, bindings } = collectionIdentity(receiver);
  const members = [...known].map((value) => allocationInputs(value, method));
  const stored = members.find((input) => input !== undefined);
  if (stored === undefined) return undefined;
  const exact =
    !unread &&
    members.every((input) => input === stored) &&
    !argumentArrayExposed(receiver, bindings, readsArrayLength, true);
  return { stored, exact };
}

/** Reading the own length of a native array passes on a number and leaves its methods unchanged. */
function readsArrayLength(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) return false;
  if (
    parent.expression !== at ||
    frameMemberName(parent) !== 'length' ||
    storedValue(parent) !== undefined
  )
    return false;
  const { known, unread } = collectionIdentity(name);
  return (
    !unread &&
    [...known].every((value) => {
      return (
        isArrayLiteralExpression(value) ||
        (isNewExpression(value) && framedNativeConstructor(value.expression, ARRAY))
      );
    })
  );
}

function allocationInputs(source: Expression, method: string): StoredInputs | undefined {
  const ctor = isNewExpression(source)
    ? (constantOrigin(source.expression) ?? unwrapped(source.expression))
    : undefined;
  const name = isArrayLiteralExpression(source) ? 'Array' : ctor && globalPathOf(ctor)?.join('.');
  if (name === undefined || !BORROWED_MUTATORS.has(`${name}.prototype.${method}`)) return undefined;
  if (method === 'set') return 'pair';
  if (method === 'fill' || method === 'add') return 'single';
  return method === 'splice' ? 'insertions' : 'all';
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
function nativeArrayInputs(call: CallExpression, method: string): readonly Expression[] {
  if (method === 'fill') return insertedAt(call, call.arguments, 0);
  if (method === 'splice') return spliceInsertions(call, call.arguments);
  return insertedArguments(call.arguments);
}

function collectionMethodInputs(
  call: CallExpression,
  receiver: Expression,
  method: string,
): readonly Expression[] {
  if (
    ARRAY_MUTATOR_CONTROLS.has(method) &&
    framedWrittenArray(receiver, readsArrayLength) !== undefined
  ) {
    return nativeArrayInputs(call, method);
  }
  return insertedArguments(call.arguments);
}

/** A borrowed native mutator stores the method's inputs on its explicit receiver. */
function borrowedWrite(
  call: CallExpression,
  stored: StoredInputs,
  receivers: readonly Expression[],
  input: BorrowedArguments,
): CollectionCall {
  const map = stored === 'pair';
  const returnsReceiver = map || stored === 'single' || stored === 'unknown';
  const { args, applied } = input;
  if (args === undefined) {
    return {
      receivers,
      values: applied === undefined ? [] : spreadValues(applied),
      returnsReceiver,
    };
  }
  if (stored === 'unknown') return { receivers, values: insertedArguments(args), returnsReceiver };
  const slots = map ? [0, 1] : [0];
  if (returnsReceiver) {
    const values = slots.flatMap((slot) => insertedAt(call, args, slot));
    return { receivers, values, returnsReceiver };
  }
  const values = stored === 'insertions' ? spliceInsertions(call, args) : insertedArguments(args);
  return { receivers, values, returnsReceiver };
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
      : borrowedWrite(call, prototypeInputs(target), [unresolved.receiver], unresolved);
  }
  const slot = globalPathOf(unwrapped(call.expression))?.join('.') === 'Reflect.apply' ? 1 : 0;
  const receiver = framedArgumentPrefix(call, call.arguments, slot + 1, false).values[slot];
  if (receiver === undefined) return undefined;
  return borrowedWrite(call, prototypeInputs(native.target), [receiver], native);
}

function mutatorBinding(expression: Expression): BoundMutator | undefined {
  const binding = constantOrigin(expression);
  if (binding === undefined || !isCallExpression(binding)) return undefined;
  let frame = BOUND_MUTATORS.get(binding);
  if (frame === undefined) {
    frame = boundMutator(binding) ?? null;
    BOUND_MUTATORS.set(binding, frame);
  }
  return frame ?? undefined;
}

/** Each bind captures its arguments then. Rebinding only appends arguments to the original receiver. */
function boundCollectionInputs(
  call: CallExpression,
  frame: BoundMutator,
  forwarded: ForwardedInputs,
): CollectionCall {
  const { fixed, uncertain, possible, stored, receivers } = frame;
  const args = uncertain ? fixed : [...fixed, ...forwarded.args];
  if (typeof stored !== 'string') {
    const extra = [
      ...possible,
      ...(uncertain ? insertedArguments(forwarded.args) : []),
      ...(forwarded.possible ?? []),
    ];
    return { receivers, ...overrideWrite(stored, { call, args, extra }) };
  }
  const write = borrowedWrite(call, stored, receivers, { args });
  if (!uncertain && forwarded.possible === undefined) return write;
  const consumed = stored === 'pair' ? 2 : 1;
  if (stored !== 'unknown' && write.returnsReceiver && args.length >= consumed) return write;
  return {
    ...write,
    values: [
      ...write.values,
      ...possible,
      ...(uncertain ? insertedArguments(forwarded.args) : []),
      ...(forwarded.possible ?? []),
    ],
  };
}

/** Forward a wrapper's arguments while leaving the bound receiver on the original bind. */
function wrappedBoundCollectionInputs(
  call: CallExpression,
  callee: PropertyAccessExpression | ElementAccessExpression,
  method: 'call' | 'apply',
): CollectionCall | undefined {
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = framedArgumentPrefix(call, call.arguments, 1, false);
    const [value] = target.values;
    const frame = value === undefined || target.unknown ? undefined : mutatorBinding(value);
    return frame === undefined
      ? undefined
      : boundCollectionInputs(call, frame, forwardedApply(call, 2));
  }
  const target = unwrapped(callee.expression);
  const frame = mutatorBinding(target);
  if (frame === undefined) return undefined;
  if (
    isIdentifier(target) &&
    membersGiven(target).some(({ path }) => path[0] === method || path[0] === undefined) &&
    framedQuietSource(target, true) === undefined
  )
    return undefined;
  return boundCollectionInputs(
    call,
    frame,
    method === 'call' ? forwardedCall(call) : forwardedApply(call, 1),
  );
}

/** Cache the original receiver and bound slots independently of the eventual call sites. */
function boundMutator(binding: CallExpression): BoundMutator | undefined {
  const bindings = new Set<CallExpression>();
  let target: Expression = binding;
  while (isCallExpression(target)) {
    const bound = boundCallOf({ expression: target });
    if (bound === undefined || bindings.has(bound.binding)) return undefined;
    bindings.add(bound.binding);
    target = constantOrigin(bound.source) ?? unwrapped(bound.source);
  }
  const inputs = boundInputsOf(target);
  if (inputs === undefined) return undefined;
  const ordered = [...bindings].toReversed();
  const first = ordered[0];
  if (first === undefined) return undefined;
  const receivers = [...new Set(nativeArgumentAt(first, first.arguments, 0))];
  return receivers.length === 0 ? undefined : { receivers, ...inputs, ...capturedInputs(ordered) };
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
  return {
    receivers: [receiver],
    values: argumentValues(sources),
    returnsReceiver: true,
    copiesMembers: true,
  };
}

/** The receiver and the arguments of a mutating collection call. */
export function mutatorCallInputs(call: CallExpression): CollectionCall | undefined {
  const known = MUTATOR_INPUTS.get(call);
  if (known !== undefined) return known ?? undefined;
  const result = collectionCallInputs(call);
  MUTATOR_INPUTS.set(call, result ?? null);
  return result;
}

/** Native borrowing supplies a known mutator; a direct method needs its own receiver proof. */
export function nativeMutationValues(
  call: CallExpression,
  indexed: readonly Expression[],
  forwarded?: (receiver: Expression) => boolean,
): readonly Expression[] {
  const mutation = mutatorCallInputs(call);
  if (mutation === undefined || mutation.copiesMembers === true) return [];
  const { directMethod, receivers } = mutation;
  if (directMethod === undefined) return indexed;
  const [receiver] = receivers;
  if (receiver !== undefined && framedWrittenArray(receiver) !== undefined) {
    // The indexed inputs already distinguish exposed arrays from a proved native method.
    return ARRAY_MUTATORS.has(directMethod) &&
      collectionOverrides(receiver, directMethod, call.expression) === undefined
      ? indexed
      : [];
  }
  if (
    receiver !== undefined &&
    ARRAY_MUTATOR_CONTROLS.has(directMethod) &&
    forwarded?.(receiver) === true
  )
    return collectionOverrides(receiver, directMethod, call.expression) === undefined
      ? nativeArrayInputs(call, directMethod)
      : [];
  if (forwarded !== undefined) return indexed;
  return directValues(call, directMethod, receiver, indexed);
}

function directValues(
  call: CallExpression,
  directMethod: string,
  receiver: Expression | undefined,
  indexed: readonly Expression[],
): readonly Expression[] {
  if (
    receiver === undefined ||
    collectionOverrides(receiver, directMethod, call.expression) !== undefined
  )
    return [];
  const native = receiverMutator(receiver, directMethod);
  if (native === undefined) return [];
  return native.exact
    ? borrowedWrite(call, native.stored, [receiver], { args: call.arguments }).values
    : indexed;
}

function collectionCallInputs(call: CallExpression): CollectionCall | undefined {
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
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) {
    const frame = mutatorBinding(callee);
    return frame === undefined
      ? undefined
      : boundCollectionInputs(call, frame, { args: call.arguments });
  }
  if (method === 'call' || method === 'apply')
    return (
      wrappedBoundCollectionInputs(call, callee, method) ??
      borrowedCollectionInputs(call, callee.expression)
    );
  if (method === undefined || !COLLECTION_MUTATORS.has(method)) return undefined;
  return {
    receivers: [callee.expression],
    values: collectionMethodInputs(call, callee.expression, method),
    directMethod: method,
    returnsReceiver: method === 'set' || method === 'add' || method === 'fill',
  };
}
