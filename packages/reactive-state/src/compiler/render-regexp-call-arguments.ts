import { type CallExpression, type Expression, isExpression } from 'typescript/ast';

import { functionSources } from './cross-functions.ts';
import { receiverSources } from './receiver-sources.ts';
import { callableAnswers } from './write-call-returns.ts';
import { returnedArguments } from './write-return-arguments.ts';

/** A returned formal retains its original caller argument only when its wrapper is consumed. */
export function regexpCallArguments(call: CallExpression, awaited = false): readonly Expression[] {
  return functionSources(call.expression).functions.flatMap((fn) => {
    return callableAnswers(fn, awaited).flatMap((answer) => {
      return returnedArguments(fn, answer, { call, borrowed: false }).flatMap(({ value, path }) =>
        path.length === 0 ? [value] : receiverSources(value, path).filter(isExpression),
      );
    });
  });
}
