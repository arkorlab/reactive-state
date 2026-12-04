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
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { callableAnswers } from './write-call-returns.ts';
import { nativeContinuationChain } from './write-promise-continuation-chain.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const RESOLVE = new Set(['Promise.resolve']);
const REJECT = new Set(['Promise.reject']);

/** A native Promise continuation retains original source-written callback return expressions. */
export function promiseContinuationAnswers(call: CallExpression): readonly Expression[] {
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return [];
  const name = frameMemberName(method);
  if (name !== 'then' && name !== 'catch') return [];
  const count = name === 'then' ? 2 : 1;
  const source =
    framedQuietSource(method.expression, undefined, call.end) ?? unwrapped(method.expression);
  if (!isCallExpression(source)) return [];
  const fulfilled = nativePrefixArguments(source, RESOLVE, 1);
  const rejected = nativePrefixArguments(source, REJECT, 1);
  if (
    fulfilled === undefined &&
    rejected === undefined &&
    !nativeContinuationChain(source, call, (binding) => deferredOuterCallback(binding, call, count))
  )
    return [];
  const callbacks: Expression[] = [];
  if (name === 'then' && rejected === undefined)
    callbacks.push(...nativeArgumentAt(call, call.arguments, 0));
  if (
    fulfilled === undefined ||
    (fulfilled[0] !== undefined && !framedQuietPrimitive(fulfilled[0]))
  )
    callbacks.push(...nativeArgumentAt(call, call.arguments, name === 'then' ? 1 : 0));
  return callbacks.flatMap((argument) =>
    functionSources(argument).functions.flatMap((fn) => callableAnswers(fn, true)),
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
