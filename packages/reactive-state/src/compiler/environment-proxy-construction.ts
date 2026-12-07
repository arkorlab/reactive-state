import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const CONSTRUCT = new Set(['Reflect.construct']);
const PROXY = new Set(['Proxy']);

interface SourceReading {
  readonly value: Expression;
  readonly keys: readonly string[];
}

/** Reflected native Proxy constructions retain their original target and selected member path. */
export function environmentConstructedProxySources(
  call: CallExpression,
  keys: readonly string[],
): readonly SourceReading[] | undefined {
  const given = nativePrefixArguments(call, CONSTRUCT, 2);
  if (given === undefined) return knownConstructCall(call) ? undefined : [];
  const constructor = given[0];
  if (constructor === undefined || !framedNativeConstructor(constructor, PROXY)) return [];
  const input = given[1];
  if (input === undefined) return undefined;
  const supplied = framedAppliedArguments(call, input);
  if (supplied === undefined) return undefined;
  const prefix = framedArgumentPrefix(call, supplied, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const target = prefix.values[0];
  return target === undefined ? [] : [{ value: target, keys }];
}

/** An unresolved prefix of a proven native construct frame keeps the conservative result. */
function knownConstructCall(call: CallExpression): boolean {
  if (framedNativeArguments(call, CONSTRUCT) !== undefined) return true;
  const callee = unwrapped(call.expression);
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) {
    const wrapper = frameMemberName(callee);
    if (
      (wrapper === 'call' || wrapper === 'apply') &&
      framedNativeConstructor(callee.expression, CONSTRUCT)
    )
      return true;
  }
  const bound = boundCallOf(call);
  return bound !== undefined && framedNativeConstructor(bound.source, CONSTRUCT);
}
