import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isIdentifier,
  isNewExpression,
  type Node,
} from 'typescript/ast';

import { boundCallOf, type BoundCall } from './bound-calls.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { nativeCallableSource } from './native-out-writes.ts';

/** Native stream readers and writers acquire the lock of their first stream argument. */

const LOCKING_CONSTRUCTORS: ReadonlySet<string> = new Set([
  'ReadableStreamBYOBReader',
  'ReadableStreamDefaultReader',
  'WritableStreamDefaultWriter',
]);
const REFLECT_CONSTRUCT = 'Reflect.construct';

type ConstructorPath = (source: Expression) => string | undefined;

/** Local native identity stays beside a positive imported path in its producer's lexical scope. */
function nativePathOf(source: Expression, pathOf: ConstructorPath | undefined): string | undefined {
  return nativeCallableSource(source).path?.join('.') ?? pathOf?.(source);
}

/** Direct and source-known reflected reader or writer constructions lock their first stream. */
export function nativeStreamLockWrites(
  node: Node,
  pathOf?: ConstructorPath,
): readonly Expression[] {
  if (isNewExpression(node)) {
    const streams = nativeArgumentAt(node, node.arguments ?? [], 0);
    return constructorStreams(node.expression, streams, pathOf);
  }
  if (!isCallExpression(node)) return [];
  const callee = nativeCallableSource(node.expression);
  const path = callee.path?.join('.') ?? pathOf?.(node.expression);
  if (path === REFLECT_CONSTRUCT) return reflectedArguments(node, node.arguments, pathOf);
  if (path === 'Reflect.construct.call')
    return reflectedStreams(
      node,
      nativeArgumentAt(node, node.arguments, 1),
      nativeArgumentAt(node, node.arguments, 2),
      pathOf,
    );
  if (path === 'Reflect.construct.apply')
    return appliedReflections(node, nativeArgumentAt(node, node.arguments, 1), pathOf);
  if (
    path === 'Reflect.apply' &&
    nativeArgumentAt(node, node.arguments, 0).some(
      (target) => nativePathOf(target, pathOf) === REFLECT_CONSTRUCT,
    )
  )
    return appliedReflections(node, nativeArgumentAt(node, node.arguments, 2), pathOf);
  return capturedBounds(callee.source).flatMap((bound) => {
    if (nativePathOf(bound.source, pathOf) !== REFLECT_CONSTRUCT) return [];
    return reflectedStreams(
      node,
      boundReflectArgument(node, bound, 0),
      boundReflectArgument(node, bound, 1),
      pathOf,
    );
  });
}

/** A mutable name supplies the callables it held when the call or its constant alias read it. */
function capturedBounds(source: Expression): readonly BoundCall[] {
  const held = isIdentifier(source) ? framedHeldValues(source, [], source) : undefined;
  const choices = held?.initial === undefined ? (held?.held ?? []) : [held.initial, ...held.held];
  const candidates = isIdentifier(source)
    ? choices
        .filter(({ keys }) => keys.length === 0)
        .map(({ value }) => nativeCallableSource(value).source)
    : [source];
  const found = new Map<CallExpression, BoundCall>();
  for (const expression of candidates) {
    if (!isCallExpression(expression)) continue;
    const bound = boundCallOf({ expression });
    if (bound !== undefined) found.set(bound.binding, bound);
  }
  return [...found.values()];
}

/** An original construction argument list selects its target and list independently. */
function reflectedArguments(
  call: CallExpression,
  given: readonly Expression[],
  pathOf?: ConstructorPath,
): readonly Expression[] {
  return reflectedStreams(
    call,
    nativeArgumentAt(call, given, 0),
    nativeArgumentAt(call, given, 1),
    pathOf,
  );
}

/** Known applied wrapper tuples retain construction slots without inferring ordinary call results. */
function appliedReflections(
  call: CallExpression,
  lists: readonly Expression[],
  pathOf?: ConstructorPath,
): readonly Expression[] {
  return lists.flatMap((list) => {
    const given = framedAppliedArguments(call, list);
    return given === undefined ? [] : reflectedArguments(call, given, pathOf);
  });
}

/** Native targets consume their selected stream list; opaque inner lists remain possible holders. */
function reflectedStreams(
  call: CallExpression,
  targets: readonly Expression[],
  lists: readonly Expression[],
  pathOf?: ConstructorPath,
): readonly Expression[] {
  if (lists.length === 0) return [];
  const streams = lists.flatMap((list) => {
    const given = framedAppliedArguments(call, list) ?? [list];
    return nativeArgumentAt(call, given, 0);
  });
  return targets.flatMap((target) => constructorStreams(target, streams, pathOf));
}

/** Follow possible bindings backwards: an earlier binding's first argument wins over a later one. */
function constructorStreams(
  target: Expression,
  supplied: readonly Expression[],
  pathOf?: ConstructorPath,
): readonly Expression[] {
  const work = [{ target, streams: supplied }];
  const found = new Set<Expression>();
  const seen = new Map<Expression, Set<Expression>>();
  for (let next = work.pop(); next !== undefined; next = work.pop()) {
    const streams = unseenStreams(seen, next.target, next.streams);
    if (streams === undefined) continue;
    if (LOCKING_CONSTRUCTORS.has(nativePathOf(next.target, pathOf) ?? '')) {
      for (const stream of streams) found.add(stream);
      continue;
    }
    const bounds = capturedBounds(nativeCallableSource(next.target).source);
    for (const { source, binding } of bounds) {
      const captured = nativeArgumentAt(binding, binding.arguments, 1);
      const prefix = framedArgumentPrefix(binding, binding.arguments, 2);
      const fixed =
        !prefix.unknown &&
        (prefix.alternatives?.length ?? 0) === 0 &&
        prefix.values[1] !== undefined;
      work.push({ target: source, streams: fixed ? captured : [...captured, ...streams] });
    }
  }
  return [...found];
}

/** Revisit the same constructor only when another possible stream reaches it. */
function unseenStreams(
  seen: Map<Expression, Set<Expression>>,
  target: Expression,
  incoming: readonly Expression[],
): readonly Expression[] | undefined {
  const known = seen.get(target);
  if (known === undefined) {
    seen.set(target, new Set(incoming));
    return incoming;
  }
  const fresh = incoming.filter((value) => !known.has(value));
  for (const value of fresh) known.add(value);
  return fresh.length === 0 ? undefined : fresh;
}

/** Captured positions use the binding context; supplied positions use the actual invocation. */
function boundReflectArgument(
  call: CallExpression,
  bound: BoundCall,
  index: number,
): readonly Expression[] {
  const { binding } = bound;
  const captured = nativeArgumentAt(binding, binding.arguments, index + 1);
  const prefix = framedArgumentPrefix(binding, binding.arguments, index + 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) {
    const supplied: Expression[] = [];
    for (let slot = 0; slot <= index; slot += 1)
      supplied.push(...nativeArgumentAt(call, call.arguments, slot));
    return [...captured, ...supplied];
  }
  const count = prefix.values.slice(1).length;
  return count > index ? captured : nativeArgumentAt(call, call.arguments, index - count);
}
