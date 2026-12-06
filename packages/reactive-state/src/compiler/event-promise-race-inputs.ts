import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import {
  framedAppliedArguments,
  framedArgumentPrefix,
  framedPossibleArguments,
} from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Explicitly awaited native race and any results keep possible original iterable fulfillments. */
const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const METHODS: ReadonlySet<string> = new Set(['any', 'race']);
const RACES: ReadonlySet<string> = new Set(['Promise.any', 'Promise.race']);

/** Existing native frames retain the original first iterable, including whole constructor aliases. */
function raceInput(call: CallExpression): Expression | undefined {
  const input = nativePrefixArguments(call, RACES, 1)?.[0];
  if (input !== undefined) return input;
  const method = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) ||
    !METHODS.has(frameMemberName(method) ?? '') ||
    !framedNativeConstructor(method.expression, PROMISES)
  )
    return undefined;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 ? undefined : prefix.values[0];
}

/** Every original visible candidate remains possible; this positive proof never predicts a winner. */
export function eventPromiseRaceInputs(call: CallExpression): readonly Expression[] {
  const input = raceInput(call);
  if (input === undefined) return [];
  const entries = framedAppliedArguments(call, input);
  if (entries === undefined) return [];
  const prefix = framedArgumentPrefix(call, entries, Infinity);
  if (!prefix.unknown && (prefix.alternatives?.length ?? 0) === 0) return prefix.values;
  const named = new Set(prefix.values);
  for (const value of framedPossibleArguments(prefix)) named.add(value);
  return [...named];
}
