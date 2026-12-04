import {
  type Expression,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  isCallExpression,
  isStringLiteral,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPrefixUnaryExpression,
  SyntaxKind,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { WriteReading } from './cross-write-types.ts';
import { nullPrototype } from './exported-prototypes.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { selected } from './input-selections.ts';
import { nativeDescriptorValueSource } from './native-descriptor-value-sources.ts';
import { callableAnswers } from './write-call-returns.ts';
import { heldConstant } from './write-handed-alternatives.ts';
import { memberRead, usesOf } from './write-handed-bound.ts';
import type { Callees, Resolved } from './write-handed-formals.ts';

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
    .map((answer) => returnedMember(answer, key, callees));
  return {
    functions: each.flatMap((one) => one.functions),
    unread: each.some((one) => one.unread),
  };
}

/** Keep the unresolved member of one returned object beside the callables read on other branches. */
function returnedMember(answer: Expression, key: string | undefined, callees: Reading): Resolved {
  if (key === undefined) return callees.functionsOf(answer, []);
  const returned = unwrapped(answer);
  if (isObjectLiteralExpression(returned) && nullPrototype(returned)) {
    const member = selected(returned, key);
    if (!member.unknown && member.value === undefined) return NOTHING;
  }
  const resolved = callees.functionsOf(answer, [key]);
  if (resolved.functions.length === 0 && openReturnPrototype(answer, key, callees))
    return { ...resolved, unread: true };
  if (
    resolved.idle === true ||
    resolved.unread ||
    resolved.functions.length > 0 ||
    framedQuietPrimitive(answer)
  )
    return resolved;
  const value = selected(answer, key);
  return {
    functions: [],
    unread: value.unknown || (value.value !== undefined && !framedQuietPrimitive(value.value)),
  };
}

/** An absent member can be inherited from an open native prototype, including after primitive boxing. */
function openReturnPrototype(answer: Expression, key: string, callees: Reading): boolean {
  const source = framedQuietSource(answer);
  if (source === undefined) return false;
  if (isArrayLiteralExpression(source)) {
    return (
      key !== 'length' &&
      selected(source, key).value === undefined &&
      (callees.nativeOpen('Array') || callees.nativeOpen('Object', source.getSourceFile().fileName))
    );
  }
  if (isObjectLiteralExpression(source)) {
    return (
      !nullPrototype(source) &&
      selected(source, key).value === undefined &&
      callees.nativeOpen('Object', source.getSourceFile().fileName)
    );
  }
  if (!framedQuietPrimitive(source)) return false;
  if (isNumericLiteral(source) || isPrefixUnaryExpression(source))
    return callees.nativeOpen('Number');
  if (isStringLiteral(source) || isNoSubstitutionTemplateLiteral(source))
    return callees.nativeOpen('String');
  return (
    (source.kind === SyntaxKind.TrueKeyword || source.kind === SyntaxKind.FalseKeyword) &&
    callees.nativeOpen('Boolean')
  );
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
