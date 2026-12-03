import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { boundCallsOf } from './cross-bound-calls.ts';
import { borrowedCallsOf } from './cross-calls.ts';
import { frameBindingOf, frameMemberName } from './framed-bindings.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedPropertyNames } from './framed-symbol-keys.ts';
import { nativePairArguments, nativePrefixArguments } from './write-prototype-arguments.ts';

/** Source-known descriptor getters keep their original explicit invocation receiver. */
const DESCRIPTORS: ReadonlySet<string> = new Set([
  'Object.getOwnPropertyDescriptor',
  'Reflect.getOwnPropertyDescriptor',
]);
const EVENTS: ReadonlySet<string> = new Set(['Event']);
const ALL_DESCRIPTORS: ReadonlySet<string> = new Set(['Object.getOwnPropertyDescriptors']);

/** Only invoking the extracted native accessor reads its receiver; binding alone does not. */
export function eventGetterReceivers(node: Node): readonly Expression[] {
  if (!isCallExpression(node)) return [];
  return [...borrowedCallsOf(node), ...boundCallsOf(node)].flatMap((frame) => {
    return frame.sourceKeys.length === 0 &&
      frame.receiverKeys.length === 0 &&
      timestampGetter(frame.source)
      ? [frame.receiver]
      : [];
  });
}

/** Whole immutable local aliases and original member keys retain the descriptor's getter field. */
function timestampGetter(expression: Expression): boolean {
  let value = unwrapped(expression);
  let keys: readonly (string | undefined)[] = [];
  const seen = new Set<Expression>();
  while (!seen.has(value)) {
    seen.add(value);
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      keys = [frameMemberName(value), ...keys];
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) break;
    const selected = constantValue(value);
    if (selected === undefined) return false;
    keys = [...selected.keys, ...keys];
    value = selected.value;
  }
  return isCallExpression(value) && descriptorGetter(value, keys);
}

/** A single descriptor or the matching entry in a descriptor map selects the native getter. */
function descriptorGetter(value: CallExpression, keys: readonly (string | undefined)[]): boolean {
  if (
    keys.length === 2 &&
    (keys[0] === 'timeStamp' || keys[0] === undefined) &&
    keys[1] === 'get'
  ) {
    const target = nativePrefixArguments(value, ALL_DESCRIPTORS, 1)?.[0];
    return target !== undefined && nativePrototype(target);
  }
  if (keys.length !== 1 || keys[0] !== 'get') return false;
  const args = nativePairArguments(value, DESCRIPTORS);
  const target = args?.[0];
  const key = args?.[1];
  if (target === undefined || key === undefined || !nativePrototype(target)) return false;
  const names = framedPropertyNames(key);
  return names === undefined || names.includes('timeStamp');
}

/** Source-owned descriptor APIs and ordinary getter targets establish no Event accessor identity. */
function nativePrototype(expression: Expression): boolean {
  let value = unwrapped(expression);
  const seen = new Set<Expression>();
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const next = constantValue(value);
    if (next === undefined || next.keys.length > 0) return false;
    value = next.value;
  }
  return (
    (isPropertyAccessExpression(value) || isElementAccessExpression(value)) &&
    frameMemberName(value) === 'prototype' &&
    framedNativeConstructor(value.expression, EVENTS)
  );
}

/** A const binding contributes its original initializer and written destructuring keys only. */
function constantValue(
  name: Expression,
): { readonly value: Expression; readonly keys: readonly string[] } | undefined {
  if (!isIdentifier(name)) return undefined;
  const selected = frameBindingOf(name);
  const binding = selected?.binding;
  if (
    binding === undefined ||
    !isVariableDeclaration(binding) ||
    !isVariableDeclarationList(binding.parent) ||
    !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
    binding.initializer === undefined
  )
    return undefined;
  return { value: unwrapped(binding.initializer), keys: selected?.keys ?? [] };
}
