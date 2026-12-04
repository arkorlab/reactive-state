import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrowFunction,
  isFunctionExpression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { callableAnswers } from './write-call-returns.ts';
import { nativeContinuationChain } from './write-promise-continuation-chain.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const INPUTS: ReadonlySet<string> = new Set(['Promise.reject', 'Promise.resolve']);

/** A native Promise continuation retains original source-written callback return expressions. */
export function promiseContinuationAnswers(call: CallExpression): readonly Expression[] {
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return [];
  const name = frameMemberName(method);
  if (name !== 'then' && name !== 'catch') return [];
  const count = name === 'then' ? 2 : 1;
  if (!continuationReceiver(method.expression, call, count)) return [];
  const callbacks = nativeArgumentAt(call, call.arguments, 0);
  const handlers =
    name === 'then' ? [...callbacks, ...nativeArgumentAt(call, call.arguments, 1)] : callbacks;
  return handlers.flatMap((argument) =>
    functionSources(argument).functions.flatMap((fn) => callableAnswers(fn, true)),
  );
}

/** Existing direct settlements and finite original native chains can supply callback answers. */
function continuationReceiver(
  expression: Expression,
  call: CallExpression,
  count: number,
): boolean {
  const direct = unwrapped(expression);
  if (isCallExpression(direct) && nativePrefixArguments(direct, INPUTS, 1) !== undefined)
    return true;
  const source = framedQuietSource(expression, undefined, call.end);
  return (
    source !== undefined &&
    isCallExpression(source) &&
    nativeContinuationChain(source, call, (name) => deferredOuterCallback(name, call, count))
  );
}

/** An inline outer handler body cannot execute before the native continuation is installed. */
function deferredOuterCallback(name: Identifier, call: CallExpression, count: number): boolean {
  return call.arguments.slice(0, count).some((argument) => {
    const callback = unwrapped(argument);
    return (
      (isArrowFunction(callback) || isFunctionExpression(callback)) &&
      name.pos >= callback.body.pos &&
      name.end <= callback.body.end
    );
  });
}
