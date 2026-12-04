import {
  type ArrayLiteralExpression,
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isArrowFunction,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExpression,
  isExpressionStatement,
  isGetAccessorDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import {
  accessorExecutions,
  compareAccessorOrder,
  visitSetterChildren,
} from './array-accessor-execution.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { candidatesOf } from './class-candidates.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { functionNodes } from './cross-functions.ts';
import { methodsAt } from './cross-methods.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix, framedKeyNames } from './framed-keys.ts';
import { constantOrigin } from './framed-sources.ts';
import { methodWritesThis } from './held-methods.ts';
import { isInvocation } from './method-invocations.ts';
import { selectedValue } from './middleware-selections.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import type { ReceiverProjection } from './receiver-method-calls.ts';
import { isTypeOnly } from './scope.ts';
import { receiverPath } from './this-aliases.ts';
import { memberName } from './write-declarations.ts';
import { consumedStream } from './written-streams.ts';
import { writtenArgumentBy, writtenBy } from './written.ts';

/** Source-installed setters invoke writes below a local array's otherwise independent shell. */

interface Definition {
  readonly call: CallExpression;
  readonly target: Expression;
  readonly keys: readonly string[] | undefined;
  readonly descriptor: Expression | undefined;
  readonly throwing: boolean;
  readonly pending?: boolean;
  readonly setter: Expression | undefined;
}

interface NativeCall {
  readonly native: string;
  readonly given: readonly Expression[];
  readonly direct: boolean;
}

interface ForwardedCall {
  readonly receiver: Expression | undefined;
  readonly source: Expression;
  readonly given: readonly Expression[];
}

interface Context {
  readonly target: Expression;
  readonly receiver: Expression;
  readonly operation: Node;
}

const DEFINITIONS = new WeakMap<SourceFile, readonly Definition[]>();
const SINGLE = new Set(['Object.defineProperty', 'Reflect.defineProperty']);
const NATIVE = {
  assign: 'Object.assign',
  defineMany: 'Object.defineProperties',
  set: 'Reflect.set',
} as const;
const NATIVE_CALLS = new Set([...SINGLE, NATIVE.assign, NATIVE.defineMany, NATIVE.set]);
const SLOTS = { reflectSetReceiver: 3 } as const;
const LEGACY_SETTER = 'Object.prototype.__defineSetter__';

/** A source array's selected installed setter writes one of its retained elements at this operation. */
export function installedArrayWrite(receiver: Expression, operation: Node): boolean {
  const keys = dispatchKeys(operation);
  if (keys?.length === 0) return false;
  const target = dispatchTarget(receiver, operation);
  if (target === undefined) return false;
  const arrays = arraysOf(target);
  if (arrays.length === 0) return false;
  const definitions = orderedDefinitions(receiver.getSourceFile(), operation).filter((definition) =>
    arraysOf(definition.target).some((array) => arrays.includes(array)),
  );
  const context = { target, receiver, operation };
  if (keys === undefined)
    return definitions.some((definition) => definitionWrites(definition, context));
  return keys.some((key) => selectedSetterWrites(definitions, key, context));
}

/** Positive helper order is separate from the original call used for definite replacement proof. */
function orderedDefinitions(source: SourceFile, operation: Node): readonly Definition[] {
  const owner = ownerOf(operation);
  const reached = accessorExecutions(source, operation, owner);
  const ordered: { readonly definition: Definition; readonly order: readonly number[] }[] = [];
  for (const definition of definitionsOf(source)) {
    const scope = ownerOf(definition.call);
    const execution = reached.get(definition.call);
    const before =
      scope === owner
        ? definition.call.end <= operation.pos
        : isSourceFile(scope) && !isSourceFile(owner);
    if (execution === undefined && !before) continue;
    const phase = scope !== owner && isSourceFile(scope) ? 0 : 1;
    ordered.push({
      definition: { ...definition, pending: execution?.complete === false },
      order: execution?.order ?? [phase, definition.call.end],
    });
  }
  ordered.sort((left, right) => compareAccessorOrder(left.order, right.order));
  return ordered.map((each) => each.definition);
}

/** Whole lexical aliases retain the original array AST; helper answers establish no array source. */
function arraysOf(value: Expression): readonly ArrayLiteralExpression[] {
  return candidatesOf(value).values.filter((node) => isArrayLiteralExpression(node));
}

/** Each immutable source tree's native descriptor installations, rather than a scan per operation. */
function definitionsOf(source: SourceFile): readonly Definition[] {
  const cached = DEFINITIONS.get(source);
  if (cached !== undefined) return cached;
  const found: Definition[] = [];
  const skips = browserOnlyIn(source);
  const pending: Node[] = [...source.statements];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (skips(node) || isTypeOnly(node)) continue;
    if (isCallExpression(node)) found.push(...definitionsAt(node));
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  found.sort((left, right) => left.call.pos - right.call.pos);
  DEFINITIONS.set(source, found);
  return found;
}

/** Native singular descriptors and literal descriptor-map entries retain their target and key. */
function definitionsAt(call: CallExpression): readonly Definition[] {
  const legacy = legacyDefinition(call);
  if (legacy !== undefined) return [legacy];
  const invoked = nativeCall(call);
  const native = invoked?.native ?? '';
  if (invoked === undefined || (native !== NATIVE.defineMany && !SINGLE.has(native))) return [];
  const prefix = framedArgumentPrefix(call, invoked.given, Infinity);
  const [target, key, descriptor] = prefix.values;
  if (target === undefined) return [];
  // A positive wrapper source proves no unchanged caller or successful descriptor replacement.
  const base = {
    call,
    target,
    setter: undefined,
    throwing: invoked.direct && native !== 'Reflect.defineProperty',
  };
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0)
    return [{ ...base, keys: undefined, descriptor: undefined }];
  if (SINGLE.has(native))
    return [{ ...base, keys: key === undefined ? undefined : framedKeyNames(key), descriptor }];
  const map = key === undefined ? undefined : selectedValue(key);
  if (map === undefined || !isObjectLiteralExpression(map))
    return [{ ...base, keys: undefined, descriptor: undefined }];
  return map.properties
    .filter((property): boolean => !isPrototypeEntry(property))
    .map((property) => {
      const named = isSpreadAssignment(property) ? undefined : memberName(property.name);
      let value: Expression | undefined;
      if (isPropertyAssignment(property)) value = property.initializer;
      else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
        value = property.name;
      return { ...base, keys: named === undefined ? undefined : [named], descriptor: value };
    });
}

