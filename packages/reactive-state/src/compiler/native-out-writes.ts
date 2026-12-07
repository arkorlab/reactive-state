import {
  type CallExpression,
  type Expression,
  type Identifier,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedEncoderSource, framedOwnEncoderMethod } from './framed-encoder-methods.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { nativeByobRead, ownByobRead } from './native-byob-writes.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { assignedTo } from './write-declarations.ts';
import { nativeBoundPrefixArguments } from './write-prototype-arguments.ts';

/** Known native output methods write their destination arguments rather than their receivers. */

export interface NativeOutputCall {
  readonly source: Expression;
  readonly given: readonly Expression[];
  readonly unknownList?: Expression;
}

export interface NativeInvocation extends NativeOutputCall {
  readonly receiver: Expression | undefined;
}

const WRAPPER = { slots: 4 } as const;
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['global', 'globalThis', 'self', 'window']);

/** Native crypto, encoder and BYOB output positions survive fixed tuples and invoked wrappers. */
export function nativeOutWrites(
  call: CallExpression,
  forwarded?: NativeOutputCall,
): readonly Node[] | undefined {
  const invocation = outputCall(call, forwarded);
  if (invocation === undefined) return undefined;
  const slot = outputSlot(invocation.source);
  if (slot === undefined) return undefined;
  if (ownOutputAt(call, invocation.source, slot)) return [];
  if (invocation.unknownList !== undefined) return [invocation.unknownList];
  return nativeArgumentAt(call, invocation.given, slot);
}

/** A wrapper reading the member here shares the direct method proof; a saved callable does not. */
function ownOutputAt(call: CallExpression, source: Expression, slot: number): boolean {
  if (
    source.getSourceFile() !== call.getSourceFile() ||
    source.pos < call.pos ||
    source.end > call.end
  )
    return false;
  return slot === 1 ? framedOwnEncoderMethod(call, source) : ownByobRead(call, source);
}

/** A known native source is selected before its ordinary or forwarded argument positions. */
function outputCall(
  call: CallExpression,
  forwarded: NativeOutputCall | undefined,
): NativeOutputCall | undefined {
  if (outputSlot(call.expression) !== undefined)
    return { source: call.expression, given: call.arguments };
  const borrowed = borrowedOutput(call);
  if (borrowed !== undefined && outputSlot(borrowed.source) !== undefined) return borrowed;
  if (forwarded !== undefined && outputSlot(forwarded.source) !== undefined) return forwarded;
  const bound = boundCallOf(call);
  if (bound === undefined) return undefined;
  const slot = outputSlot(bound.source);
  if (slot === undefined) return undefined;
  const given = nativeBoundPrefixArguments(
    call,
    (source) => source === bound.source,
    slot + 1,
    bound,
  );
  return {
    source: bound.source,
    given: given ?? [...bound.binding.arguments.slice(1), ...call.arguments],
  };
}

/** Native call/apply and Reflect.apply preserve the source callable and omit the explicit receiver. */
function borrowedOutput(call: CallExpression): NativeOutputCall | undefined {
  const callee = unwrapped(call.expression);
  const reflected = globalPathOf(callee)?.join('.') === 'Reflect.apply';
  // Only a wrapper's call has its arguments read, which expands a spread one: not every call's.
  const method =
    !reflected && (isPropertyAccessExpression(callee) || isElementAccessExpression(callee))
      ? frameMemberName(callee)
      : undefined;
  if (!reflected && method !== 'call' && method !== 'apply') return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, WRAPPER.slots);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const given = prefix.values;
  if (reflected) {
    const [source, , list] = given;
    return source === undefined || list === undefined
      ? undefined
      : appliedOutput(call, source, list);
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  if (method === 'call') return { source: callee.expression, given: given.slice(1) };
  const list = given[1];
  return list === undefined
    ? { source: callee.expression, given: [] }
    : appliedOutput(call, callee.expression, list);
}

/** An unresolved applied list retains possible native destinations rather than becoming one slot. */
function appliedOutput(
  call: CallExpression,
  source: Expression,
  list: Expression,
): NativeOutputCall {
  const given = framedAppliedArguments(call, list);
  return given === undefined ? { source, given: [], unknownList: list } : { source, given };
}

/** Whole immutable aliases retain native callable identity; unrelated methods provide no proof. */
function outputSlot(expression: Expression): number | undefined {
  const { source, path: selected } = nativeCallableSource(expression);
  const path = selected?.join('.');
  if (path === 'crypto.getRandomValues') return 0;
  if (path === 'TextEncoder.prototype.encodeInto') return 1;
  if (path === 'ReadableStreamBYOBReader.prototype.read' || nativeByobRead(source)) return 0;
  return (isPropertyAccessExpression(source) || isElementAccessExpression(source)) &&
    frameMemberName(source) === 'encodeInto' &&
    framedEncoderSource(source.expression) !== undefined
    ? 1
    : undefined;
}

/** Immutable bindings retain their selected native path without projecting arbitrary value results. */
export function nativeCallableSource(expression: Expression): {
  readonly source: Expression;
  readonly path: readonly string[] | undefined;
} {
  const seen = new Set<Node>();
  let value = unwrapped(expression);
  let keys: readonly string[] = [];
  let source: Expression | undefined;
  while (!seen.has(value)) {
    seen.add(value);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      source ??= nativeFallbackSource(value, expression, keys);
      const key = frameMemberName(value);
      if (key === undefined) break;
      keys = [key, ...keys];
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) break;
    const selected = nativeBindingOf(value);
    if (selected === undefined) break;
    keys = [...selected.keys, ...keys];
    value = selected.source;
  }
  source ??= nativeFallbackSource(value, expression, keys);
  const root = globalPathOf(value);
  if (root === undefined) return { source, path: undefined };
  const path = [...root, ...keys];
  // A bare global object only becomes a namespace path after the binding's selected keys.
  while (path.length > 1 && GLOBAL_OBJECTS.has(path[0] ?? '')) path.shift();
  return { source, path };
}

/** An unchanged local binding's initializer and selected key path. */
function nativeBindingOf(name: Identifier):
  | {
      readonly source: Expression;
      readonly keys: readonly string[];
    }
  | undefined {
  const selected = frameBindingOf(name);
  const binding = selected?.binding;
  if (binding === undefined || !isVariableDeclaration(binding) || binding.initializer === undefined)
    return undefined;
  const statement = binding.parent.parent;
  if (
    !isVariableStatement(statement) ||
    (!/^const\b/u.test(statement.declarationList.getText(statement.getSourceFile())) &&
      assignedTo(binding, name).length > 0)
  )
    return undefined;
  return { source: unwrapped(binding.initializer), keys: selected?.keys ?? [] };
}

/** Original member syntax retained for the instance-encoder fallback. */
function nativeFallbackSource(
  value: Expression,
  expression: Expression,
  keys: readonly string[],
): Expression {
  return keys.length === 0 ? value : expression;
}
