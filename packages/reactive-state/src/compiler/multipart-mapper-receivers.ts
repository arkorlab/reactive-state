import {
  type Expression,
  isAwaitExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isNewExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { eventPromiseExecutorInputs, eventThenableInputs } from './event-promise-executors.ts';
import { frameMemberName } from './framed-bindings.ts';
import { receiverSources } from './receiver-sources.ts';
import { selectedThisKeys } from './write-array-mapper-this-origins.ts';
import { mapperBranchValues } from './write-mapper-branch-values.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const RESOLVE = new Set(['Promise.resolve']);
const LIMIT = 2048;
/** A string or dynamic key selects a member. A null step adopts a promise or thenable. */
type Step = string | undefined | null;
interface Selection {
  readonly value: Expression;
  readonly steps: readonly Step[];
}

/** Resolve native Array.from return expressions while the callback's explicit receiver is in scope. */
export function mapperReceiverAnswers(
  answer: Expression,
  fn: Node,
  prefix: readonly Expression[] | undefined,
): readonly Expression[] | undefined {
  const result: Expression[] = [];
  const pending: Selection[] = [{ value: answer, steps: [] }];
  let count = 0;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const branches = mapperBranchValues(item.value, fn);
    if (branches === undefined) return undefined;
    count += branches.length;
    if (count + pending.length + result.length > LIMIT) return undefined;
    for (const branch of branches) {
      if (!appendBranch({ value: branch, steps: item.steps }, fn, prefix, { pending, result }))
        return undefined;
    }
  }
  return result;
}

/** A branch can forward the explicit receiver, defer an operand, or keep an ordinary expression. */
function appendBranch(
  item: Selection,
  fn: Node,
  prefix: readonly Expression[] | undefined,
  walk: { readonly pending: Selection[]; readonly result: Expression[] },
): boolean {
  const path = selectedThisKeys(item.value, fn);
  if (path !== undefined && prefix === undefined) return false;
  const settlements = executorSelections(item);
  if (settlements !== undefined) {
    if (item.steps.length === 0) walk.result.push(item.value);
    walk.pending.push(...settlements);
    return true;
  }
  const part = path === undefined ? returnOperand(item.value) : undefined;
  if (part !== undefined) {
    if (item.steps.length === 0) walk.result.push(item.value);
    walk.pending.push({ value: part.value, steps: [part.step, ...item.steps] });
    return true;
  }
  const source = path === undefined ? item.value : prefix?.[2];
  if (source === undefined) return true;
  const values = project(source, [...(path ?? []), ...item.steps]);
  if (values === undefined || walk.result.length + values.length > LIMIT) return false;
  walk.result.push(...values);
  return true;
}

/** The enclosing receiver is still in scope while an executor fulfills a returned or awaited promise. */
function executorSelections(item: Selection): readonly Selection[] | undefined {
  const value = unwrapped(item.value);
  if (!isNewExpression(value) || (item.steps.length > 0 && item.steps[0] !== null))
    return undefined;
  const settled = eventPromiseExecutorInputs(value);
  if (settled.length === 0) return undefined;
  const steps = item.steps.slice(1);
  return settled.map((input) => ({ value: input, steps }));
}

/** Fulfillment and member selection are recorded in JavaScript evaluation order. */
function returnOperand(expression: Expression): { value: Expression; step: Step } | undefined {
  const value = unwrapped(expression);
  if (isAwaitExpression(value)) return { value: value.expression, step: null };
  if (isCallExpression(value)) {
    const resolved = nativePrefixArguments(value, RESOLVE, 1)?.[0];
    if (resolved !== undefined) return { value: resolved, step: null };
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value))
    return { value: value.expression, step: frameMemberName(value) };
  return undefined;
}

/** A final await is handled by the promise walker. Earlier awaits must precede the next property read. */
function project(value: Expression, steps: readonly Step[]): readonly Expression[] | undefined {
  let values = [value];
  for (const [index, step] of steps.entries()) {
    if (step === null && index === steps.length - 1) break;
    const next: Expression[] = [];
    for (const source of values) {
      const origins = step === null ? fulfilledSources(source) : receiverSources(source, [step]);
      if (origins === undefined || next.length + origins.length > LIMIT) return undefined;
      next.push(...origins.filter(isExpression));
    }
    values = next;
  }
  return values;
}

/** Written promise and thenable sources may supply a different receiver for the following selection. */
function fulfilledSources(value: Expression): readonly Expression[] | undefined {
  const pending = [value];
  const seen = new Set<Expression>();
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const source = unwrapped(item);
    if (seen.has(source)) continue;
    seen.add(source);
    if (seen.size + pending.length > LIMIT) return undefined;
    const input = isCallExpression(source)
      ? nativePrefixArguments(source, RESOLVE, 1)?.[0]
      : undefined;
    if (input !== undefined) pending.push(input);
    pending.push(
      ...receiverSources(source, []).filter(isExpression),
      ...eventThenableInputs(source),
    );
    if (isNewExpression(source)) pending.push(...eventPromiseExecutorInputs(source));
  }
  return [...seen];
}