/** A legacy installer uses this as its target and keeps key and callable as ordinary arguments. */
function legacyDefinition(call: CallExpression): Definition | undefined {
  const callee = unwrapped(call.expression);
  let invoked: ForwardedCall | undefined;
  if (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    frameMemberName(callee) === '__defineSetter__' &&
    arraysOf(callee.expression).length > 0
  )
    invoked = { source: callee, receiver: callee.expression, given: call.arguments };
  else {
    const forwarded = borrowedCall(call) ?? boundArguments(call);
    if (
      forwarded === undefined ||
      nativeCallableSource(forwarded.source).path?.join('.') !== LEGACY_SETTER
    )
      return undefined;
    invoked = forwarded;
  }
  const target = invoked.receiver;
  if (target === undefined) return undefined;
  const prefix = framedArgumentPrefix(call, invoked.given, Infinity);
  const [key, setter] = prefix.values;
  return {
    call,
    target,
    descriptor: undefined,
    setter,
    throwing: false,
    keys:
      key === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
        ? undefined
        : framedKeyNames(key),
  };
}

/** Source-known native wrappers retain positive operations, never definite replacement history. */
function nativeCall(call: CallExpression): NativeCall | undefined {
  const native = nativeCallableSource(call.expression).path?.join('.') ?? '';
  if (NATIVE_CALLS.has(native)) return { native, given: call.arguments, direct: true };
  const forwarded = borrowedCall(call) ?? boundArguments(call);
  if (forwarded === undefined) return undefined;
  const selected = nativeCallableSource(forwarded.source).path?.join('.') ?? '';
  return NATIVE_CALLS.has(selected)
    ? { native: selected, given: forwarded.given, direct: false }
    : undefined;
}

/** Fixed wrapper arguments keep the native target separate from its ignored explicit receiver. */
function borrowedCall(call: CallExpression): ForwardedCall | undefined {
  const callee = unwrapped(call.expression);
  const prefix = framedArgumentPrefix(call, call.arguments, Infinity);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const given = prefix.values;
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const source = given[0];
    const list = given[2];
    return source === undefined || list === undefined
      ? undefined
      : appliedCall(call, source, list, given[1]);
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const method = frameMemberName(callee);
  if (method === 'call')
    return { source: callee.expression, receiver: given[0], given: given.slice(1) };
  return method === 'apply' ? appliedCall(call, callee.expression, given[1], given[0]) : undefined;
}

/** Only the existing unchanged argument-array proof selects applied native positions. */
function appliedCall(
  call: CallExpression,
  source: Expression,
  list: Expression | undefined,
  receiver: Expression | undefined,
): ForwardedCall | undefined {
  const given = list === undefined ? [] : framedAppliedArguments(call, list);
  return given === undefined ? undefined : { source, receiver, given };
}

/** An invoked native bind prepends its fixed captured arguments without running its binder. */
function boundArguments(call: CallExpression): ForwardedCall | undefined {
  const bound = boundCallOf(call);
  if (bound === undefined) return undefined;
  const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, Infinity);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
    ? undefined
    : {
        source: bound.source,
        receiver: prefix.values[0],
        given: [...prefix.values.slice(1), ...call.arguments],
      };
}

