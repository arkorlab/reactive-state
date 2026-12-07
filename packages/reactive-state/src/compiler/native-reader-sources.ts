import {
  type CallExpression,
  type Expression,
  type Identifier,
  type Node,
  isCallExpression,
  isConstructorDeclaration,
  isSpreadElement,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { bodyFactory } from './body-makers.ts';
import { bodyOwner } from './body-owners.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { memberEntries } from './class-member-entries.ts';
import { constructedBodyMayChange, mayHaveBody } from './clone-body-streams.ts';
import { constructorCallables } from './constructor-callables.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedPossibleSubclassChain, framedSubclassChain } from './framed-constructors.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedCallReturns } from './framed-values.ts';
import { objectMethods } from './held-object-methods.ts';
import { BODY_CLONES, BODY_TYPES } from './native-body-consumers.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { delegatedCloneAnswers } from './native-reader-clone-methods.ts';
import {
  explicitNativeReaderOwner,
  readsNativeBodyMember,
  returnsReplacement,
} from './native-reader-explicit-subclass.ts';
import { generatorReaderReceivers } from './native-reader-generator-receivers.ts';
import { bodyPrototypeClasses } from './native-reader-members.ts';
import { bodyConstructionTargets, returnedBodyValues } from './native-reader-returned-bodies.ts';
import { receiverSources } from './receiver-sources.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

/** Native readers selected from a source-written body's stream retain possible consumption writes. */

const READER_CHANGES: ReadonlySet<string> = new Set(['cancel', 'read']);
const CONSTRUCTS: ReadonlySet<string> = new Set(['Reflect.construct']);
const REFLECTS: ReadonlySet<string> = new Set(['Reflect']);

/** A reader factory keeps its original body owner independently of the request-time import path. */
export function nativeReaderFactory(callee: Expression, method: string): boolean {
  if (!READER_CHANGES.has(method)) return false;
  const source = nativeCallableSource(callee).source;
  if (
    (!isPropertyAccessExpression(source) && !isElementAccessExpression(source)) ||
    frameMemberName(source) !== 'getReader'
  )
    return false;
  const owner = bodyOwner(source.expression);
  return owner !== undefined && nativeBodyOwner(owner);
}

/** Borrowed native reader factories preserve their explicitly supplied body stream. */
export function nativeBorrowedReader(source: Expression, method: string): boolean {
  if (!READER_CHANGES.has(method) || !isCallExpression(source)) return false;
  const borrowed = borrowedTextCall(source);
  const receivers =
    borrowed?.path.join('.') === 'ReadableStream.prototype.getReader'
      ? [borrowed.receiver]
      : boundReaderReceivers(source);
  return receivers.some((receiver) => {
    const owner = bodyOwner(receiver);
    return owner !== undefined && nativeBodyOwner(owner);
  });
}

/** Invoked bindings retain possible native factory receivers through source aliases and rebindings. */
function boundReaderReceivers(call: CallExpression): readonly Expression[] {
  const target = wrappedBoundTarget(call) ?? call.expression;
  const pending: { readonly value: Expression; readonly binding?: CallExpression }[] = [
    { value: target },
  ];
  const seen = new Map<Expression, Set<CallExpression | undefined>>();
  const receivers: Expression[] = [];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const value = unwrapped(current.value);
    const bindings = seen.get(value) ?? new Set<CallExpression | undefined>();
    if (bindings.has(current.binding)) continue;
    bindings.add(current.binding);
    seen.set(value, bindings);
    if (
      current.binding !== undefined &&
      nativeCallableSource(value).path?.join('.') === 'ReadableStream.prototype.getReader'
    ) {
      const prefix = framedArgumentPrefix(current.binding, current.binding.arguments, 1);
      receivers.push(...prefix.values, ...(prefix.alternatives ?? []));
      if (prefix.unknown && prefix.values.length === 0)
        receivers.push(...generatorReaderReceivers(current.binding));
    }
    const bound = boundCallOf({ expression: value });
    if (bound !== undefined) pending.push({ value: bound.source, binding: bound.binding });
    for (const selected of selectedBodySources(value)) {
      pending.push({
        value: selected,
        ...(current.binding !== undefined && { binding: current.binding }),
      });
    }
  }
  return receivers;
}

/** Direct cancellation of a selected native body stream disturbs its original body owner. */
export function nativeBodyStreamReceiver(receiver: Expression, method: string): boolean {
  if (method !== 'cancel') return false;
  const owner = bodyOwner(nativeCallableSource(receiver).source);
  return owner !== undefined && nativeBodyOwner(owner);
}

