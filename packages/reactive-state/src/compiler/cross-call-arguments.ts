import { type CallExpression, type Expression, isSpreadElement } from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';
import type { Keys } from './write-declarations.ts';

/** A runtime argument or a possible element of a source-visible spread receiver. */
export interface SelectedArgument {
  readonly value: Expression;
  readonly keys: Keys;
}

const cached = new WeakMap<CallExpression, Map<number, readonly SelectedArgument[]>>();

/** Only the native wrapper's source/receiver positions, never ordinary callee parameter flow. */
export function borrowedArgumentAt(
  call: CallExpression,
  index: number,
): readonly SelectedArgument[] {
  const known = cached.get(call) ?? new Map<number, readonly SelectedArgument[]>();
  const found = known.get(index);
  if (found !== undefined) return found;
  const prefix = framedArgumentPrefix(call, call.arguments, index + 1);
  const value = prefix.values[index];
  let result: readonly SelectedArgument[] = [];
  if (prefix.unknown) result = possibleArguments(call, index, prefix);
  else if (value !== undefined) result = [{ value, keys: [] }];
  known.set(index, result);
  cached.set(call, known);
  return result;
}

/** Unknown-length spreads may be empty; later arguments can still occupy the selected slot. */
function possibleArguments(
  call: CallExpression,
  index: number,
  prefix: ReturnType<typeof framedArgumentPrefix>,
): readonly SelectedArgument[] {
  const written = new Set(prefix.alternatives);
  const first = prefix.values[index];
  if (first !== undefined) written.add(first);
  const selected: SelectedArgument[] = [];
  const pending = call.arguments.toReversed();
  let position = 0;
  let uncertain = false;
  for (
    let argument = pending.pop();
    argument !== undefined && position <= index;
    argument = pending.pop()
  ) {
    if (isSpreadElement(argument)) {
      const spread = framedArgumentPrefix(call, [argument], index - position + 1);
      if (spread.unknown) {
        selected.push({ value: argument.expression, keys: [undefined] });
        uncertain = true;
      } else {
        pending.push(...spread.values.toReversed());
      }
      continue;
    }
    if (uncertain || position === index) {
      selected.push({ value: argument, keys: [] });
      written.delete(argument);
    }
    position += 1;
  }
  return [...selected, ...[...written].map((value) => ({ value, keys: [] }))];
}

/** The receiver of a bind, when the first value is known even through a fixed spread. */
export function boundReceiver(call: CallExpression): Expression | undefined {
  const { arguments: given } = call;
  const first = given[0];
  if (first === undefined || !isSpreadElement(first)) return first;
  const prefix = framedArgumentPrefix(call, given, 1);
  return prefix.unknown || prefix.alternatives !== undefined ? undefined : prefix.values[0];
}