/** Only assignments, native assign and native set dispatch setters; installing one never does. */
function dispatchKeys(operation: Node): readonly string[] | undefined {
  if (isDeleteExpression(operation)) return [];
  if (!isCallExpression(operation)) return assignedKeys(operation);
  const invoked = nativeCall(operation);
  if (invoked?.native === NATIVE.set) return reflectSetKeys(operation, invoked.given);
  return invoked?.native === NATIVE.assign ? assignKeys(operation, invoked.given) : [];
}

/** An ordinary property's written key, without treating its containing array as each element. */
function assignedKeys(operation: Node): readonly string[] | undefined {
  const target = writtenBy(operation);
  if (
    target === undefined ||
    (!isPropertyAccessExpression(target) && !isElementAccessExpression(target))
  )
    return [];
  if (isElementAccessExpression(target)) return framedKeyNames(target.argumentExpression);
  const key = memberName(target.name);
  return key === undefined ? undefined : [key];
}

/** Reflect dispatches the target's setter with its explicit receiver, or the target by default. */
function dispatchTarget(receiver: Expression, operation: Node): Expression | undefined {
  if (!isCallExpression(operation)) return receiver;
  const invoked = nativeCall(operation);
  if (invoked?.native !== NATIVE.set) return receiver;
  const prefix = framedArgumentPrefix(operation, invoked.given, Infinity);
  const target = prefix.values[0];
  if (target === undefined) return undefined;
  const actual = prefix.values[SLOTS.reflectSetReceiver] ?? target;
  const retained = arraysOf(receiver);
  return arraysOf(actual).some((array) => retained.includes(array)) ? target : undefined;
}

/** Reflect's selected key belongs to descriptor lookup on its target, independently of this. */
function reflectSetKeys(
  operation: CallExpression,
  given: readonly Expression[],
): readonly string[] | undefined {
  const prefix = framedArgumentPrefix(operation, given, Infinity);
  const key = prefix.values[1];
  return key === undefined ? undefined : framedKeyNames(key);
}

/** Native assign dispatches setters only for copied own source entries. */
function assignKeys(
  operation: CallExpression,
  given: readonly Expression[],
): readonly string[] | undefined {
  const prefix = framedArgumentPrefix(operation, given, Infinity);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const keys: string[] = [];
  for (const source of prefix.values.slice(1)) {
    const value = selectedValue(source);
    if (value === undefined || !isObjectLiteralExpression(value)) return undefined;
    for (const property of value.properties) {
      if (isPrototypeEntry(property)) continue;
      const key = isSpreadAssignment(property) ? undefined : memberName(property.name);
      if (key === undefined) return undefined;
      keys.push(key);
    }
  }
  return keys;
}

/** A definite same-block native descriptor replacement supersedes an earlier setter, not a branch. */
function selectedSetterWrites(
  definitions: readonly Definition[],
  key: string,
  context: Context,
): boolean {
  let selected: Definition[] = [];
  for (const definition of definitions) {
    if (definition.keys !== undefined && !definition.keys.includes(key)) continue;
    if (
      definition.keys?.length === 1 &&
      definition.throwing &&
      sameArray(definition.target, context.target) &&
      replacesSetter(definition.descriptor) &&
      sameBlockBefore(definition.call, context.operation)
    )
      selected = selected.filter((earlier) => earlier.pending === true);
    selected.push(definition);
  }
  return selected.some((definition) => definitionWrites(definition, context));
}

/** Only one complete same-origin array candidate proves a definite descriptor replacement. */
function sameArray(left: Expression, right: Expression): boolean {
  const first = candidatesOf(left);
  const second = candidatesOf(right);
  return (
    !first.unresolved &&
    !second.unresolved &&
    first.values.length === 1 &&
    second.values.length === 1 &&
    first.values[0] !== undefined &&
    first.values[0] === second.values[0] &&
    isArrayLiteralExpression(first.values[0])
  );
}

/** Explicit set or data attributes replace a configurable accessor; generic attributes keep it. */
function replacesSetter(descriptor: Expression | undefined): boolean {
  const value = descriptor === undefined ? undefined : selectedValue(descriptor);
  if (value === undefined || !isObjectLiteralExpression(value)) return false;
  if (
    value.properties.some(
      (property) => isSpreadAssignment(property) || isGetAccessorDeclaration(property),
    )
  )
    return false;
  return value.properties.some((property) => {
    const key = isSpreadAssignment(property) ? undefined : memberName(property.name);
    return ['set', 'value', 'writable'].includes(key ?? '');
  });
}

