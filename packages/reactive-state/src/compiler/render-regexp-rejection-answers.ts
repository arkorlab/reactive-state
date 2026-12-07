import {
  type CallExpression,
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isOmittedExpression,
  isPropertyAccessExpression,
  isVoidExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { eventHelperAnswers } from './event-helper-returns.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { constantInitializer, framedSourceValues } from './framed-sources.ts';
import { isNullishExpression } from './framed-template-argument-receivers.ts';
import { initializerOf } from './framed.ts';
import { possiblePromiseThrows } from './multipart-promise-throws.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';
import { regexpPromiseReceiver } from './render-regexp-promise-receiver.ts';
import { callableAnswers } from './write-call-returns.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const REJECTS: ReadonlySet<string> = new Set(['Promise.reject']);
const LIMIT = { sources: 2048 } as const;

/** A source-visible rejected Promise can run a direct rejection handler. */
export function regexpRejectionAnswers(call: CallExpression): readonly Expression[] | undefined {
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return [];
  const name = frameMemberName(method);
  if ((name !== 'catch' && name !== 'then') || !regexpPromiseReceiver(method.expression)) return [];
  const rejected = possibleRejection(method.expression);
  if (rejected === undefined) return undefined;
  if (!rejected) return [];
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return undefined;
  const handler = prefix.values[name === 'catch' ? 0 : 1];
  if (handler === undefined) return [];
  return functionSources(handler).functions.flatMap((fn) => callableAnswers(fn, true));
}

/**
 * Whether `then` may be given no rejection handler: its second argument, past the spreads the
 * compile reads, is absent or `undefined` or `null`, or a spread it cannot read may leave it out.
 * A second argument that is a hole, `void 0` or a `const` alias of one of them supplies nothing.
 */
function lacksRejectionHandler(call: CallExpression): boolean {
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return true;
  const handler = prefix.values[1];
  return handler === undefined || suppliesNothing(handler);
}

/** A hole, `void 0`, `null` and `undefined`, and a whole `const` alias of one of them. */
function suppliesNothing(argument: Expression): boolean {
  const passed = new Set<Expression>();
  let value = unwrapped(argument);
  while (isIdentifier(value) && !passed.has(value)) {
    passed.add(value);
    const held = constantInitializer(value);
    if (held === undefined) break;
    value = unwrapped(held);
  }
  return isOmittedExpression(value) || isVoidExpression(value) || isNullishExpression(value);
}

/** `finally`, and `then` given no rejection handler, pass their receiver's rejection on. */
function passedRejection(call: CallExpression): Expression | undefined {
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return undefined;
  const name = frameMemberName(method);
  const passes = name === 'finally' || (name === 'then' && lacksRejectionHandler(call));
  return passes && regexpPromiseReceiver(method.expression) ? method.expression : undefined;
}

/** Original synchronous answers, lexical aliases and branch inputs can carry a rejection. */
function rejectionInputs(value: Expression): readonly Expression[] {
  const found: Expression[] = [];
  if (isCallExpression(value)) {
    found.push(...eventHelperAnswers(value));
    const passed = passedRejection(value);
    if (passed !== undefined) found.push(passed);
  }
  if (isIdentifier(value)) {
    const initial = initializerOf(value);
    if (initial !== undefined) found.push(initial);
    found.push(
      ...regexpAssignments(value)
        .filter((source) => source.keys.length === 0)
        .map((source) => source.value),
    );
  }
  if (isConditionalExpression(value) || isBinaryExpression(value))
    found.push(...(framedSourceValues(value) ?? []));
  return found;
}

/** Written rejects and throws keep possible reasons through original synchronous helper returns. */
function possibleRejection(expression: Expression): boolean | undefined {
  const pending = [expression];
  const seen = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (seen.size > LIMIT.sources) return undefined;
    const thrown = possiblePromiseThrows(value);
    if (thrown === undefined) return undefined;
    if (thrown.length > 0) return true;
    if (isCallExpression(value) && nativePrefixArguments(value, REJECTS, 0) !== undefined)
      return true;
    pending.push(...rejectionInputs(value));
  }
  return false;
}
