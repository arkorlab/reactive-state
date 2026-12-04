import {
  type Expression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  isSpreadAssignment,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { memberName } from './write-member-names.ts';

/**
 * What `Iterator.from` is handed that it steps bare, by a `next` of the code's own, whose answers
 * the walk does not read: it follows what an iterable holds, not what a step answers.
 */

/** Whether `literal`, written where it is handed, shows no `next` it may step, of no prototype. */
function namesNoStep(literal: ObjectLiteralExpression): boolean {
  return literal.properties.every((member) => {
    const name = isSpreadAssignment(member) ? undefined : memberName(member.name);
    return name !== undefined && name !== 'next' && name !== '__proto__';
  });
}

/**
 * Whether what `Iterator.from` is handed (`given`) may be stepped by a `next` of the code's own:
 * anything but a list or a literal written there, whose `next` it shows (`namesNoStep`). What a name
 * holds may be given a `next` after, and a parameter may be given more than its default shows.
 */
export function stepsBare(given: Expression | undefined): boolean {
  if (given === undefined) {
    return false;
  }
  const at = unwrapped(given);
  return !isArrayLiteralExpression(at) && !(isObjectLiteralExpression(at) && namesNoStep(at));
}
