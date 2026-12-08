import type { CallExpression, Expression, Node } from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { borrowedCallsOf, ownCallerBefore } from './cross-calls.ts';
import { functionSources } from './cross-functions.ts';
import { callableAnswers } from './write-call-returns.ts';

/** Original synchronous source-helper returns supply possible Event receivers, never caller substitutions. */

/** Existing source-call frames retain lexical answers and exclude replaced native caller properties. */
export function eventHelperAnswers(call: CallExpression, awaited = false): readonly Expression[] {
  const sources: { readonly functions: readonly Node[]; readonly caller?: CallExpression }[] = [
    functionSources(call.expression),
    ...borrowedCallsOf(call).map(({ source, sourceKeys }) => {
      const functions = functionSources(source, sourceKeys);
      return { ...functions, caller: call };
    }),
  ];
  const bound = boundCallOf(call);
  if (bound !== undefined)
    sources.push({ ...functionSources(bound.source), caller: bound.binding });
  return sources.flatMap(({ functions, caller }) => {
    const answers = functions.flatMap((fn) => {
      if (caller !== undefined && ownCallerBefore(fn, caller)) return [];
      return callableAnswers(fn, awaited);
    });
    return answers;
  });
}
