import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { regexpRejectionValues } from './render-regexp-continuation-inputs.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';
import { promiseSetInputs } from './write-promise-set-inputs.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const ALL: ReadonlySet<string> = new Set(['Promise.all']);
const SETTLED: ReadonlySet<string> = new Set(['Promise.allSettled']);
const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const LIMIT = { inputs: 2048 } as const;

/** Awaited native batch selections keep each selected element or settled record value. */
export function regexpBatchSelections(
  call: CallExpression,
  keys: RegexpSelection['keys'],
  resolve: (value: Expression) => readonly Expression[] | undefined,
): readonly RegexpSelection[] | undefined {
  if (keys.length === 0) return [];
  const input = allInput(call);
  if (input === null) return [];
  if (input === undefined) return undefined;
  const collected = batchValues(call, input.value);
  if (collected === undefined) return undefined;
  const [key, ...rest] = keys;
  const selection = recordSelection(input.settled, rest);
  if (selection === undefined) return [];
  const index = key === undefined ? undefined : arrayIndex(key);
  if (key !== undefined && index === undefined) return [];
  const chosen =
    index === undefined || !collected.precise
      ? collected.values
      : collected.values.slice(index, index + 1);
  const found: RegexpSelection[] = [];
  for (const item of chosen) {
    if (isOmittedExpression(item)) continue;
    const answers = batchItemAnswers(item, input.settled, selection.field, resolve);
    if (answers === undefined || found.length + answers.length > LIMIT.inputs) return undefined;
    found.push(...answers.map((value) => ({ value, keys: selection.keys })));
  }
  return found;
}

/** A settled record supplies values or reasons only through its corresponding selected field. */
function recordSelection(
  settled: boolean,
  keys: RegexpSelection['keys'],
): { readonly field: string | undefined; readonly keys: RegexpSelection['keys'] } | undefined {
  if (!settled) return { field: undefined, keys };
  if (keys.length === 0) return undefined;
  const field = keys[0];
  if (field !== undefined && field !== 'value' && field !== 'reason') return undefined;
  return { field, keys: keys.slice(1) };
}

/** Fulfill value inputs; rejection reasons remain original values until separately awaited. */
function batchItemAnswers(
  item: Expression,
  settled: boolean,
  field: string | undefined,
  resolve: (value: Expression) => readonly Expression[] | undefined,
): readonly Expression[] | undefined {
  const values = !settled || field === undefined || field === 'value' ? resolve(item) : [];
  const reasons =
    settled && (field === undefined || field === 'reason') ? regexpRejectionValues(item) : [];
  return values === undefined || reasons === undefined ? undefined : [...values, ...reasons];
}

/** A non-native call is excluded; an unknown native first argument stays conservative. */
function allInput(
  call: CallExpression,
): { readonly value: Expression; readonly settled: boolean } | null | undefined {
  const settled = nativePrefixArguments(call, SETTLED, 1);
  if (settled !== undefined)
    return settled[0] === undefined ? undefined : { value: settled[0], settled: true };
  const direct = nativePrefixArguments(call, ALL, 1);
  if (direct !== undefined)
    return direct[0] === undefined ? undefined : { value: direct[0], settled: false };
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return null;
  const method = frameMemberName(member);
  if (
    (method !== 'all' && method !== 'allSettled') ||
    !framedNativeConstructor(member.expression, PROMISES)
  )
    return null;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  const value = prefix.values[0];
  return value === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
    ? undefined
    : { value, settled: method === 'allSettled' };
}

/** Literal array positions or a source-known native Set retain their original element nodes. */
function batchValues(
  call: CallExpression,
  input: Expression,
): { readonly values: readonly Expression[]; readonly precise: boolean } | undefined {
  const elements = framedAppliedArguments(call, input);
  if (elements === undefined) {
    const set = promiseSetInputs(call, input);
    return set === undefined ? undefined : { values: set.values, precise: false };
  }
  const prefix = framedArgumentPrefix(call, elements, LIMIT.inputs + 1);
  if (
    prefix.unknown ||
    (prefix.alternatives?.length ?? 0) > 0 ||
    prefix.values.length > LIMIT.inputs
  )
    return undefined;
  return { values: prefix.values, precise: true };
}

/** A result array's own numeric slots use canonical nonnegative integer names. */
function arrayIndex(key: string): number | undefined {
  if (!/^(?:0|[1-9]\d*)$/u.test(key)) return undefined;
  const number = Number(key);
  return Number.isSafeInteger(number) ? number : undefined;
}

/** A separately awaited selected field fulfills only its chosen element's field. */
export function regexpBatchFields(
  call: CallExpression,
  keys: RegexpSelection['keys'],
  point: Expression,
  resolve: (value: Expression) => readonly Expression[] | undefined,
): readonly Expression[] | undefined {
  const batch = regexpBatchSelections(call, keys, resolve);
  if (batch === undefined) return undefined;
  const found: Expression[] = [];
  for (const entry of batch) {
    const named = entry.keys.filter((key): key is string => key !== undefined);
    if (named.length !== entry.keys.length) return undefined;
    if (named.length === 0) found.push(entry.value);
    else
      found.push(
        ...framedSelectedValues(entry.value, named, point).flatMap((selected) =>
          selected.keys.length === 0 ? [selected.value] : [],
        ),
      );
  }
  return found;
}
