import { type Expression, isCallExpression } from 'typescript/ast';

import { functionSources } from './cross-functions.ts';
import { framedObjectSources } from './framed-object-members.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';
import { callableAnswers } from './write-call-returns.ts';
import { returnedArguments } from './write-return-arguments.ts';

const LIMIT = 2048;

/** Original source selections, including synchronous helper answers and their formal arguments. */
export function regexpHelperSelections(
  value: Expression,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const named = keys.filter((each): each is string => each !== undefined);
  if (named.length !== keys.length) return [];
  const found: RegexpSelection[] = [...(framedObjectSources(value, named) ?? [])];
  if (!isCallExpression(value)) return found;
  for (const fn of functionSources(value.expression).functions) {
    for (const answer of callableAnswers(fn)) {
      found.push({ value: answer, keys: named });
      const actuals = returnedArguments(
        fn,
        answer,
        { call: value, borrowed: false },
        { path: named },
      );
      for (const item of actuals)
        found.push({ value: item.value, keys: [...item.path, ...named.slice(item.consumed ?? 0)] });
      if (found.length > LIMIT) return undefined;
    }
  }
  return found;
}
