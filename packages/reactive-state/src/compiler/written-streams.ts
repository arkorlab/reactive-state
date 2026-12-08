import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isNoSubstitutionTemplateLiteral,
  SyntaxKind,
  isStringLiteral,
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
import { frameDeclarationOf } from './framed-bindings.ts';
import { initializerOf, takenApartOf } from './framed-declarations.ts';
import { selectedMembers } from './framed-factory-members.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { constantOrigin } from './framed-sources.ts';
import { framedCallReturns } from './framed-values.ts';
import { handedAbove } from './stream-body-handoffs.ts';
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

/** The actual receiver and the call at which its retained properties are observed. */
export interface StreamReceiver {
  readonly value: Expression;
  readonly point: Node;
}

/** Native async iteration consumes the stream or the response whose body it reads. */
export function consumedStream(node: Node, receiver?: StreamReceiver): Expression | undefined {
  if (
    !isForOfStatement(node) ||
    node.awaitModifier === undefined ||
    !isStream(node.expression, new Set())
  )
    return undefined;
  const owner = bodyOwner(node.expression);
  if (
    owner !== undefined &&
    synchronousBody(owner, node, receiver) &&
    stillSynchronous(node, owner, receiver)
  )
    return undefined;
  return owner ?? node.expression;
}

/**
 * A loop over a body the code saved (`const stream = holder.body`) reads what the holder kept where
 * it was saved, whatever replaces it since: the body is no consumption only if it is none there too.
 */
function stillSynchronous(
  loop: Node,
  owner: Expression,
  receiver: StreamReceiver | undefined,
): boolean {
  return (
    !isForOfStatement(loop) ||
    !isIdentifier(unwrapped(loop.expression)) ||
    synchronousBody(owner, owner, receiver)
  );
}

/** A body written as a synchronous iterable yields through a fresh iterator on each loop. */
function synchronousBody(
  owner: Expression,
  point: Node,
  receiver: StreamReceiver | undefined,
): boolean {
  const keys = ['body'];
  const source = bodySource({ value: owner, point }, keys, receiver);
  // Code that may write the body where the walk does not read it leaves the loop a consumption.
  if (source === undefined || handedAbove(source.value, keys.length)) return false;
  const selected = framedSelectedValues(source.value, keys, source.point);
  return (
    selected.length > 0 &&
    selected.every((entry) => {
      if (entry.keys.length === 0) return synchronousIterable(entry.value);
      if (!isCallExpression(entry.value)) return false;
      return synchronousFactoryMember(entry.value, entry.keys);
    })
  );
}

const FACTORY_ITERABLES = new WeakMap<CallExpression, Map<string, boolean>>();

/** The factory call and selected path are fixed even when a later read of the holder is replaced. */
function synchronousFactoryMember(call: CallExpression, keys: readonly string[]): boolean {
  const path = JSON.stringify(keys);
  const byPath = FACTORY_ITERABLES.get(call) ?? new Map<string, boolean>();
  const cached = byPath.get(path);
  if (cached !== undefined) return cached;
  const members = framedCallReturns(call, frameDeclarationOf, (returned) =>
    selectedMembers(returned, keys),
  );
  const known =
    members !== undefined &&
    members.length > 0 &&
    members.every((each) => synchronousIterable(each));
  byPath.set(path, known);
  FACTORY_ITERABLES.set(call, byPath);
  return known;
}

/** A local literal array or string can be iterated without consuming retained state. */
function synchronousIterable(expression: Expression): boolean {
  const value = constantOrigin(expression);
  return (
    value !== undefined &&
    (isArrayLiteralExpression(value) ||
      isStringLiteral(value) ||
      isNoSubstitutionTemplateLiteral(value))
  );
}

/** Select the body on its named holder or on the actual object of the method invocation. */
function bodySource(
  owner: StreamReceiver,
  keys: string[],
  receiver: StreamReceiver | undefined,
): StreamReceiver | undefined {
  const seen = new Set<Expression>();
  let value = unwrapped(owner.value);
  let point = owner.point;
  while (!seen.has(value)) {
    seen.add(value);
    if (value.kind === SyntaxKind.ThisKeyword) {
      if (receiver === undefined) return undefined;
      value = unwrapped(receiver.value);
      point = receiver.point;
      continue;
    }
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      const key = keyOf(value);
      if (key === undefined) return undefined;
      keys.unshift(key);
      value = unwrapped(value.expression);
      continue;
    }
    const initial = savedReceiverMember(value);
    if (initial === undefined) return { value, point };
    value = initial;
  }
  return undefined;
}

/** Follow a saved whole receiver or selected receiver member without replacing its observation point. */
function savedReceiverMember(value: Expression): Expression | undefined {
  if (!isIdentifier(value)) return undefined;
  const initial = constantOrigin(value);
  return initial !== undefined &&
    (initial.kind === SyntaxKind.ThisKeyword ||
      isPropertyAccessExpression(initial) ||
      isElementAccessExpression(initial))
    ? initial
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
