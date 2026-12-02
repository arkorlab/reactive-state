import { type Expression, isCallExpression, isNewExpression } from 'typescript/ast';

import { eventPromiseExecutorInputs, eventThenableInputs } from './event-promise-executors.ts';
import { withResolversInputs } from './multipart-with-resolvers.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** The native that answers a promise fulfilled with what it is given first. */
const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);

/** Await adopts source-written thenable settlements and native resolve's first input. */
export function awaitedHolderInputs(source: Expression): readonly Expression[] {
  const resolved = isCallExpression(source)
    ? nativePrefixArguments(source, RESOLVES, 1)?.[0]
    : undefined;
  return [
    ...withResolversInputs(source),
    ...eventThenableInputs(source),
    ...(isNewExpression(source) ? eventPromiseExecutorInputs(source) : []),
    ...(resolved === undefined ? [] : [resolved]),
  ];
}