/** Whole constants and selected own receiver values keep the native body's original lexical source. */
export function nativeBodyOwner(expression: Expression, method?: string): boolean {
  const pending: { value: Expression; selection: string | null | undefined }[] = [
    { value: expression, selection: method },
  ];
  const seen = new Map<Expression, Set<string | null | undefined>>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = nativeCallableSource(next.value).source;
    const observations = seen.get(value) ?? new Set<string | null | undefined>();
    if (observations.has(next.selection)) continue;
    observations.add(next.selection);
    seen.set(value, observations);
    if (nativeBodyCreation(value, next.selection)) return true;
    pending.push(...returnedBodyValues(value, next.selection));
    if (isCallExpression(value)) {
      pending.push(...cloneReceivers(value, next.selection));
      for (const answer of localBodyReturns(value))
        pending.push({ value: answer, selection: next.selection });
    } else if (!isNewExpression(value)) {
      for (const source of selectedBodySources(value))
        pending.push({ value: source, selection: next.selection });
    }
  }
  return false;
}

const LOCAL_RETURNS = new WeakMap<CallExpression, readonly Expression[]>();

/** A local synchronous function returns the receiver constructed or passed at this invocation. */
function localBodyReturns(call: CallExpression): readonly Expression[] {
  const cached = LOCAL_RETURNS.get(call);
  if (cached !== undefined) return cached;
  const answers = framedCallReturns(call, frameDeclarationOf) ?? [];
  LOCAL_RETURNS.set(call, answers);
  return answers;
}

/** Selected original receiver sources exclude the expression already visited. */
function selectedBodySources(value: Expression): readonly Expression[] {
  const path = selectedBodyPath(value);
  return receiverSources(path.root, path.keys).filter(
    (selected): selected is Expression => isExpression(selected) && selected !== value,
  );
}

/** Original receivers of a direct or borrowed body clone remain possible native owners. */
function cloneReceivers(
  value: CallExpression,
  selection: string | null | undefined,
): readonly { value: Expression; selection: string | null | undefined }[] {
  const values: { value: Expression; selection: string | null | undefined }[] = [];
  const borrowed = borrowedTextCall(value);
  if (borrowed !== undefined && BODY_CLONES.has(borrowed.path.join('.')))
    values.push({ value: borrowed.receiver, selection: null });
  const bound = boundCallOf({ expression: wrappedBoundTarget(value) ?? value.expression });
  const receiver = bound?.binding.arguments[0];
  if (
    bound !== undefined &&
    receiver !== undefined &&
    !isSpreadElement(receiver) &&
    nativeCloneMethod(bound.source)
  )
    values.push({ value: receiver, selection: null });
  const callee = unwrapped(value.expression);
  if (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    frameMemberName(callee) === 'clone'
  ) {
    values.push({ value: callee.expression, selection: 'clone' });
    for (const answer of cloneAnswers(callee.expression)) values.push({ value: answer, selection });
  }
  return values;
}

/** A source-defined clone can create a body owner unrelated to the object on which it was called. */
function cloneAnswers(receiver: Expression): Expression[] {
  const values = [receiver, ...selectedBodySources(receiver)];
  const answers: Expression[] = [];
  const seen = new Set<Expression>();
  for (let value = values.pop(); value !== undefined; value = values.pop()) {
    const creation = nativeCallableSource(value).source;
    if (seen.has(creation)) continue;
    seen.add(creation);
    if (isObjectLiteralExpression(creation))
      answers.push(...delegatedCloneAnswers(objectMethods(creation)));
    for (const target of bodyConstructionTargets(creation))
      answers.push(...constructedCloneAnswers(target, creation));
    for (const returned of returnedBodyValues(creation, 'clone')) values.push(returned.value);
  }
  return answers;
}

/** Fields and constructor-installed methods can shadow the prototype clone on a constructed owner. */
function constructedCloneAnswers(target: Expression, creation: Expression): readonly Expression[] {
  const classes = framedPossibleSubclassChain(target, BODY_TYPES)?.classes;
  if (classes === undefined) return [];
  const replacement = classes.findIndex((declared) => {
    return declared.members.some(
      (member) => isConstructorDeclaration(member) && returnsReplacement(member),
    );
  });
  const methods = new Map<string, Node | readonly Node[]>();
  if (replacement === -1) {
    for (const declared of bodyPrototypeClasses(creation, classes).toReversed())
      memberEntries(declared, methods, { statics: false, fields: false });
  }
  const fields = replacement === -1 ? classes : classes.slice(0, replacement);
  for (const declared of fields.toReversed()) {
    memberEntries(declared, methods, { statics: false, fields: true });
    constructorCallables(declared, methods);
  }
  return delegatedCloneAnswers(
    methods,
    replacement === -1 ? bodyPrototypeClasses(creation, classes) : undefined,
  );
}

/** A bound instance method borrows the same clone as its direct native constructor or factory. */
function nativeCloneMethod(method: Expression): boolean {
  const { source, path } = nativeCallableSource(method);
  if (BODY_CLONES.has(path?.join('.') ?? '')) return true;
  if (
    (!isPropertyAccessExpression(source) && !isElementAccessExpression(source)) ||
    frameMemberName(source) !== 'clone'
  )
    return false;
  const owner = nativeCallableSource(source.expression).source;
  if (isNewExpression(owner))
    return BODY_TYPES.has(nativeCallableSource(owner.expression).path?.join('.') ?? '');
  return (
    isCallExpression(owner) &&
    bodyFactory(owner, (callee) => nativeCallableSource(callee).path?.join('.'))
  );
}

