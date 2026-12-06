import {
  type CallExpression,
  type Expression,
  isSpreadElement,
  type NewExpression,
} from 'typescript/ast';

import { framedArgumentPrefix, framedPossibleArguments } from './framed-keys.ts';

/** A spread itself carries the possible values of an unresolved argument list. */
export function argumentValues(given: readonly Expression[]): readonly Expression[] {
  return given.map((each) => (isSpreadElement(each) ? each.expression : each));
}

/** Only fixed splice controls are excluded. An earlier spread can shift an argument into an insertion. */
export function nativeSpliceArguments(given: readonly Expression[]): readonly Expression[] {
  const [start, count] = given;
  if (start !== undefined && isSpreadElement(start)) return given;
  return given.slice(count !== undefined && isSpreadElement(count) ? 1 : 2);
}

/** Possible values in one native argument position, without ordinary callee parameter flow. */
export function nativeArgumentAt(
  call: CallExpression | NewExpression,
  given: readonly Expression[],
  index: number,
): readonly Expression[] {
  const prefix = framedArgumentPrefix(call, given, index + 1);
  if (!prefix.unknown) {
    const value = prefix.values[index];
    return value === undefined ? [] : [value];
  }
  const selected: Expression[] = [];
  const pending = given.toReversed();
  let position = 0;
  let uncertain = false;
  for (
    let argument = pending.pop();
    argument !== undefined && position <= index;
    argument = pending.pop()
  ) {
    if (isSpreadElement(argument)) {
      const each = framedArgumentPrefix(call, [argument], index - position + 1);
      if (each.unknown) {
        selected.push(
          ...possiblePrefixValues(each, index - position, uncertain),
          argument.expression,
          ...framedPossibleArguments(each),
        );
        uncertain = true;
      } else {
        pending.push(...each.values.toReversed());
      }
      continue;
    }
    if (uncertain || position === index) selected.push(argument);
    position += 1;
  }
  return selected;
}

/** An earlier unresolved spread can shift any of this prefix's leading values into the slot. */
function possiblePrefixValues(
  prefix: ReturnType<typeof framedArgumentPrefix>,
  index: number,
  shifted: boolean,
): readonly Expression[] {
  if (shifted) return prefix.values.slice(0, index + 1);
  const value = prefix.values[index];
  return value === undefined || prefix.alternatives === undefined ? [] : [value];
}
