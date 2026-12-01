import {
  type CallExpression,
  type Expression,
  isSpreadElement,
  type NewExpression,
} from 'typescript/ast';

import { framedArgumentPrefix } from './framed-keys.ts';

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
          ...exposedAt(each, index - position),
          argument.expression,
          ...(each.alternatives ?? []),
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

/** An exposed tuple keeps its original possible selected value beside recorded replacements. */
function exposedAt(
  prefix: ReturnType<typeof framedArgumentPrefix>,
  index: number,
): readonly Expression[] {
  const value = prefix.values[index];
  return value === undefined || prefix.alternatives === undefined ? [] : [value];
}
