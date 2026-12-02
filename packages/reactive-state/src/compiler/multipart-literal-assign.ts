import {
  type CallExpression,
  isObjectLiteralExpression,
  isSpreadAssignment,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { assignedOptionsBodies } from './multipart-assigned-options.ts';
import type { BodyReading } from './multipart-readings.ts';

/**
 * What an `Object.assign` of nothing but object literals written in it, with no spread, shows of the
 * body: read as native `Object.assign` is only where nothing replaced it, its history is quiet and
 * a `FormData` is the one the code constructs (`assignedOptionsBodies`), so that a setter the first
 * literal carries, a replaced native or a typed body that is not one construct no `FormData`. A
 * call with any other argument — a variable, a spread, another call — is none of it: its options
 * are read through what it assigns from and into (`multipart-assign-spreads.ts`).
 */
export function literalAssignReading(call: CallExpression): BodyReading | undefined {
  const written =
    call.arguments.length > 0 &&
    call.arguments.every((argument) => {
      const value = unwrapped(argument);
      return (
        !isSpreadElement(argument) &&
        isObjectLiteralExpression(value) &&
        value.properties.every((property) => !isSpreadAssignment(property))
      );
    });
  return written ? { bodies: assignedOptionsBodies(call), overwrites: false } : undefined;
}
