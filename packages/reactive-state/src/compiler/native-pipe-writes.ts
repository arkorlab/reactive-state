import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
} from 'typescript/ast';

import { bodyOwner } from './body-owners.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedOwnOutputMethod } from './framed-encoder-methods.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeBlobStreamSource } from './native-blob-stream-sources.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { invokedPipeBinding, wrappedPipeInvocation } from './native-pipe-bindings.ts';
import { nativeTeeReadableOwner } from './native-tee-sources.ts';
import { receiverSources } from './receiver-sources.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

/** Native pipe operations retain the writable destination whose writer they acquire. */

type PipeMethod = 'pipeTo' | 'pipeThrough';

interface PipeCall {
  readonly method: PipeMethod;
  readonly given: readonly Expression[] | undefined;
  readonly applied: Expression | undefined;
  readonly destinations?: readonly Expression[];
  readonly appliedHolders?: readonly Expression[];
}

interface PipeArguments {
  readonly source: Expression;
  readonly given: readonly Expression[];
}

const READABLE = new Set(['ReadableStream']);
const REFLECT_CONSTRUCT = new Set(['Reflect.construct']);
const TRANSFORM_READABLES = new Set([
  'CompressionStream',
  'DecompressionStream',
  'TextDecoderStream',
  'TextEncoderStream',
  'TransformStream',
]);
const BODIES = new Set(['Request', 'Response']);
const BODY_FACTORIES = new Set(['Response.error', 'Response.json', 'Response.redirect']);
const PIPE_TO = new Set(['ReadableStream.prototype.pipeTo']);
const PIPES = new Set([...PIPE_TO, 'ReadableStream.prototype.pipeThrough']);

/** Positive destination candidates supplement every existing source receiver and argument write. */
export function nativePipeWrites(node: Node, forwarded?: PipeArguments): readonly Node[] {
  if (!isCallExpression(node)) return [];
  const invoked =
    forwarded === undefined
      ? (directPipeCall(node) ?? invokedPipeCall(node) ?? borrowedPipeCall(node))
      : boundPipeCall(node, forwarded);
  if (invoked === undefined) return [];
  if (invoked.given === undefined) return invoked.applied === undefined ? [] : [invoked.applied];
  const destinations = invoked.destinations ?? nativeArgumentAt(node, invoked.given, 0);
  return pipeDestinationWrites(invoked.method, destinations, invoked.appliedHolders);
}

/** Imported identity adds the same invocation destinations beside ordinary receiver candidates. */
export function importedNativePipeWrites(
  node: Node,
  pathOf: (source: Expression) => string | undefined,
): readonly Node[] {
  if (!isCallExpression(node)) return [];
  const invoked = invokedPipeBinding(node) ?? wrappedPipeInvocation(node);
  if (invoked === undefined) return [];
  const path = pathOf(invoked.source);
  if (path === 'ReadableStream.prototype.pipeTo')
    return pipeDestinationWrites('pipeTo', invoked.destinations, invoked.appliedHolders);
  return path === 'ReadableStream.prototype.pipeThrough'
    ? pipeDestinationWrites('pipeThrough', invoked.destinations, invoked.appliedHolders)
    : [];
}

/** Opaque applied holders remain distinct from selected pipeThrough writable members. */
function pipeDestinationWrites(
  method: PipeMethod,
  destinations: readonly Expression[],
  appliedHolders: readonly Expression[] = [],
): readonly Node[] {
  return [
    ...appliedHolders,
    ...(method === 'pipeTo'
      ? destinations
      : destinations.flatMap((destination) => writableTargets(destination))),
  ];
}

/** A source-known native readable keeps its pipe method except for an existing closed own proof. */
function directPipeCall(call: CallExpression): PipeCall | undefined {
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const method = frameMemberName(callee);
  if (
    (method !== 'pipeTo' && method !== 'pipeThrough') ||
    (readableSource(callee.expression) === undefined &&
      reflectedReadableSource(callee.expression) === undefined &&
      !nativeBodySource(callee.expression) &&
      !nativeTransformReadableSource(callee.expression) &&
      !nativeReadableFactorySource(callee.expression) &&
      !nativeReadableResultSource(callee.expression))
  )
    return undefined;
  return {
    method,
    given: framedOwnOutputMethod(call, readableSource) ? [] : call.arguments,
    applied: undefined,
  };
}

