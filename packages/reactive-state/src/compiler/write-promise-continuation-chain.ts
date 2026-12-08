import {
  type CallExpression,
  type Identifier,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const PROMISE = new Set(['Promise']);
const RESOLVE = new Set(['Promise.resolve']);
const REJECT = new Set(['Promise.reject']);
const MAX_CHAIN = 2048;

/**
 * Whether the receiver is a finite native continuation chain rooted at a settlement. A handler
 * can replace the fulfilled value or recover from rejection. Consumers examine its return values
 * separately before attributing an origin to the value that the chain fulfills with.
 */
export function nativeContinuationChain(
  source: CallExpression,
  point: CallExpression,
  quietRead?: (node: Identifier) => boolean,
): boolean {
  let current = source;
  const seen = new Set<CallExpression>();
  while (seen.size < MAX_CHAIN && !seen.has(current)) {
    seen.add(current);
    const method = unwrapped(current.expression);
    if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return false;
    const name = frameMemberName(method);
    if (name !== 'then' && name !== 'catch') return false;
    const receiver = framedQuietSource(method.expression, undefined, current.end);
    if (receiver === undefined || !isCallExpression(receiver)) return false;
    if (
      nativePrefixArguments(receiver, RESOLVE, 1) !== undefined ||
      nativePrefixArguments(receiver, REJECT, 1) !== undefined
    )
      return unchangedNativeBind(receiver.expression, point, PROMISE, quietRead);
    current = receiver;
  }
  return false;
}
