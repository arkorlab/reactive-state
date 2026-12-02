import {
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isPropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { eventHelperAnswers } from './event-helper-returns.ts';
import { nativePromiseReceiver } from './event-promise-then-answers.ts';
import { framedSourceValues } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { receiverSources } from './receiver-sources.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';
import { membersOff } from './write-await-selections.ts';

const LIMIT = { sources: 2048 } as const;

/** RegExp positive-origin analysis follows possible source-known Promise receiver values. */
export function regexpPromiseReceiver(expression: Expression): boolean {
  const pending = [expression];
  const seen = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (seen.size > LIMIT.sources) return true;
    if (nativePromiseReceiver(value)) return true;
    if (isCallExpression(value) && asyncCall(value)) return true;
    pending.push(...receiverInputs(value));
  }
  return false;
}

/** Whole bindings, known selections and synchronous source answers keep their original nodes. */
function receiverInputs(value: Expression): readonly Expression[] {
  const found: Expression[] = [];
  if (isCallExpression(value)) found.push(...eventHelperAnswers(value));
  if (isIdentifier(value)) {
    const initial = initializerOf(value);
    if (initial !== undefined) found.push(initial);
    found.push(
      ...regexpAssignments(value)
        .filter((source) => source.keys.length === 0)
        .map((source) => source.value),
    );
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const selected = membersOff(value, []);
    found.push(...receiverSources(selected.of, selected.keys).filter(isExpression));
  }
  if (isConditionalExpression(value) || isBinaryExpression(value))
    found.push(...(framedSourceValues(value) ?? []));
  return found;
}

/** An invoked source-known async non-generator returns a native Promise, never its payload directly. */
function asyncCall(call: Expression): boolean {
  if (!isCallExpression(call)) return false;
  return functionSources(call.expression).functions.some((fn) => {
    if (!isAnswering(fn) || fn.body === undefined) return false;
    if (!isArrowFunction(fn) && fn.asteriskToken !== undefined) return false;
    return fn.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true;
  });
}
