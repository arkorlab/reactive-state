import { type CallExpression, type Expression, isCallExpression, type Node } from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { framedArgumentPrefix } from './framed-keys.ts';

/** Expanded bound arguments add native targets without replacing raw source and receiver candidates. */

interface NativeArguments {
  readonly source: Expression;
  readonly given: readonly Expression[];
}

/** The bind receiver precedes the existing native target's highest slot, Reflect.set's receiver. */
const BOUND_ARGUMENTS = 5;

/** Old argument writes remain beside the expanded prefix's additional positive native positions. */
export function withBoundNativeArguments(
  node: Node,
  written: readonly Node[],
  writes: (call: CallExpression, forwarded: NativeArguments) => readonly Node[],
): readonly Node[] {
  if (!isCallExpression(node)) return written;
  const bound = boundCallOf(node);
  if (bound === undefined) return written;
  const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, BOUND_ARGUMENTS);
  const captured = prefix.values.slice(1);
  const given =
    prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
      ? captured
      : [...captured, ...node.arguments];
  return [...written, ...writes(node, { source: bound.source, given })];
}
