import {
  type CallExpression,
  type Expression,
  type Node,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedIteratorResult } from './framed-collection-iterators.ts';
import { elementContext, returnedContext, shiftedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { iteratorMapperOrigins } from './write-iterator-mapper-origins.ts';
import { heldByProxyCall } from './write-proxy-targets.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** An origin read asks no declared type for a yielded value: no type name stands for one. */
const NO_TYPED_NAMES: ReadonlySet<string> = new Set();

/** A native first iterator result retains its original selected input, never its result shell. */
function heldByIteratorHelper(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const found: HeldImport[] = [];
  const context = returnedContext(shiftedContext(scene, 1));
  framedIteratorResult(
    call,
    { made: false, keys: path, writerOrigins: true },
    (value, _made, keys) => {
      found.push(...held(value, keys, context));
      return false;
    },
    NO_TYPED_NAMES,
  );
  return found;
}

/** Preserve the existing yielded and proxy paths while adding proven native helper origins. */
export function iteratorResultOrigins(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const member = unwrapped(call.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return [];
  const receiver = member.expression;
  const yielded = held(receiver, path.slice(1), elementContext(scene, true));
  return [
    ...heldByProxyCall(call, path, scene, held),
    ...yielded,
    ...heldByIteratorHelper(call, path, scene, held),
    ...iteratorMapperOrigins(call, path, scene, held),
  ];
}
