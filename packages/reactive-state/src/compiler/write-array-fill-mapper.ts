import { type CallExpression, type Expression, type Node } from 'typescript/ast';

import { fillArrayViews, fillDefinitelyWritesSlot } from './framed-array-fill-views.ts';
import { borrowedArrayMutation } from './framed-array-mutators.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { quietCopyReceiver } from './write-array-copy-origins.ts';
import { heldByMutatorMapper } from './write-array-reorder-mapper.ts';
import type { returnedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** A selected position not definitely replaced may keep its original mapper result. */
export function heldByFilledMapper(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const slot = path[0];
  if (slot === undefined || !/^(?:0|[1-9]\d*)$/u.test(slot)) return [];
  const borrowed = borrowedArrayMutation(call);
  if (borrowed?.unknownList !== undefined) return [];
  const prefix = framedArgumentPrefix(call, borrowed?.given ?? call.arguments, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0 || prefix.values[0] === undefined)
    return [];
  const index = Number(slot);
  const views = fillArrayViews(call, { value: call, index });
  if (views === undefined || fillDefinitelyWritesSlot(call, index) || !quietCopyReceiver(call))
    return [];
  return heldByMutatorMapper(call, path, scene, held);
}
