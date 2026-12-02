import {
  type Expression,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { WriteReading } from './cross-write-types.ts';
import { frameMemberName } from './framed-bindings.ts';
import { nativeDescriptorValueSource } from './native-descriptor-value-sources.ts';
import { callableAnswers } from './write-call-returns.ts';
import { heldConstant } from './write-handed-alternatives.ts';
import { memberRead, readsThis, usesOf } from './write-handed-bound.ts';
import type { Callees, Resolved } from './write-handed-formals.ts';
import { memberName } from './write-member-names.ts';

/**
 * What a callee runs where it is what a call of the application's answers, or a native descriptor's
 * `value` (`write-handed-callees.ts`).
 */

/** The callees a callee is read through, and the modules it reads. */
interface Reading extends Callees {
  readonly reading: WriteReading;
}

/** What names no function and leaves the callee for `unknownCallee` to read. */
const NOTHING: Resolved = { functions: [], unread: false };

/**
 * What `callee` runs where it is what a call of the application's answers, or a native descriptor's
 * `value`: those functions, and whether any alternative of an answer or of the described member —
 * a formal a caller hands, what a call answers — may be one the compile does not read, which
 * leaves the functions found no more than some of what it may run; none where neither names any.
 */
export function passedOn(callee: Expression, callees: Reading, wanted: boolean): Resolved {
  if (!wanted) return NOTHING;
  const answered = answeredFunctions(callee, callees);
  return answered.functions.length > 0 || answered.unread
    ? answered
    : describedFunctions(callee, callees);
}

/**
 * The functions a call of the application's answers, where `callee` is that call or a constant —
 * its module's, where it is an import — that holds it, `remember` of `const remember = (() => { …;
 * return (id) => { … }; })()`, or a member of what it answers that no code but a read of a member
 * reaches (`memberRead`), `pair.resolve` of `const pair = make()` and `resolve` of `const resolve =
 * make().resolve`; none where an answer names no function, which `unknownCallee` reads.
 */
function answeredFunctions(callee: Expression, callees: Reading): Resolved {
  let at = unwrapped(callee);
  if (isIdentifier(at)) at = unwrapped(heldConstant(at, callees.reading) ?? at);
  let key: string | undefined;
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    key = frameMemberName(at);
    if (key === undefined) return NOTHING;
    at = unwrapped(at.expression);
  }
  if (isIdentifier(at)) at = unwrapped(heldConstant(at, callees.reading) ?? at);
  if (!isCallExpression(at)) return NOTHING;
  if (key !== undefined && usesOf(at)?.every((use) => memberRead(use)) !== true) return NOTHING;
  const answering = callees.functionsOf(at.expression, []);
  if (answering.unread) return NOTHING;
  const each = answering.functions
    .flatMap((fn) => callableAnswers(fn, false))
    .map((answer) => {
      return key === undefined
        ? callees.functionsOf(answer, [])
        : { functions: literalMember(answer, key), unread: false };
    });
  if (each.some((one) => one.functions.length === 0 && !one.unread)) return NOTHING;
  return {
    functions: each.flatMap((one) => one.functions),
    unread: each.some((one) => one.unread),
  };
}

/**
 * The functions a native descriptor's `value` holds, where `callee` is that value or a constant —
 * its module's, where it is an import — that holds it: what the described object holds under the
 * key, `Object.getOwnPropertyDescriptor(helpers, 'write')!.value` of `helpers.write`; and whether
 * that member may also be one the compile does not read.
 */
function describedFunctions(callee: Expression, callees: Reading): Resolved {
  let at = unwrapped(callee);
  if (isIdentifier(at)) at = unwrapped(heldConstant(at, callees.reading) ?? at);
  if (!isPropertyAccessExpression(at) && !isElementAccessExpression(at)) return NOTHING;
  const field = frameMemberName(at);
  const described = unwrapped(at.expression);
  if (field === undefined || !isCallExpression(described)) return NOTHING;
  const source = nativeDescriptorValueSource(described, [field]);
  return source === undefined ? NOTHING : callees.functionsOf(source.value, source.keys);
}

/** The function `answer`, an object it writes, holds at `key`: a method, or a function a member is written as. */
function literalMember(answer: Expression, key: string): readonly Node[] {
  const object = unwrapped(answer);
  if (!isObjectLiteralExpression(object) || readsThis(object)) return [];
  if (object.properties.some((each) => isSpreadAssignment(each))) return [];
  const member = object.properties.findLast(
    (each) => !isSpreadAssignment(each) && memberName(each.name) === key,
  );
  if (member !== undefined && isMethodDeclaration(member) && member.body !== undefined)
    return [member];
  if (member === undefined || !isPropertyAssignment(member)) return [];
  const value = unwrapped(member.initializer);
  return isArrowFunction(value) || isFunctionExpression(value) ? [value] : [];
}
