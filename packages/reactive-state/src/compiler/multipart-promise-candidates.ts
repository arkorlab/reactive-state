import {
  type CallExpression,
  type Expression,
  type Identifier,
  type Node,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isPropertyAccessExpression,
  isVoidExpression,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import { eventPromiseRaceInputs } from './event-promise-race-inputs.ts';
import { eventPromiseThenAnswers, nativePromiseReceiver } from './event-promise-then-answers.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { borrowedContinuation } from './multipart-promise-forward.ts';
import { trySpreadCallbacks, trySpreadFrames } from './promise-try-spread-callbacks.ts';
import { receiverSources } from './receiver-sources.ts';
import { callableAnswers } from './write-call-returns.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';
import { returnedArguments } from './write-return-arguments.ts';

const PROMISES: ReadonlySet<string> = new Set(['Promise']);
const RESOLVE: ReadonlySet<string> = new Set(['Promise.resolve']);
const WITH_RESOLVERS: ReadonlySet<string> = new Set(['Promise.withResolvers']);
const TRY: ReadonlySet<string> = new Set(['Promise.try']);
const CONTINUATIONS: ReadonlySet<string> = new Set(['catch', 'finally', 'then']);
const LIMIT = { handlers: 2, projections: 2048 } as const;

/** Native Promise batch inputs and continuation answers retain possible FormData candidates. */
export function multipartPromiseCandidates(call: CallExpression): readonly Expression[] {
  return [
    ...promiseTryAnswers(call),
    ...borrowedAnswers(call),
    ...eventPromiseRaceInputs(call),
    ...eventPromiseThenAnswers(call),
    ...changedContinuationAnswers(call),
    ...possibleRejectionAnswers(call),
    ...sourceHelperAnswers(call),
  ];
}

/** A native Promise.try adopts its source-known callback's possible written answer. */
export function promiseTryAnswers(call: CallExpression): readonly Expression[] {
  return promiseTryProjections(call).flatMap(({ fn, answer, frames }) => {
    return [
      answer,
      ...frames.flatMap((given) => {
        return returnedArguments(fn, answer, { call, borrowed: false, given }).flatMap(
          ({ value, path }) =>
            path.length === 0 ? [value] : receiverSources(value, path).filter(isExpression),
        );
      }),
    ];
  });
}

/** The callback return and original argument frames used by Promise.try answer readers. */
export function promiseTryProjections(call: CallExpression): readonly {
  fn: Node;
  answer: Expression;
  frames: readonly (readonly Expression[])[];
}[] {
  const callback = nativePrefixArguments(call, TRY, 1)?.[0];
  const callbacks = callback === undefined ? trySpreadCallbacks(call) : [callback];
  const inputs = nativePrefixArguments(call, TRY, Infinity);
  const frames =
    inputs === undefined ? trySpreadFrames(call).map((frame) => frame.slice(1)) : [inputs.slice(1)];
  const alternatives = inputs === undefined ? trySpreadCallbacks(call) : [];
  return callbacks
    .flatMap((candidate) => functionSources(candidate).functions)
    .flatMap((fn) => {
      const possible = isAnswering(fn)
        ? alternatives.map((value) => Array.from({ length: fn.parameters.length }, () => value))
        : [];
      const given = [...frames, ...possible];
      return callableAnswers(fn, true).map((answer) => ({ fn, answer, frames: given }));
    });
}

/** Bound alternative/formal projection before allocating its cross product. */
export function tryProjectionOverflow(call: CallExpression): boolean {
  const inputs = nativePrefixArguments(call, TRY, Infinity);
  const first = inputs?.[0] ?? nativePrefixArguments(call, TRY, 1)?.[0];
  const callbacks = first === undefined ? trySpreadCallbacks(call) : [first];
  if (callbacks.length === 0) return false;
  const alternatives = inputs === undefined ? trySpreadCallbacks(call).length : 0;
  const frames = inputs === undefined ? trySpreadFrames(call) : [inputs];
  let count = frames.reduce((sum, frame) => sum + frame.length, 0);
  for (const callback of callbacks) {
    for (const fn of functionSources(callback).functions) {
      const parameters = isAnswering(fn) ? fn.parameters.length : 0;
      const answers = callableAnswers(fn, true).length;
      count += alternatives * parameters;
      count += answers * (1 + (frames.length + alternatives) * Math.max(1, parameters));
      if (count > LIMIT.projections) return true;
    }
  }
  return count > LIMIT.projections;
}

/** Borrowed native handlers can provide either source-written settlement answer. */
function borrowedAnswers(call: CallExpression): readonly Expression[] {
  const borrowed = borrowedContinuation(call);
  if (borrowed === undefined) return [];
  const handlers = borrowed.handlers.flatMap((handler) =>
    functionSources(handler).functions.flatMap((fn) => callableAnswers(fn, true)),
  );
  const first = borrowed.handlers[0];
  return first === undefined ||
    borrowed.method === 'catch' ||
    functionSources(first).functions.length === 0
    ? [borrowed.receiver, ...handlers]
    : handlers;
}

/** Changed native continuation methods may execute handlers native settlement would skip. */
function changedContinuationAnswers(call: CallExpression): readonly Expression[] {
  const member = unwrapped(call.expression);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    !CONTINUATIONS.has(frameMemberName(member) ?? '') ||
    !nativePromiseReceiver(member.expression) ||
    unchangedNativeBind(member.expression, call, PROMISES, quietRead)
  )
    return [];
  const prefix = framedArgumentPrefix(call, call.arguments, LIMIT.handlers);
  return [...prefix.values, ...(prefix.alternatives ?? [])].flatMap((handler) =>
    functionSources(handler).functions.flatMap((fn) => callableAnswers(fn, true)),
  );
}