/** Installed legacy callable values are positive candidates, never replacement descriptors. */
function definitionWrites(definition: Definition, context: Context): boolean {
  if (definition.setter === undefined) return setterWrites(definition.descriptor, context);
  const setters = functionNodes(definition.setter);
  return setters.length === 0 || settersWrite(setters, context);
}

/** Known source setter bodies reuse receiver-write analysis; unread setters cannot prove quiet. */
function setterWrites(descriptor: Expression | undefined, context: Context): boolean {
  const value = descriptor === undefined ? undefined : selectedValue(descriptor);
  if (value === undefined || !isObjectLiteralExpression(value)) return true;
  if (
    value.properties.some(
      (property) => isSpreadAssignment(property) || memberName(property.name) === undefined,
    )
  )
    return true;
  const setters = functionNodes(value, ['set']);
  if (setters.length === 0)
    return value.properties.some((property) => {
      const key = isSpreadAssignment(property) ? undefined : memberName(property.name);
      if (key === undefined) return true;
      return (
        key === 'set' &&
        (!isPropertyAssignment(property) ||
          globalPathOf(unwrapped(property.initializer))?.join('.') !== 'undefined')
      );
    });
  return settersWrite(setters, context);
}

/** Source setter callables use the effective dispatch receiver for their dynamic this. */
function settersWrite(setters: readonly Node[], context: Context): boolean {
  const methods = methodsAt(context.receiver, [], { bases: () => [], classes: () => [] });
  const arrays = arraysOf(context.receiver);
  return setters.some((setter) => {
    if (capturedArrayWrite(setter, arrays)) return true;
    if (isArrowFunction(setter)) return false;
    let nested = false;
    methodWritesThis(methods, setter, writtenBy, {
      call: isInvocation(context.operation) ? context.operation : undefined,
      seen: new Set(),
      onWrite: (target, operation, projection) => {
        nested ||= nestedReceiver(target, operation, projection);
      },
    });
    return nested;
  });
}

/** Setter closures may mutate a retained element through its lexical array or element alias. */
function capturedArrayWrite(setter: Node, arrays: readonly ArrayLiteralExpression[]): boolean {
  if (!isAnswering(setter) || setter.body === undefined) return false;
  const pending: Node[] = [setter.body];
  const visited = new Set<Node>();
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (visited.has(node)) continue;
    visited.add(node);
    const primary = writtenBy(node);
    if (primary !== undefined && capturedElementWritten(primary, node, arrays)) return true;
    for (const target of writtenArgumentBy(node))
      if (capturedElementWritten(target, node, arrays)) return true;
    visitSetterChildren(node, (child) => {
      pending.push(child);
    });
  }
  return false;
}

/** A member's assignment changes its owner; a mutating native call changes its argument directly. */
function capturedElementWritten(
  target: Node,
  operation: Node,
  arrays: readonly ArrayLiteralExpression[],
): boolean {
  if (!isExpression(target)) return false;
  let at = unwrapped(target);
  if (
    !isInvocation(operation) &&
    target !== consumedStream(operation) &&
    (isPropertyAccessExpression(at) || isElementAccessExpression(at))
  )
    at = at.expression;
  at = constantOrigin(at) ?? at;
  const seen = new Set<Node>();
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    if (seen.has(at)) break;
    seen.add(at);
    if (arraysOf(at.expression).some((array) => arrays.includes(array))) return true;
    at = constantOrigin(at.expression) ?? unwrapped(at.expression);
  }
  return false;
}

/** A write below this reaches an element; changing this's own shell does not reach its contents. */
function nestedReceiver(target: Node, operation: Node, projection?: ReceiverProjection): boolean {
  let receiver = target;
  if (
    !isInvocation(operation) &&
    (isPropertyAccessExpression(target) || isElementAccessExpression(target)) &&
    target !== consumedStream(operation)
  )
    receiver = target.expression;
  const path = receiverPath(receiver);
  if (path === undefined) return false;
  const actual = projection?.receiver;
  if (actual === undefined) return path.length > 0;
  const prefix = receiverPath(actual);
  return prefix !== undefined && prefix.length + (projection?.keys.length ?? 0) + path.length > 0;
}

/** Direct lexical statement order is enough for a throwing definition's successful replacement. */
function sameBlockBefore(call: CallExpression, operation: Node): boolean {
  const defined = useOf(call).parent;
  const invoked = useOf(operation).parent;
  return (
    isExpressionStatement(defined) &&
    isExpressionStatement(invoked) &&
    defined.parent === invoked.parent &&
    defined.end <= invoked.pos
  );
}

/** The lexical callable or module, so an uncalled nested install is not an enclosing operation. */
function ownerOf(node: Node): Node {
  let at = node;
  while (!isSourceFile(at) && !isAnswering(at)) at = at.parent;
  return at;
}