/** Borrowed native methods bypass receiver replacements without proving caller-property history. */
function borrowedPipeCall(call: CallExpression): PipeCall | undefined {
  const forwarded = framedNativeArguments(call, PIPES);
  if (forwarded === undefined || forwarded.constructed) return undefined;
  return {
    method: framedNativeConstructor(forwarded.target, PIPE_TO) ? 'pipeTo' : 'pipeThrough',
    given: forwarded.args,
    applied: forwarded.applied,
  };
}

/** Expanded captured positions add only a proven native pipe's possible destination. */
function boundPipeCall(
  call: CallExpression,
  { source, given }: PipeArguments,
): PipeCall | undefined {
  const method = boundPipeMethod(source);
  return method === undefined
    ? undefined
    : { method, given, applied: undefined, destinations: boundDestinations(call, given) };
}

/** Native instance wrappers and whole-aliased bind results add their possible destinations. */
function invokedPipeCall(call: CallExpression): PipeCall | undefined {
  const bound = invokedPipeBinding(call) ?? wrappedPipeInvocation(call);
  if (bound === undefined) return undefined;
  const method = boundPipeMethod(bound.source);
  return method === undefined
    ? undefined
    : {
        method,
        given: [],
        applied: undefined,
        destinations: bound.destinations,
        appliedHolders: bound.appliedHolders,
      };
}

/** Captured snapshots and invocation values remain alternative destinations, never one argument list. */
function boundDestinations(
  call: CallExpression,
  given: readonly Expression[],
): readonly Expression[] {
  const original = nativeArgumentAt(call, given, 0);
  const bound = boundCallOf(call);
  if (bound === undefined) return original;
  const captured = nativeArgumentAt(bound.binding, bound.binding.arguments, 1);
  const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, 2);
  const destinations = [...original, ...captured];
  if (!prefix.unknown && (prefix.alternatives?.length ?? 0) === 0 && prefix.values[1] !== undefined)
    return destinations;
  return [...destinations, ...nativeArgumentAt(call, call.arguments, 0)];
}

/** Existing native prototype paths or known instance members select the invoked pipe method. */
function boundPipeMethod(source: Expression): PipeMethod | undefined {
  if (framedNativeConstructor(source, PIPES))
    return framedNativeConstructor(source, PIPE_TO) ? 'pipeTo' : 'pipeThrough';
  const member = nativeCallableSource(source).source;
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    (readableSource(member.expression) === undefined &&
      reflectedReadableSource(member.expression) === undefined &&
      !nativeBodySource(member.expression) &&
      !nativeTransformReadableSource(member.expression) &&
      !nativeReadableFactorySource(member.expression) &&
      !nativeReadableResultSource(member.expression))
  )
    return undefined;
  const method = frameMemberName(member);
  return method === 'pipeTo' || method === 'pipeThrough' ? method : undefined;
}

/** Whole constant aliases retain a written native readable construction without inferring results. */
function readableSource(expression: Expression): Expression | undefined {
  return readableConstruction(expression, false);
}

/** Reflected constructions supply positive source identity without a new own-method exemption. */
function reflectedReadableSource(expression: Expression): Expression | undefined {
  return readableConstruction(expression, true);
}

/** Whole aliases retain the original native readable construction. */
function readableConstruction(expression: Expression, reflected: boolean): Expression | undefined {
  let value = unwrapped(expression);
  const seen = new Set<Node>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const selected = frameBindingOf(value);
    if (selected === undefined || selected.keys.length > 0) return undefined;
    const { binding } = selected;
    if (!isVariableDeclaration(binding) || binding.initializer === undefined) return undefined;
    const statement = binding.parent.parent;
    if (
      !isVariableStatement(statement) ||
      !/^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
    )
      return undefined;
    value = unwrapped(binding.initializer);
  }
  const target = nativeStreamTarget(value);
  if (!reflected && !isNewExpression(value)) return undefined;
  return target !== undefined && framedNativeConstructor(target, READABLE) ? value : undefined;
}