/** Discarded native constructor reads cannot replace its continuation methods. */
function quietRead(name: Identifier): boolean {
  const { at, parent } = useOf(name);
  if (isVoidExpression(parent)) return true;
  if (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) return false;
  const call = parent.parent;
  return (
    parent.expression === at &&
    isCallExpression(call) &&
    call.expression === parent &&
    call.arguments.length === 0 &&
    framedNativeConstructor(parent, WITH_RESOLVERS)
  );
}

/** Source-written rejection handlers may run when native receiver settlement is unknown. */
function possibleRejectionAnswers(call: CallExpression): readonly Expression[] {
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return [];
  const method = frameMemberName(member);
  if ((method !== 'catch' && method !== 'then') || !nativePromiseReceiver(member.expression))
    return [];
  if (quietFulfilledResolve(member.expression, call)) return [];
  const prefix = framedArgumentPrefix(call, call.arguments, LIMIT.handlers);
  const handler = prefix.values[method === 'catch' ? 0 : 1];
  return [...(handler === undefined ? [] : [handler]), ...(prefix.alternatives ?? [])].flatMap(
    (answer) => functionSources(answer).functions.flatMap((fn) => callableAnswers(fn, true)),
  );
}

/** A direct native resolve of a quiet primitive cannot reach its rejection handler. */
function quietFulfilledResolve(expression: Expression, call: CallExpression): boolean {
  const receiver = unwrapped(expression);
  if (!isCallExpression(receiver) || receiver.arguments.length > 1) return false;
  const input = nativePrefixArguments(receiver, RESOLVE, 1);
  if (input === undefined || !unchangedNativeBind(receiver, call, PROMISES, quietRead))
    return false;
  return input.length === 0 || (input[0] !== undefined && framedQuietPrimitive(input[0]));
}

/** Source-known called helpers retain their written answers and direct argument origins. */
export function sourceHelperAnswers(call: CallExpression): readonly Expression[] {
  return functionSources(call.expression).functions.flatMap((fn) => {
    return callableAnswers(fn, true).flatMap((answer) => {
      return [
        answer,
        ...returnedArguments(fn, answer, { call, borrowed: false }).flatMap(({ value, path }) =>
          path.length === 0 ? [value] : receiverSources(value, path).filter(isExpression),
        ),
      ];
    });
  });
}
