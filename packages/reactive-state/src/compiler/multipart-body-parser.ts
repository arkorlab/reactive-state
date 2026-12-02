import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isExpression,
  isNewExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { literalName, unwrapped } from './bounded.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { initializerOf } from './framed.ts';
import { possibleAwaitedValue } from './multipart-awaited.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { nativeBodyOwner } from './native-reader-sources.ts';
import { receiverSources } from './receiver-sources.ts';

const BODIES: ReadonlySet<string> = new Set(['Request', 'Response']);
const REFLECT_APPLY: ReadonlySet<string> = new Set(['Reflect.apply']);
const SLOTS = { receiver: 1, reflected: 3 } as const;
const LIMIT = { bindings: 32 } as const;
const BODY_CLONES: ReadonlySet<string> = new Set([
  'Request.prototype.clone',
  'Response.prototype.clone',
]);
const BODY_PARSERS: ReadonlySet<string> = new Set([
  'Request.prototype.formData',
  'Response.prototype.formData',
]);

/** A written native Request or Response may own a parsed body. */
function bodyOwner(value: Expression, seen: ReadonlySet<Expression> = new Set()): boolean {
  const owner = nativeCallableSource(value).source;
  if (seen.has(owner) || seen.size >= LIMIT.bindings) return true;
  const following = new Set([...seen, owner]);
  return (
    (isNewExpression(owner) && framedNativeConstructor(owner.expression, BODIES)) ||
    nativeBodyOwner(owner) ||
    (isCallExpression(owner) &&
      (boundCloneOwner(owner, following) || borrowedInstanceClone(owner, following)))
  );
}

/** Native borrowed parsers preserve their explicitly supplied body owner. */
function borrowedParser(call: CallExpression): boolean {
  const target = unwrapped(call.expression);
  if (framedNativeConstructor(target, REFLECT_APPLY)) {
    const [method, receiver, args] = framedArgumentPrefix(
      call,
      call.arguments,
      SLOTS.reflected,
    ).values;
    return (
      method !== undefined &&
      receiver !== undefined &&
      args !== undefined &&
      framedNativeConstructor(method, BODY_PARSERS) &&
      bodyOwner(receiver)
    );
  }
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return false;
  const wrapper = isPropertyAccessExpression(target) ? target.name.text : literalName(target);
  const receiver = framedArgumentPrefix(call, call.arguments, SLOTS.receiver).values[0];
  return (
    (wrapper === 'call' || wrapper === 'apply') &&
    receiver !== undefined &&
    framedNativeConstructor(target.expression, BODY_PARSERS) &&
    bodyOwner(receiver)
  );
}

/** A wrapper keeps the original bound function even when it supplies another this value. */
function boundTarget(call: CallExpression): Expression | undefined {
  const target = unwrapped(call.expression);
  if (framedNativeConstructor(target, REFLECT_APPLY)) {
    return framedArgumentPrefix(call, call.arguments, SLOTS.receiver).values[0];
  }
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return target;
  const method = isPropertyAccessExpression(target) ? target.name.text : literalName(target);
  return method === 'call' || method === 'apply' ? target.expression : target;
}

/** The innermost native binding supplies the receiver, regardless of later bindings or wrappers. */
function boundParser(call: CallExpression): boolean {
  let target = boundTarget(call);
  const seen = new Set<Expression>();
  while (target !== undefined && !seen.has(target) && seen.size < LIMIT.bindings) {
    seen.add(target);
    const bound = boundCallOf({ expression: target });
    if (bound === undefined) return false;
    const receiver = framedArgumentPrefix(bound.binding, bound.binding.arguments, SLOTS.receiver)
      .values[0];
    if (framedNativeConstructor(bound.source, BODY_PARSERS))
      return receiver !== undefined && bodyOwner(receiver);
    target = bound.source;
  }
  return target !== undefined && seen.size > 0;
}

