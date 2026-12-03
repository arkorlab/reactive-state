import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isNewExpression,
  type NewExpression,
  type Node,
} from 'typescript/ast';

import { boundCallOf, type BoundCall } from './bound-calls.ts';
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
    const target = lockingConstructor(node.expression, pathOf);
    if (target === undefined) return [];
    return boundConstructorStreams(node, target.bindings, node.arguments ?? []);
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
  const bound = boundCallOf({ expression: callee.source });
  if (bound === undefined || nativePathOf(bound.source, pathOf) !== REFLECT_CONSTRUCT) return [];
  return reflectedStreams(
    node,
    boundReflectArgument(node, bound, 0),
    boundReflectArgument(node, bound, 1),
    pathOf,
  );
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
  return targets.flatMap((target) => {
    const constructor = lockingConstructor(target, pathOf);
    if (constructor === undefined) return [];
    return lists.flatMap((list) => {
      const given = framedAppliedArguments(call, list) ?? [list];
      return boundConstructorStreams(call, constructor.bindings, given);
    });
  });
}

/** Native constructor identity survives source-known bound layers and their immutable aliases. */
function lockingConstructor(
  expression: Expression,
  pathOf?: ConstructorPath,
): { readonly bindings: readonly BoundCall[] } | undefined {
  const bindings: BoundCall[] = [];
  const seen = new Set<Expression>();
  let target = expression;
  while (!seen.has(target)) {
    seen.add(target);
    const source = nativeCallableSource(target);
    const bound = boundCallOf({ expression: source.source });
    if (bound === undefined) {
      const path = nativePathOf(target, pathOf);
      return LOCKING_CONSTRUCTORS.has(path ?? '') ? { bindings: bindings.toReversed() } : undefined;
    }
    bindings.push(bound);
    target = bound.source;
  }
  return undefined;
}

/** Earlier bound arguments precede later bindings and the construction's own arguments. */
function boundConstructorStreams(
  call: CallExpression | NewExpression,
  bindings: readonly BoundCall[],
  given: readonly Expression[],
): readonly Expression[] {
  const streams: Expression[] = [];
  for (const { binding } of bindings) {
    streams.push(...nativeArgumentAt(binding, binding.arguments, 1));
    const prefix = framedArgumentPrefix(binding, binding.arguments, 2);
    if (
      !prefix.unknown &&
      (prefix.alternatives?.length ?? 0) === 0 &&
      prefix.values[1] !== undefined
    )
      return streams;
  }
  return [...streams, ...nativeArgumentAt(call, given, 0)];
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
