import {
  type CallExpression,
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
import { eventPromiseThenAnswers, nativePromiseReceiver } from './event-promise-then-answers.ts';
import { frameMemberName } from './framed-bindings.ts';
import { continuationForwarded } from './multipart-promise-forward.ts';
import { forwardedRejectionArguments } from './multipart-rejection-arguments.ts';
import { withResolversRejections } from './multipart-with-resolvers.ts';
import { receiverSources } from './receiver-sources.ts';
import { selectedThisKeys } from './write-array-mapper-this-origins.ts';
import { callableAnswers } from './write-call-returns.ts';
import { mapperBranchValues } from './write-mapper-branch-values.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments } from './write-return-arguments.ts';

const RESOLVE = new Set(['Promise.resolve']);
const REJECT = new Set(['Promise.reject']);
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
  const settlements = settlementSelections(item, fn);
  if (settlements === null) return false;
  if (settlements !== undefined) {
    if (item.steps.length === 0) walk.result.push(item.value);
    walk.pending.push(...settlements);
    return true;
  }
  const part = path === undefined ? returnOperand(item) : undefined;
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

/** A returned or awaited promise adopts its executor or continuation answer in the mapper’s lexical scope. */
function settlementSelections(item: Selection, fn: Node): readonly Selection[] | null | undefined {
  const value = unwrapped(item.value);
  if (item.steps.length > 0 && item.steps[0] !== null) return undefined;
  const steps = item.steps.slice(1);
  if (isCallExpression(value)) return continuationSelections(value, steps, fn);
  if (!isNewExpression(value)) return undefined;
  const settled = eventPromiseExecutorInputs(value);
  return settled.length === 0 ? undefined : settled.map((input) => ({ value: input, steps }));
}

/** A then handler receives the settled value. Its returned formal may select members of that value. */
function continuationSelections(
  call: CallExpression,
  steps: readonly Step[],
  mapper: Node,
): readonly Selection[] | null | undefined {
  const selected: Selection[] = [];
  const settled = eventPromiseThenAnswers(call, nativePromiseReceiver, (fn, receiver) => {
    const answers = callableAnswers(fn, true);
    for (const answer of answers) {
      const argumentsOf = returnedArguments(fn, answer, {
        call,
        given: [receiver],
        borrowed: false,
      });
      for (const projection of argumentsOf)
        selected.push({ value: projection.value, steps: [null, ...projection.path, ...steps] });
    }
    return answers;
  });
  const forwards = continuationForwarded(call, undefined, { receiverProof: nativePromiseReceiver });
  for (const forwarded of forwards) {
    if (forwarded.overflow === true) return null;
    if (forwarded.rejection !== true) continue;
    const reasons = mapperRejections(forwarded.value, mapper);
    if (reasons === undefined || selected.length + reasons.length > LIMIT) return null;
    for (const reason of reasons)
      selected.push({ value: reason, steps: [...forwarded.keys, ...steps] });
  }
  for (const value of settled) selected.push({ value, steps });
  return selected.length === 0 ? undefined : selected;
}

/** Rejection handlers read the unadopted reason passed to reject, including a mapper-local alias. */
function mapperRejections(source: Expression, fn: Node): readonly Expression[] | undefined {
  const branches = mapperBranchValues(source, fn);
  if (branches === undefined) return undefined;
  const values: Expression[] = [];
  for (const branch of branches) {
    values.push(...withResolversRejections(branch));
    if (isNewExpression(branch)) values.push(...eventPromiseExecutorInputs(branch, 1));
    else if (isCallExpression(branch)) {
      const direct = nativePrefixArguments(branch, REJECT, 1)?.[0];
      if (direct !== undefined) values.push(direct);
      const forwarded = forwardedRejectionArguments(branch);
      if (forwarded === undefined) return undefined;
      values.push(...forwarded);
    }
  }
  return values;
}

/** Fulfillment and member selection are recorded in JavaScript evaluation order. */
function returnOperand(item: Selection): { value: Expression; step: Step } | undefined {
  const value = unwrapped(item.value);
  if (isAwaitExpression(value)) return { value: value.expression, step: null };
  if (isCallExpression(value) && (item.steps.length === 0 || item.steps[0] === null)) {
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
