import {
  type CallExpression,
  type Expression,
  isBinaryExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { sourceArrayMethod } from './framed-array-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedOwnRegExpMethod, framedRegExpReceiver } from './framed-regexp-methods.ts';
import { framedNativeConstructor, framedSourceValues } from './framed-sources.ts';
import { regexpCompileBorrowedSpread } from './render-regexp-compile-borrow.ts';

const COMPILE: ReadonlySet<string> = new Set(['RegExp.prototype.compile']);

/** A native compile call returns its original receiver, including borrowed native wrappers. */
export function regexpCompileReceiver(call: CallExpression): Expression | null | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.join('.') === 'RegExp.prototype.compile') return borrowed.receiver;
  const spread = regexpCompileBorrowedSpread(call);
  if (spread !== undefined) return spread;
  const bound = boundCompileReceiver(call);
  if (bound !== undefined) return bound;
  const member = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    frameMemberName(member) !== 'compile' ||
    framedOwnRegExpMethod(call, true)
  )
    return undefined;
  const proven = patternReceiver(member.expression);
  if (proven === false) return undefined;
  const receiver = unwrapped(member.expression);
  if (proven === undefined || assignedCompile(receiver, call)) return null;
  return member.expression;
}

/**
 * A possibly replaced own callable prevents proving that the native method supplies the answer,
 * on the receiver or on any alternative of a conditional or a logical expression that supplies it.
 */
function assignedCompile(receiver: Expression, call: CallExpression): boolean {
  const pending = [receiver];
  const seen = new Set<Expression>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (seen.has(value)) continue;
    seen.add(value);
    if (isConditionalExpression(value) || isBinaryExpression(value))
      pending.push(...(framedSourceValues(value) ?? []));
    else if (
      isIdentifier(value) &&
      framedHeldValues(value, ['compile'], call)?.held.some((entry) => entry.keys.length === 0) ===
        true
    )
      return true;
  }
  return false;
}

/** All reaching receivers must agree. An unread or mixed source can still execute native compile. */
function patternReceiver(receiver: Expression): boolean | undefined {
  const pending = [receiver];
  const seen = new Set<Expression>();
  const answers = new Set<boolean>();
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const value = unwrapped(current);
    if (seen.has(value)) continue;
    seen.add(value);
    if (framedRegExpReceiver(value)) answers.add(true);
    else if (isObjectLiteralExpression(value) || sourceArrayMethod(value, ['compile']))
      answers.add(false);
    else {
      const next = patternSources(value);
      if (next === undefined || next.length === 0) return undefined;
      pending.push(...next);
    }
  }
  if (answers.size !== 1) return undefined;
  return answers.has(true);
}

/** A variable supplies its reaching assignments; a conditional supplies its reachable alternatives. */
function patternSources(value: Expression): readonly Expression[] | undefined {
  if (isBinaryExpression(value) || isConditionalExpression(value)) return framedSourceValues(value);
  if (!isIdentifier(value)) return undefined;
  const held = framedHeldValues(value, [], value);
  if (held === undefined) return undefined;
  const sources = held.initial === undefined ? held.held : [...held.held, held.initial];
  const result: Expression[] = [];
  for (const source of sources) {
    const selection = framedSelectedValues(source.value, source.keys, source.value);
    if (selection.some((item) => item.keys.length > 0)) return undefined;
    result.push(...selection.map((item) => item.value));
  }
  return result;
}

/** Invoked nested bound native functions retain the first original bound receiver. */
function boundCompileReceiver(call: CallExpression): Expression | null | undefined {
  let current = call.expression;
  const seen = new Set<CallExpression>();
  for (;;) {
    const bound = boundCallOf({ expression: current });
    if (bound === undefined || seen.has(bound.binding)) return undefined;
    seen.add(bound.binding);
    if (framedNativeConstructor(bound.source, COMPILE)) {
      const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, 1);
      if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return null;
      return prefix.values[0];
    }
    current = bound.source;
  }
}
