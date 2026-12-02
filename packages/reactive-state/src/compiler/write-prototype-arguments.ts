import {
  type CallExpression,
  type Expression,
  type NewExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { boundCallOf, type BoundCall } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';

/** Native prototype installations retain their two consumed positions through fixed wrappers. */

const SETTERS = new Set(['Object.setPrototypeOf', 'Reflect.setPrototypeOf']);
const UNDEFINED = new Set(['undefined']);
const SLOTS = { count: 2, reflected: 3 } as const;

/** A native named by its global paths, or a caller's own proof that an expression is that native. */
type NativeTarget = ReadonlySet<string> | ((expression: Expression) => boolean);

/** Fixed direct, borrowed and invoked bound frames retain the original target and prototype. */
export function prototypeArguments(call: CallExpression): readonly Expression[] | undefined {
  return nativePairArguments(call, SETTERS);
}

/** The first two consumed arguments of a source-known native through fixed wrappers. */
export function nativePairArguments(
  call: CallExpression,
  names: ReadonlySet<string>,
): readonly Expression[] | undefined {
  return nativePrefixArguments(call, names, SLOTS.count);
}

/** The consumed prefix of a source-known native through the same fixed wrapper algorithm. */
export function nativePrefixArguments(
  call: CallExpression,
  names: NativeTarget,
  count: number,
): readonly Expression[] | undefined {
  if (isNativeTarget(call.expression, names)) return argumentPrefix(call, call.arguments, count);
  const wrapped = wrapperArguments(call, names, count);
  if (wrapped !== undefined) return wrapped;
  return nativeBoundPrefixArguments(call, names, count);
}

/** Invoked bound calls and constructions share only the native's consumed captured prefix. */
export function nativeBoundPrefixArguments(
  call: CallExpression | NewExpression,
  names: NativeTarget,
  count: number,
  bound: BoundCall | undefined = boundCallOf(call),
): readonly Expression[] | undefined {
  if (bound === undefined || !isNativeTarget(bound.source, names)) return undefined;
  const captured = argumentPrefix(bound.binding, bound.binding.arguments, count + 1);
  if (captured === undefined) return undefined;
  const fixed = captured.slice(1);
  if (fixed.length >= count) return fixed;
  const supplied = argumentPrefix(call, call.arguments ?? [], count - fixed.length);
  return supplied === undefined ? undefined : [...fixed, ...supplied];
}

/** Each native wrapper consumes only its receiver and fixed target or argument-list positions. */
function wrapperArguments(
  call: CallExpression,
  names: NativeTarget,
  count: number,
): readonly Expression[] | undefined {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply')
    return reflectedArguments(call, names, count);
  if (
    (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) ||
    !isNativeTarget(callee.expression, names)
  )
    return undefined;
  const method = frameMemberName(callee);
  if (method === 'call') return argumentPrefix(call, call.arguments, count + 1)?.slice(1);
  if (method !== 'apply') return undefined;
  const wrapper = argumentPrefix(call, call.arguments, 2);
  if (wrapper === undefined) return undefined;
  const list = wrapper[1];
  return list === undefined || nullishList(list) ? [] : appliedArguments(call, list, count);
}

/** Function.prototype.apply alone accepts a nullish or omitted argument list. */
function nullishList(list: Expression): boolean {
  const value = unwrapped(list);
  return (
    value.kind === SyntaxKind.NullKeyword ||
    isVoidExpression(value) ||
    framedNativeConstructor(value, UNDEFINED)
  );
}

/**
 * Native Reflect.apply supplies the method and argument list in three fixed wrapper slots; the
 * caller proves the callee is that native.
 */
export function reflectedArguments(
  call: CallExpression,
  names: NativeTarget,
  count: number,
): readonly Expression[] | undefined {
  const given = argumentPrefix(call, call.arguments, SLOTS.reflected);
  const target = given?.[0];
  return target === undefined || !isNativeTarget(target, names)
    ? undefined
    : appliedArguments(call, given?.[2], count);
}

/** An unchanged tuple supplies only the consumed positions selected by the native caller. */
function appliedArguments(
  call: CallExpression,
  applied: Expression | undefined,
  count: number,
): readonly Expression[] | undefined {
  if (applied === undefined) return undefined;
  const given = framedAppliedArguments(call, applied);
  return given === undefined ? undefined : argumentPrefix(call, given, count);
}

/** Unresolved consumed spreads never shift the selected target or installed prototype. */
function argumentPrefix(
  call: CallExpression | NewExpression,
  given: readonly Expression[],
  limit: number,
): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, given, limit);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** Global paths name the native unless a caller supplies its own proof. */
function isNativeTarget(expression: Expression, names: NativeTarget): boolean {
  return typeof names === 'function'
    ? names(expression)
    : framedNativeConstructor(expression, names);
}