/** Nested bound native clones keep the innermost bound body receiver. */
function boundCloneOwner(call: CallExpression, owners: ReadonlySet<Expression>): boolean {
  let target = boundTarget(call);
  const seen = new Set<Expression>();
  while (target !== undefined && !seen.has(target) && seen.size < LIMIT.bindings) {
    seen.add(target);
    const bound = boundCallOf({ expression: target });
    if (bound === undefined) return false;
    const receiver = framedArgumentPrefix(bound.binding, bound.binding.arguments, SLOTS.receiver)
      .values[0];
    if (
      framedNativeConstructor(bound.source, BODY_CLONES) ||
      instanceCloneMethod(bound.source, owners)
    )
      return receiver !== undefined && bodyOwner(receiver, owners);
    target = bound.source;
  }
  return target !== undefined && seen.size > 0;
}

/** An instance clone method borrowed onto a body may still be the original native clone. */
function borrowedInstanceClone(call: CallExpression, owners: ReadonlySet<Expression>): boolean {
  const target = unwrapped(call.expression);
  if (framedNativeConstructor(target, REFLECT_APPLY)) {
    const [method, receiver, args] = framedArgumentPrefix(
      call,
      call.arguments,
      SLOTS.reflected,
    ).values;
    return (
      method !== undefined &&
      receiver !== undefined &&
      args !== undefined &&
      instanceCloneMethod(method, owners) &&
      bodyOwner(receiver, owners)
    );
  }
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return false;
  const wrapper = isPropertyAccessExpression(target) ? target.name.text : literalName(target);
  const receiver = framedArgumentPrefix(call, call.arguments, SLOTS.receiver).values[0];
  return (
    (wrapper === 'call' || wrapper === 'apply') &&
    receiver !== undefined &&
    instanceCloneMethod(target.expression, owners) &&
    bodyOwner(receiver, owners)
  );
}

/** Possible initial and assigned values of a clone method binding. */
function cloneAliasSources(name: Identifier): readonly Expression[] {
  const initial = initializerOf(name);
  const assigned = framedAssignedSources(name).flatMap((value) =>
    receiverSources(value.value, value.keys).filter(isExpression),
  );
  return initial === undefined ? assigned : [initial, ...assigned];
}

/** A selected `clone` method may be the native method of its written body owner. */
function instanceCloneSelection(source: Expression, owners: ReadonlySet<Expression>): boolean {
  if (!isPropertyAccessExpression(source) && !isElementAccessExpression(source)) return false;
  const name = isPropertyAccessExpression(source) ? source.name.text : literalName(source);
  return name === 'clone' && bodyOwner(source.expression, owners);
}

/** Source-known body instances may expose their native clone through aliases or assignments. */
function instanceCloneMethod(value: Expression, owners: ReadonlySet<Expression>): boolean {
  const pending: Expression[] = [value];
  const seen = new Set<Expression>();
  while (pending.length > 0 && seen.size < LIMIT.bindings) {
    const next = pending.pop();
    if (next === undefined) break;
    const source = unwrapped(next);
    if (seen.has(source)) continue;
    seen.add(source);
    if (isIdentifier(source)) pending.push(...cloneAliasSources(source));
    else if (instanceCloneSelection(source, owners)) return true;
  }
  return pending.length > 0;
}

/** A source-written Body parser may fulfill to FormData even when its method history is uncertain. */
function bodyParser(call: CallExpression): boolean {
  if (borrowedParser(call) || boundParser(call)) return true;
  const target = unwrapped(call.expression);
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return false;
  const method = isPropertyAccessExpression(target) ? target.name.text : literalName(target);
  return method === 'formData' && bodyOwner(target.expression);
}

/** The shared Promise worklist retains assigned and selected parser fulfillments. */
export function possibleBodyParserFormData(input: Expression): boolean {
  return possibleAwaitedValue(input, (value) => isCallExpression(value) && bodyParser(value));
}
