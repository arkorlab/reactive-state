import {
  type CallExpression,
  type Expression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isNumericLiteral,
  isPropertyAccessExpression,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { GLOBAL_OBJECTS, globalPathOf, unshadowedReads, useOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { targetsOf } from './kept.ts';
import { writtenBy } from './written.ts';

const ITERATOR = new Set(['Array', 'Iterator']);
const FROM = new Set(['Iterator.from']);
const LIMIT = 2048;
const NATIVE_NUMBER = new WeakMap<SourceFile, boolean>();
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
  if (readsNativeLimit(value))
    return { method, count: Number.MAX_SAFE_INTEGER, source: member.expression };
  if (!isNumericLiteral(value)) return undefined;
  const count = Number(value.text);
  return Number.isSafeInteger(count) && count >= 0
    ? { method, count, source: member.expression }
    : undefined;
}

/** A lexical native Number read retains its limit if the source never writes the binding. */
function readsNativeLimit(value: Expression): boolean {
  if (
    (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) ||
    globalPathOf(value)?.join('.') !== 'Number.MAX_SAFE_INTEGER'
  )
    return false;
  const file = value.getSourceFile();
  const known = NATIVE_NUMBER.get(file);
  if (known !== undefined) return known;
  const original = [...unshadowedReads(file)].every((name) => !writesNumberBinding(name));
  NATIVE_NUMBER.set(file, original);
  return original;
}

/** Direct Number or global-object member assignments can replace the native binding. */
function writesNumberBinding(name: Identifier): boolean {
  const global = GLOBAL_OBJECTS.has(name.text);
  if (!global && name.text !== 'Number') return false;
  const { at, parent } = useOf(name);
  const target = global ? parent : at;
  if (globalPathOf(target)?.join('.') !== 'Number') return false;
  const write = writtenBy(useOf(target).parent);
  return write !== undefined && targetsOf(write).includes(target);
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
