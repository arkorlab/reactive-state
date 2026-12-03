import { type CallExpression, type Expression, isSpreadElement } from 'typescript/ast';

import { framedWrittenArray } from './framed-array-factories.ts';
import {
  framedAppliedArguments,
  framedArgumentPrefix,
  framedPossibleArguments,
} from './framed-keys.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { spreadElements, spreadValues } from './write-spread-elements.ts';

export interface ForwardedInputs {
  /** The arguments with known positions, or the original list when it can be read directly. */
  readonly args: readonly Expression[];
  readonly possible?: readonly Expression[];
}

export function forwardedCall(call: CallExpression): ForwardedInputs {
  const [ignored, ...args] = call.arguments;
  if (ignored === undefined || !isSpreadElement(ignored)) return { args };
  const prefix = framedArgumentPrefix(call, call.arguments, Infinity);
  if (!prefix.unknown) return { args: prefix.values.slice(1) };
  const known = prefix.knownLength ?? prefix.values.length;
  const fixed = new Set(prefix.values.slice(0, known));
  return {
    args: prefix.values.slice(1, known),
    possible: [
      ...prefix.values.slice(known),
      ...framedPossibleArguments(prefix),
      ...unreadSpreadInputs(call, fixed),
    ],
  };
}

export function forwardedApply(call: CallExpression, index: number): ForwardedInputs {
  const prefix = framedArgumentPrefix(call, call.arguments, index + 1, false);
  if (prefix.unknown) {
    return {
      args: [],
      possible: nativeArgumentAt(call, call.arguments, index).flatMap((value) =>
        spreadValues(value),
      ),
    };
  }
  const list = prefix.values[index];
  if (list === undefined) return { args: [] };
  const args = framedAppliedArguments(call, list);
  return args === undefined ? { args: [], possible: spreadValues(list) } : { args };
}

/** Recover unread carriers without repeating known positions from their containing literal. */
export function unreadSpreadInputs(
  binding: CallExpression,
  prefix: ReadonlySet<Expression>,
): readonly Expression[] {
  const found: Expression[] = [];
  for (const argument of binding.arguments) {
    if (!isSpreadElement(argument) || !framedArgumentPrefix(binding, [argument], Infinity).unknown)
      continue;
    const carrier = argument.expression;
    if (framedWrittenArray(carrier, true) === undefined) found.push(carrier);
    for (const value of spreadElements(carrier)) {
      if (!prefix.has(value)) found.push(value);
    }
  }
  return found;
}
