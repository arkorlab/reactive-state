import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNumericLiteral,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedNativeConstructor } from './framed-sources.ts';

const ITERATOR = new Set(['Array', 'Iterator']);
const FROM = new Set(['Iterator.from']);
const LIMIT = 2048;
interface Step {
  readonly method: string;
  readonly count: number | null;
  readonly source: Expression;
}

/** A finite direct chain of native take/drop helpers selects original source positions. */
export function iteratorHelperSource(
  receiver: Expression,
  capture: CallExpression,
): { readonly source: CallExpression; readonly index: number | null } | undefined {
  let value = unwrapped(receiver);
  const steps: Step[] = [];
  while (isCallExpression(value) && steps.length < LIMIT) {
    if (framedNativeConstructor(value.expression, FROM)) {
      if (steps.length === 0) return undefined;
      if (!unchangedNativeBind(value.expression, capture, ITERATOR)) return undefined;
      return { source: value, index: selectedIndex(steps) };
    }
    const step = helperStep(value);
    if (step === undefined) return undefined;
    steps.push(step);
    value = unwrapped(step.source);
  }
  return undefined;
}

/** A numeric literal, the native safe limit or an unknown identifier supplies the helper count. */
function helperStep(call: CallExpression): Step | undefined {
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const method = frameMemberName(member);
  if ((method !== 'take' && method !== 'drop') || call.arguments.length !== 1) return undefined;
  const argument = call.arguments[0];
  if (argument === undefined) return undefined;
  const value = unwrapped(argument);
  if (isIdentifier(value)) return { method, count: null, source: member.expression };
  if (globalPathOf(value)?.join('.') === 'Number.MAX_SAFE_INTEGER')
    return { method, count: Number.MAX_SAFE_INTEGER, source: member.expression };
  if (!isNumericLiteral(value)) return undefined;
  const count = Number(value.text);
  return Number.isSafeInteger(count) && count >= 0
    ? { method, count, source: member.expression }
    : undefined;
}

/** Unknown counts retain all source positions; an explicit zero take is always empty. */
function selectedIndex(steps: readonly Step[]): number | null {
  if (steps.some((step) => step.method === 'take' && step.count === 0)) return -1;
  if (steps.some((step) => step.count === null)) return null;
  let start = 0;
  let end = Infinity;
  for (const step of steps.toReversed()) {
    const count = step.count ?? 0;
    const bound = Math.min(start + count, end);
    if (step.method === 'take') {
      end = bound;
      continue;
    }
    if (!Number.isSafeInteger(bound)) return null;
    start = bound;
  }
  return start < end ? start : -1;
}
