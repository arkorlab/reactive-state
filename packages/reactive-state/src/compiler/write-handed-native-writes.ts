import type { Node } from 'typescript/ast';

import { writtenArgumentBy, writtenBy } from './written.ts';

/**
 * What a call of one of the language's globals writes among what it is given: what `writtenBy`
 * answers — what it changes first, `Object.assign`'s target — and what `writtenArgumentBy` tells
 * beside it, which leaves out what `writtenBy` already answers.
 */
export function nativeWritten(call: Node): readonly Node[] {
  const primary = writtenBy(call);
  const beside = writtenArgumentBy(call);
  return primary === undefined ? beside : [primary, ...beside];
}
