import {
  type CallExpression,
  isArrowFunction,
  type TaggedTemplateExpression,
} from 'typescript/ast';

import { answersLater, type Answering } from './answers.ts';
import { jsonReviverCall } from './argument-native-calls.ts';
import { thisOwner } from './class-member-entries.ts';
import { metadataCallee } from './input-callees.ts';
import { reviverDefaults, skipsReviver } from './input-native-callbacks.ts';
import type { Source } from './write-origin-values.ts';
import type { AnswerContext } from './write-recursive-answers.ts';

/** JSON supplies fresh inputs, but a source reviver can replace them with a captured value. */
export function reviverKeepsFormal(
  call: CallExpression | TaggedTemplateExpression,
  deep: boolean,
  receiver: Source['receiver'],
  captured: (fn: Answering, context: AnswerContext) => boolean,
): boolean {
  const { input, decision: reviver } = jsonReviverCall(call, (value) =>
    metadataCallee(value, 'captures'),
  );
  if (skipsReviver(input) || reviver.kind === 'accepted') return false;
  if (reviver.kind === 'rejected') return true;
  const { fn } = reviver;
  if (!deep && answersLater(fn)) return false;
  const lexical = isArrowFunction(fn) && thisOwner(fn) === thisOwner(call) ? receiver : undefined;
  return captured(fn, { defaults: reviverDefaults(fn, input), receiver: lexical });
}
