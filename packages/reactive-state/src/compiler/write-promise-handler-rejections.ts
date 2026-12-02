import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { constantInitializer, framedNativeConstructor } from './framed-sources.ts';
import { callableAnswers } from './write-call-returns.ts';
import { constructedRejections } from './write-promise-executor-rejections.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments } from './write-return-arguments.ts';
import { writtenSources } from './write-thenable-settlements.ts';

const PROMISE = new Set(['Promise']);
const RESOLVE = new Set(['Promise.resolve']);
const REJECT = new Set(['Promise.reject']);
const MAX_CHAIN = 2048;

type NextRejection = (call: CallExpression) => Expression | undefined;
interface Frame {
  readonly call: CallExpression;
  readonly receiver: Expression;
  readonly index: number;
  readonly method: 'then' | 'catch';
}

/**
 * Rejections that source-written handlers of a finite continuation chain may return. A candidate
 * only adds an origin, so it is kept whether or not the rest of the chain proves native: an
 * unproven chain keeps it rather than predicting that the handler never runs. Steps that a `let`
 * binding, an assignment, a member or a conditional branch holds are followed alike.
 */
export function handlerRejectionInputs(
  expression: Expression,
  point: CallExpression,
  next: NextRejection,
): readonly Expression[] {
  const seen = new Set<Node>();
  const inputs: Expression[] = [];
  const pending: Expression[] = [expression];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    const source = framedQuietSource(value, undefined, point.end) ?? unwrapped(value);
    if (seen.has(source)) continue;
    if (seen.size >= MAX_CHAIN) break;
    seen.add(source);
    if (!isCallExpression(source)) {
      pending.push(...writtenSources(source));
      continue;
    }
    collectHandlerInputs(source, inputs);
    const receiver = next(source);
    if (receiver !== undefined) pending.push(receiver);
  }
  return inputs;
}

/** Only original finite native continuation handler slots supply candidates. */
function collectHandlerInputs(call: CallExpression, inputs: Expression[]): void {
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return;
  const method = frameMemberName(member);
  if (method !== 'then' && method !== 'catch') return;
  const prefix = framedArgumentPrefix(call, call.arguments, method === 'then' ? 2 : 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return;
  for (const [index, callback] of prefix.values.entries()) {
    const frame: Frame = { call, receiver: member.expression, index, method };
    for (const fn of functionSources(callback).functions) collectFunction(fn, frame, inputs);
  }
}

/** Only native rejections returned by the selected callable add input candidates. */
function collectFunction(fn: Node, frame: Frame, inputs: Expression[]): void {
  for (const answer of callableAnswers(fn, true)) {
    inputs.push(...constructedRejections(answer));
    const returned = framedQuietSource(answer, undefined, frame.call.end);
    if (returned === undefined || !isCallExpression(returned)) continue;
    const rejected = nativePrefixArguments(returned, nativeReject, 1)?.[0];
    if (rejected !== undefined)
      inputs.push(rejected, ...projectedRejectedInput(fn, rejected, frame));
  }
}

/**
 * The native `Promise.reject`, also as a `reject` member read through a constant key or from a
 * constant alias of `Promise`, and through whole constant aliases of either, as this chain reads its
 * `then` and `catch` slots: a native global path reads only written and literal keys on `Promise`
 * itself.
 */
function nativeReject(expression: Expression): boolean {
  const seen = new Set<Node>();
  let value = unwrapped(expression);
  while (!seen.has(value)) {
    seen.add(value);
    if (framedNativeConstructor(value, REJECT) || promiseRejectMember(value)) return true;
    const initializer = isIdentifier(value) ? constantInitializer(value) : undefined;
    if (initializer === undefined) return false;
    value = unwrapped(initializer);
  }
  return false;
}

/** A `reject` member read through any constant key from a value proven to be the native `Promise`. */
function promiseRejectMember(value: Expression): boolean {
  return (
    (isPropertyAccessExpression(value) || isElementAccessExpression(value)) &&
    frameMemberName(value) === 'reject' &&
    framedNativeConstructor(value.expression, PROMISE)
  );
}

/** A directly settled native receiver supplies its original argument to a matching handler formal. */
function projectedRejectedInput(
  fn: Node,
  rejected: Expression,
  frame: Frame,
): readonly Expression[] {
  const source = framedQuietSource(frame.receiver, undefined, frame.call.end);
  if (source === undefined || !isCallExpression(source)) return [];
  const resolved = nativePrefixArguments(source, RESOLVE, 1)?.[0];
  const rejectedInput = nativePrefixArguments(source, REJECT, 1)?.[0];
  const input = frame.method === 'then' && frame.index === 0 ? resolved : rejectedInput;
  if (input === undefined || (frame.method === 'catch' && frame.index !== 0)) return [];
  return returnedArguments(
    fn,
    rejected,
    { call: frame.call, borrowed: false, given: [input] },
    { path: [] },
  )
    .filter((each) => each.path.length === 0 && (each.consumed ?? 0) === 0)
    .map((each) => each.value);
}
