import {
  type CallExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import {
  copiedSetterEffect,
  discardingAssignTarget,
  literalAssignedBody,
  originalOptionsAssign,
} from './multipart-assigned-options.ts';
import type { BodyReading } from './multipart-readings.ts';

/**
 * What an `Object.assign` of nothing but object literals written in it, with no spread, shows of the
 * body: read as native `Object.assign` is only where nothing replaced it, its history is quiet and
 * the final own body is available to the general FormData reader, so that a setter the first
 * literal carries or a replaced native supplies no proven assignment. A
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
  if (!written) return undefined;
  const body = literalAssignedBody(call);
  if (body !== undefined) return { bodies: [body], overwrites: true };
  const first = call.arguments[0];
  const target = first === undefined ? undefined : unwrapped(first);
  if (
    target !== undefined &&
    isObjectLiteralExpression(target) &&
    originalOptionsAssign(call) &&
    (discardingAssignTarget(target, call.arguments.slice(1)) !== undefined ||
      copiedSetterEffect(target, call.arguments.slice(1)) !== 'none' ||
      target.properties.some((entry) => {
        return (
          (isPropertyAssignment(entry) || isShorthandPropertyAssignment(entry)) &&
          writtenArrayKey(entry.name) === 'body'
        );
      }) ||
      target.properties.every(
        (entry) => isPropertyAssignment(entry) || isShorthandPropertyAssignment(entry),
      ))
  )
    return undefined;
  return { bodies: [], overwrites: false };
}
