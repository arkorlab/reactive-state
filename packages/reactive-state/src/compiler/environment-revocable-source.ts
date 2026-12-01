import type { CallExpression, Expression } from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { regexpRevocableSelections } from './render-regexp-revocable.ts';
import { nativeBoundPrefixArguments } from './write-prototype-arguments.ts';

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
  const bound = boundCallOf(call);
  if (bound === undefined || !framedNativeConstructor(bound.source, REVOCABLE)) return sources;
  const given = nativeBoundPrefixArguments(call, REVOCABLE, 1, bound);
  if (given === undefined) return undefined;
  const target = given[0];
  if (target !== undefined) sources.push({ value: target, keys: keys.slice(1) });
  return sources;
}
