import { type CallExpression, type Expression, isIdentifier } from 'typescript/ast';

import { boundCallOf, type BoundCall } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { regexpRevocableSelections } from './render-regexp-revocable.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

interface SourceReading {
  readonly value: Expression;
  readonly keys: readonly string[];
}

const REVOCABLE = new Set(['Proxy.revocable']);

/** The original proxy field retains its native target and remaining environment member path. */
export function environmentRevocableSources(
  call: CallExpression,
  keys: readonly string[],
): readonly SourceReading[] | undefined {
  if (keys[0] !== 'proxy') return [];
  const selected = regexpRevocableSelections(call, keys);
  if (selected === undefined) return undefined;
  const sources: SourceReading[] = selected.map(({ value }) => {
    const remaining = keys.slice(1);
    return { value, keys: remaining };
  });
  const target = boundRevocableTarget(call);
  if (target === null) return undefined;
  if (target !== undefined) sources.push({ value: target, keys: keys.slice(1) });
  return sources;
}

/** A bound target keeps its earliest argument, across the ordinary native call wrappers. */
function boundRevocableTarget(call: CallExpression): Expression | undefined | null {
  const matched: { bound?: BoundCall } = {};
  const given = nativePrefixArguments(
    call,
    (expression) => {
      const target = unwrapped(expression);
      if (isIdentifier(target) && framedAssignedValues(target).length > 0) return false;
      const bound = boundCallOf({ expression: target });
      if (bound === undefined || !framedNativeConstructor(bound.source, REVOCABLE)) return false;
      matched.bound = bound;
      return true;
    },
    1,
  );
  const { bound } = matched;
  if (bound === undefined) return undefined;
  const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return null;
  return prefix.values[1] ?? (given === undefined ? null : given[0]);
}
