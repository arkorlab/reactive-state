import type { CallExpression, Expression, Node } from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { borrowedCalleeOf, ownCallerBefore } from './cross-calls.ts';
import { functionSources } from './cross-functions.ts';
import { callableAnswers } from './write-call-returns.ts';

/** Original synchronous source-helper returns supply possible Event receivers, never caller substitutions. */

/** Existing source-call frames retain lexical answers and exclude replaced native caller properties. */
export function eventHelperAnswers(call: CallExpression, awaited = false): readonly Expression[] {
  return invokedHelperFunctions(call).flatMap((fn) => callableAnswers(fn, awaited));
}

/** Direct, borrowed and bound source functions actually invoked by native forwarding. */
export function invokedHelperFunctions(call: CallExpression): readonly Node[] {
  const targets = [...functionSources(call.expression).functions];
  const borrowed = borrowedCalleeOf(call);
  if (borrowed !== undefined) {
    for (const source of borrowed.sources) {
      const functions = functionSources(source.value, source.keys).functions;
      targets.push(...functions.filter((fn) => !ownCallerBefore(fn, call)));
    }
  }
  const bound = boundCallOf(call);
  if (bound !== undefined) {
    const functions = functionSources(bound.source).functions;
    targets.push(...functions.filter((fn) => !ownCallerBefore(fn, bound.binding)));
  }
  return targets;
}
