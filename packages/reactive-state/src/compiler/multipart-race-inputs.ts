import { type Expression, isCallExpression } from 'typescript/ast';

import { thenableThisSources } from './event-thenable-this.ts';
import {
  appliedWithoutList,
  callsNativeProducer,
  iterableRejectionInputs,
} from './multipart-all-rejections.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const RACE_ANY: ReadonlySet<string> = new Set(['Promise.any', 'Promise.race']);

/** Native race and any may fulfill with a source-written iterable element. */
export function raceFulfillmentInputs(value: Expression): readonly Expression[] | undefined {
  const thisInputs = thenableThisSources(value);
  if (!isCallExpression(value)) return thisInputs;
  const prefix = nativePrefixArguments(value, RACE_ANY, 1);
  if (prefix === undefined && !appliedWithoutList(value) && callsNativeProducer(value, RACE_ANY))
    return undefined;
  const input = prefix?.[0];
  if (input === undefined) return thisInputs;
  const sources = iterableRejectionInputs(input, value);
  return sources === undefined ? undefined : [...sources, ...thisInputs];
}
