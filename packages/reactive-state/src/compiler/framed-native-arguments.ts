import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isNewExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';

/** Source-known native invocations retain their consumed arguments across ordinary wrappers. */

/** `slots` holds the fixed positions of the wrappers that hand a list; a `call` hands every argument. */
const WRAPPER = { calls: Infinity, slots: 4 } as const;

interface NativeFrameArguments {
  readonly target: Expression;
  readonly args: readonly Expression[] | undefined;
  readonly applied: Expression | undefined;
  readonly constructed: boolean;
}

/**
 * Direct calls and known call/apply/Reflect wrappers preserve the native target's lexical identity.
 * A Reflect wrapper's argument tuple keeps the narrower loop rule, so that a use in a loop's condition
 * or update leaves the entries a reader proved, and its refusal, in place. A reader that answers for
 * an exposed tuple by what was written into it (`applied`) is `exempting` instead: a write there
 * reaches the next pass's call, and the stale literal entries would be read as data. An optional
 * proof, given in place of `exempting` or after it, adds reflected constructors.
 */
export function framedNativeArguments(
  node: Node,
  names: ReadonlySet<string>,
  exempting: boolean | ((target: Expression) => boolean) = false,
  additionallyConstructed?: (target: Expression) => boolean,
): NativeFrameArguments | undefined {
  if (!isCallExpression(node) && !isNewExpression(node)) return undefined;
  if (framedNativeConstructor(node.expression, names))
    return {
      target: node.expression,
      args: node.arguments ?? [],
      applied: undefined,
      constructed: isNewExpression(node),
    };
  if (!isCallExpression(node)) return undefined;
  const proofs: Proofs =
    typeof exempting === 'function'
      ? { exempting: false, additionallyConstructed: exempting }
      : { exempting, additionallyConstructed };
  return indirectArguments(node, names, proofs);
}

/**
 * A native method borrowed through `call` past a written receiver, of arguments the compile cannot
 * resolve, `Map.prototype.set.call(values, ...pair)`: its receiver, and what follows it.
 */
export function framedUnresolvedCall(
  call: CallExpression,
  names: ReadonlySet<string>,
): { readonly receiver: Expression; readonly args: readonly Expression[] } | undefined {
  const callee = unwrapped(call.expression);
  const [receiver, ...args] = call.arguments;
  if (receiver === undefined || isSpreadElement(receiver)) return undefined;
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  return frameMemberName(callee) === 'call' && framedNativeConstructor(callee.expression, names)
    ? { receiver, args }
    : undefined;
}

/** What a caller asks of a wrapper's argument tuple (`exempting`) and of its target (`additionallyConstructed`). */
interface Proofs {
  readonly exempting: boolean;
  readonly additionallyConstructed: ((target: Expression) => boolean) | undefined;
}

/** A resolved wrapper prefix fixes the target, ignored receiver and native argument list positions. */
function indirectArguments(
  call: CallExpression,
  names: ReadonlySet<string>,
  proofs: Proofs,
): NativeFrameArguments | undefined {
  const callee = unwrapped(call.expression);
  const path = globalPathOf(callee)?.join('.');
  if (path === 'Reflect.apply' || path === 'Reflect.construct')
    return reflectedArguments(call, names, path === 'Reflect.construct', proofs);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const method = frameMemberName(callee);
  if (
    (method !== 'call' && method !== 'apply') ||
    !framedNativeConstructor(callee.expression, names)
  )
    return undefined;
  const values = knownArguments(call, method === 'call' ? WRAPPER.calls : WRAPPER.slots);
  if (values?.[0] === undefined) return undefined;
  const applied = method === 'apply' ? values[1] : undefined;
  return {
    target: callee.expression,
    args: method === 'call' ? values.slice(1) : appliedArguments(call, applied),
    applied,
    constructed: false,
  };
}

/** Native Reflect wrappers consume their target and list in distinct fixed slots. */
function reflectedArguments(
  call: CallExpression,
  names: ReadonlySet<string>,
  constructed: boolean,
  { exempting, additionallyConstructed }: Proofs,
): NativeFrameArguments | undefined {
  const values = knownArguments(call, WRAPPER.slots);
  const target = values?.[0];
  const applied = values?.[constructed ? 1 : 2];
  if (target === undefined || applied === undefined) return undefined;
  if (
    !framedNativeConstructor(target, names) &&
    !(constructed && additionallyConstructed?.(target) === true)
  )
    return undefined;
  return { target, applied, args: framedAppliedArguments(call, applied, exempting), constructed };
}

/**
 * Only a known prefix establishes where a wrapper's receiver and argument list occur. A prefix of a
 * `call` is every argument it passes on: one that stopped before the last, or before a spread it
 * cannot read, would give the native fewer arguments than it is called with.
 */
function knownArguments(call: CallExpression, limit: number): readonly Expression[] | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, limit, false);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values;
}

/** An omitted apply list supplies no arguments; opaque lists retain their separate identity. */
function appliedArguments(
  call: CallExpression,
  value: Expression | undefined,
): readonly Expression[] | undefined {
  return value === undefined ? [] : framedAppliedArguments(call, value);
}
