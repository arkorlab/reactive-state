import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isForOfStatement,
  isIdentifier,
  isNewExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { bodyOwner } from './body-owners.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { keyOf } from './decode-reads.ts';
import { initializerOf, takenApartOf } from './framed.ts';
import { memberNameOf } from './written-arguments.ts';

/** The platform's streams. */
const STREAMS: ReadonlySet<string> = new Set([
  'CompressionStream',
  'DecompressionStream',
  'ReadableStream',
  'TextDecoderStream',
  'TextEncoderStream',
  'TransformStream',
  'WritableStream',
]);

/** The methods of a stream that answer its reader, its writer, or another stream of it. */
const STREAM_PARTS: ReadonlySet<string> = new Set(['getReader', 'getWriter', 'pipeThrough']);

/** Native async iteration consumes the stream or the response whose body it reads. */
export function consumedStream(node: Node): Expression | undefined {
  return isForOfStatement(node) &&
    node.awaitModifier !== undefined &&
    isStream(node.expression, new Set())
    ? (bodyOwner(node.expression) ?? node.expression)
    : undefined;
}

/**
 * Whether `receiver` is a stream, or its reader or writer, the code shows it makes: `new
 * WritableStream()`, what `getWriter` answers of one, the `readable` or the `writable` of one, read
 * or taken apart — through what a variable around it is declared of, in turn — or the `body` of
 * anything, a `Request`'s or a `Response`'s stream, whose methods of those names only a stream has.
 */
export function isStream(receiver: Expression, seen: Set<Expression>): boolean {
  let value = unwrapped(receiver);
  while (isIdentifier(value) && !seen.has(value)) {
    seen.add(value);
    const declared = initializerOf(value);
    if (declared === undefined) {
      // `const { writable } = new TransformStream()`, `const { body } = response`.
      const taken = takenApartOf(value);
      return (
        taken !== undefined &&
        (taken.key === 'body' ||
          ((taken.key === 'readable' || taken.key === 'writable') && isStream(taken.of, seen)))
      );
    }
    value = unwrapped(declared);
  }
  if (isNewExpression(value)) {
    return STREAMS.has(globalPathOf(unwrapped(value.expression))?.join('.') ?? '');
  }
  const member = streamMember(value, seen);
  if (member !== undefined) return member;
  if (isCallExpression(value)) {
    const method = memberNameOf(value.expression);
    const callee = unwrapped(value.expression);
    return (
      method !== undefined &&
      STREAM_PARTS.has(method) &&
      (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
      isStream(callee.expression, seen)
    );
  }
  return false;
}

/** A written stream member, with no assertion about expressions that select no member. */
function streamMember(value: Expression, seen: Set<Expression>): boolean | undefined {
  if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) return undefined;
  const key = keyOf(value);
  return (
    key === 'body' ||
    ((key === 'readable' || key === 'writable') && isStream(value.expression, seen))
  );
}