/** A call or apply wrapper retains the already bound callable as its original target. */
function wrappedBoundTarget(value: CallExpression): Expression | undefined {
  const callee = unwrapped(value.expression);
  if (nativeCallableSource(callee).path?.join('.') === 'Reflect.apply') return value.arguments[0];
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const key = frameMemberName(callee);
  return key === 'call' || key === 'apply' ? callee.expression : undefined;
}

/** A native construction and factory keep their separate original source-path membership checks. */
function nativeBodyCreation(value: Expression, method?: string | null): boolean {
  if (isNewExpression(value))
    return nativeBodyTarget(value.expression, value.arguments ?? [], value, method);
  return (
    isCallExpression(value) &&
    (bodyFactory(value, (source) => nativeCallableSource(source).path?.join('.')) ||
      reflectedBodyCreation(value, method))
  );
}

/** Fixed native reflected construction retains its original possible body-owner target. */
function reflectedBodyCreation(call: CallExpression, method?: string | null): boolean {
  const argumentsOf = nativePairArguments(call, CONSTRUCTS);
  const target = argumentsOf?.[0];
  const list = argumentsOf?.[1];
  return (
    target !== undefined && list !== undefined && nativeBodyTarget(target, [list], call, method)
  );
}

/**
 * A default local derived constructor retains its original native body owner and observations, and
 * owns no body to consume where its arguments show none, as the native class itself does not.
 */
function nativeBodyTarget(
  target: Expression,
  inputs: readonly Expression[],
  creation: Expression,
  method?: string | null,
): boolean {
  if (BODY_TYPES.has(nativeCallableSource(target).path?.join('.') ?? ''))
    return !isNewExpression(creation) || constructedBodyMayChange(creation);
  if (boundBodyTarget(target, inputs, creation)) return true;
  const chain = framedSubclassChain(target, BODY_TYPES);
  if (
    chain !== undefined &&
    chain.classes.every(
      (declared) => !declared.members.some((member) => isConstructorDeclaration(member)),
    ) &&
    readsNativeBodyMember(chain, creation, method)
  ) {
    return !isNewExpression(creation) || mayHaveBody(creation, chain.base);
  }
  return explicitNativeReaderOwner(
    framedPossibleSubclassChain(target, BODY_TYPES),
    creation,
    method,
  );
}

/** One unchanged native bound constructor keeps its Request or Response body identity. */
function boundBodyTarget(
  target: Expression,
  inputs: readonly Expression[],
  creation: Expression,
): boolean {
  if (!quietBoundCreation(creation) || !framedQuietInputs(inputs, BODY_TYPES)) return false;
  let source = nativeCallableSource(target).source;
  const seen = new Set<Expression>();
  const bindings: { source: Expression; binding: CallExpression }[] = [];
  while (isCallExpression(source) && !seen.has(source)) {
    seen.add(source);
    const bound = boundCallOf({ expression: source });
    if (bound === undefined || !framedQuietInputs(bound.binding.arguments, BODY_TYPES))
      return false;
    bindings.push(bound);
    if (framedNativeConstructor(bound.source, BODY_TYPES)) {
      const selected = new Set(bindings.map((each) => unwrapped(each.source)));
      const quietRead = (name: Identifier) => selected.has(name);
      return bindings.every((each) => {
        return (
          unchangedNativeBind(each.source, each.binding, BODY_TYPES, quietRead) &&
          unchangedNativeBind(each.source, creation, BODY_TYPES, quietRead)
        );
      });
    }
    source = nativeCallableSource(bound.source).source;
  }
  return false;
}

/** A reflected bound construction adds no custom newTarget or unexamined evaluated arguments. */
function quietBoundCreation(creation: Expression): boolean {
  if (!isCallExpression(creation)) return true;
  const target = creation.arguments[0];
  return (
    framedNativeConstructor(creation.expression, CONSTRUCTS) &&
    creation.arguments.length === 2 &&
    target !== undefined &&
    isIdentifier(unwrapped(target)) &&
    creation.arguments.every((argument) => !isSpreadElement(argument)) &&
    unchangedNativeBind(creation.expression, creation, REFLECTS)
  );
}

/** Fixed members retain their own keys; an unresolved key keeps the source selector conservative. */
function selectedBodyPath(expression: Expression): {
  readonly root: Expression;
  readonly keys: readonly (string | undefined)[];
} {
  const keys: (string | undefined)[] = [];
  let root = unwrapped(expression);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root)) {
    keys.unshift(frameMemberName(root));
    root = unwrapped(root.expression);
  }
  return { root, keys };
}
