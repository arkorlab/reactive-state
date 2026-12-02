import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isExpression,
  isNewExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { iterableRejectionInputs } from './multipart-all-rejections.ts';
import { sourceHelperAnswers } from './multipart-promise-candidates.ts';
import { receiverSources } from './receiver-sources.ts';
import type { Keys } from './write-declarations.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const ANY: ReadonlySet<string> = new Set(['Promise.any']);
const INPUT_LIMIT = 2048;

/** A selected AggregateError slot retains the matching source-written rejection input. */
export function anyRejectionInputs(
  call: CallExpression,
  keys: Keys,
): readonly Expression[] | undefined {
  const input = nativePrefixArguments(call, ANY, 1)?.[0];
  if (input === undefined || keys.length < 2 || (keys[0] !== undefined && keys[0] !== 'errors'))
    return [];
  const index = keys[1];
  const pending: Expression[] = [input];
  const seen = new Set<Expression>();
  const found: Expression[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const current = unwrapped(next);
    if (seen.has(current)) continue;
    seen.add(current);
    if (seen.size > INPUT_LIMIT) return undefined;
    pending.push(
      ...receiverSources(current, [])
        .filter(isExpression)
        .filter((source) => unwrapped(source) !== current),
    );
    const choices =
      index === undefined
        ? framedSelectedMembers(current, [], call)
        : framedSelectedValues(current, [index], call);
    for (const choice of choices)
      if (keepChoice(choice, current, { call, pending, found })) return undefined;
  }
  return found;
}

/** An unresolved helper iterable can return or receive source-visible rejection inputs. */
function keepChoice(
  choice: { readonly value: Expression; readonly keys: readonly string[] },
  current: Expression,
  state: {
    readonly call: CallExpression;
    readonly pending: Expression[];
    readonly found: Expression[];
  },
): boolean {
  const { call, pending, found } = state;
  const selected = unwrapped(choice.value);
  if (selected !== current && choice.keys.length === 0) {
    found.push(choice.value);
    return false;
  }
  if (isCallExpression(selected) || isNewExpression(selected)) {
    const iterable = iterableRejectionInputs(selected, call);
    if (iterable === undefined) return true;
    found.push(...iterable);
  }
  if (isCallExpression(selected)) {
    pending.push(...sourceHelperAnswers(selected));
    const args = selected.arguments.filter(isExpression);
    pending.push(...args);
    found.push(...args);
  } else if (choice.keys.length === 0)
    found.push(...receiverSources(current, [undefined]).filter(isExpression));
  return false;
}