/** Native body streams add a positive source proof without broadening own-method exclusions. */
function nativeBodySource(expression: Expression): boolean {
  const owner = bodyOwner(expression);
  if (owner === undefined) return false;
  const made = nativeCallableSource(owner).source;
  if (isCallExpression(made)) return framedNativeConstructor(made.expression, BODY_FACTORIES);
  return isNewExpression(made) && framedNativeConstructor(made.expression, BODIES);
}

/** Native transform readable members add possible destinations without new own-method exclusions. */
function nativeTransformReadableSource(expression: Expression): boolean {
  const owner = transformReadableOwner(expression);
  if (owner === undefined) return false;
  const made = nativeCallableSource(owner).source;
  const target = nativeStreamTarget(made);
  return target !== undefined && framedNativeConstructor(target, TRANSFORM_READABLES);
}

/** A native stream retains its original constructor target through a fixed reflected frame. */
function nativeStreamTarget(made: Expression): Expression | undefined {
  if (isNewExpression(made)) return made.expression;
  return isCallExpression(made) ? nativePairArguments(made, REFLECT_CONSTRUCT)?.[0] : undefined;
}

/** Whole immutable aliases and one readable binding retain only the original member's owner. */
function transformReadableOwner(expression: Expression): Expression | undefined {
  let value = unwrapped(expression);
  const seen = new Set<Node>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const binding = readableProjectionBinding(value);
    if (binding === undefined) return undefined;
    if (binding.projected) return binding.source;
    value = binding.source;
  }
  return (isPropertyAccessExpression(value) || isElementAccessExpression(value)) &&
    frameMemberName(value) === 'readable'
    ? value.expression
    : undefined;
}

/** A source-known const binding is either whole or selects exactly one readable member. */
function readableProjectionBinding(
  name: Identifier,
): { readonly source: Expression; readonly projected: boolean } | undefined {
  const selected = frameBindingOf(name);
  if (selected === undefined) return undefined;
  const { binding, keys } = selected;
  if (keys.length > 1 || (keys[0] !== undefined && keys[0] !== 'readable')) return undefined;
  if (!isVariableDeclaration(binding) || binding.initializer === undefined) return undefined;
  const statement = binding.parent.parent;
  if (
    !isVariableStatement(statement) ||
    !/^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
  )
    return undefined;
  return { source: unwrapped(binding.initializer), projected: keys.length === 1 };
}

/** A source-known native readable factory adds possible destinations without general result flow. */
function nativeReadableFactorySource(expression: Expression): boolean {
  const made = nativeCallableSource(expression).source;
  return (
    isCallExpression(made) &&
    (nativeCallableSource(made.expression).path?.join('.') === 'ReadableStream.from' ||
      nativeBlobStreamSource(made))
  );
}

/** Source-known pipeThrough results and selected tee branches retain a possible native readable. */
function nativeReadableResultSource(expression: Expression): boolean {
  let value = nativeCallableSource(expression).source;
  const seen = new Set<Node>();
  while (!seen.has(value)) {
    seen.add(value);
    const input = nativeTeeReadableOwner(value) ?? pipeThroughInput(value);
    if (input === undefined) return false;
    if (
      readableSource(input) !== undefined ||
      reflectedReadableSource(input) !== undefined ||
      nativeBodySource(input) ||
      nativeTransformReadableSource(input) ||
      nativeReadableFactorySource(input)
    )
      return true;
    value = nativeCallableSource(input).source;
  }
  return false;
}

/** A direct pipeThrough call's source, without assuming that its result is native. */
function pipeThroughInput(expression: Expression): Expression | undefined {
  if (!isCallExpression(expression)) return undefined;
  const member = unwrapped(expression.expression);
  return (isPropertyAccessExpression(member) || isElementAccessExpression(member)) &&
    frameMemberName(member) === 'pipeThrough'
    ? member.expression
    : undefined;
}

/** A written own writable field selects its source; an unread pair stays a possible holder. */
function writableTargets(pair: Expression): readonly Expression[] {
  const selected = receiverSources(pair, ['writable']).filter((value): value is Expression =>
    isExpression(value),
  );
  return selected.length > 0 ? selected : [pair];
}
