import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedOwnRegExpMethod, framedRegExpReceiver } from './framed-regexp-methods.ts';
import { framedNativeConstructor } from './framed-sources.ts';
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
    !framedRegExpReceiver(member.expression) ||
    framedOwnRegExpMethod(call, true)
  )
    return undefined;
  return member.expression;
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
