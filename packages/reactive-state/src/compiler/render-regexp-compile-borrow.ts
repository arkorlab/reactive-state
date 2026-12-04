import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isVariableDeclaration,
  isVariableStatement,
  isPropertyAccessExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { eventHelperAnswers } from './event-helper-returns.ts';
import { eventMemberParameterInputs } from './event-parameter-selections.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';

const COMPILE: ReadonlySet<string> = new Set(['RegExp.prototype.compile']);
const APPLY: ReadonlySet<string> = new Set(['Reflect.apply']);
const SLOTS = { reflected: 2, answers: 2048 } as const;

/** Original receiver of a native borrowed compile when a spread hides wrapper positions. */
export function regexpCompileBorrowedSpread(call: CallExpression): Expression | null | undefined {
  const callee = unwrapped(call.expression);
  if (framedNativeConstructor(callee, APPLY)) return reflectSpread(call);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const method = frameMemberName(callee);
  if (
    (method !== 'call' && method !== 'apply') ||
    !framedNativeConstructor(callee.expression, COMPILE)
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return null;
  return prefix.values[0];
}

/** Reflect.apply requires its original first argument to be the native callable. */
function reflectSpread(call: CallExpression): Expression | null | undefined {
  const prefix = framedArgumentPrefix(call, call.arguments, SLOTS.reflected);
  const target = prefix.values[0];
  if (target !== undefined) {
    if (!framedNativeConstructor(target, COMPILE)) return undefined;
    return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? null : prefix.values[1];
  }
  return helperSpread(call);
}

/** A source-written synchronous tuple can supply the native callable and receiver. */
function helperSpread(call: CallExpression): Expression | null | undefined {
  const first = call.arguments[0];
  if (first === undefined || !isSpreadElement(first)) return undefined;
  const source = helperTupleSource(first.expression);
  if (source === null || source === undefined) return source;
  const receivers: Expression[] = [];
  let checked = 0;
  for (const answer of eventHelperAnswers(source)) {
    checked += 1;
    if (checked > SLOTS.answers) return null;
    const receiver = tupleReceiver(call, answer);
    if (receiver === null) return null;
    if (receiver !== undefined) receivers.push(receiver);
    if (receivers.length > 1) return null;
  }
  return receivers[0];
}

/** A readable first slot can rule out native compile even when a later spread is unknown. */
function tupleReceiver(call: CallExpression, answer: Expression): Expression | null | undefined {
  const args = framedAppliedArguments(call, answer);
  if (args === undefined) return undefined;
  const selected = framedArgumentPrefix(call, args, SLOTS.reflected);
  const method = selected.values[0];
  if (method !== undefined && !nativeCompileMethod(method)) return undefined;
  if (selected.unknown || (selected.alternatives?.length ?? 0) > 0) return null;
  return method === undefined ? undefined : selected.values[1];
}

/** A closed immutable alias retains a helper call; exposed tuples remain conservative. */
function helperTupleSource(expression: Expression): CallExpression | null | undefined {
  let value = unwrapped(expression);
  const aliases = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const selected = frameBindingOf(value);
    if (selected === undefined || selected.keys.length > 0 || aliases.has(selected.binding))
      return undefined;
    const binding = selected.binding;
    if (
      !isVariableDeclaration(binding) ||
      binding.initializer === undefined ||
      !isVariableStatement(binding.parent.parent) ||
      !/^const\s/u.test(binding.parent.parent.getText())
    )
      return undefined;
    aliases.add(binding);
    value = unwrapped(binding.initializer);
  }
  if (argumentArrayExposed(expression, aliases)) return null;
  return isCallExpression(value) ? value : undefined;
}

/** A helper formal can itself retain the caller's native callable. */
function nativeCompileMethod(value: Expression): boolean {
  return (
    framedNativeConstructor(value, COMPILE) ||
    (isIdentifier(value) &&
      eventMemberParameterInputs(value).some((input) => framedNativeConstructor(input, COMPILE)))
  );
}
