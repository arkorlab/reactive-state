import { type CallExpression, type Expression, type Node } from 'typescript/ast';

import { framedMapResult } from './framed-map-results.ts';
import { heldByArrayCopy } from './write-array-copy-origins.ts';
import {
  framedActuals,
  heldByCall,
  ofModule,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

/** Native finite Map lookups retain the original selected entry value. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const NO_TYPES: ReadonlySet<string> = new Set();

/**
 * A lookup contributes possible values without treating the Map's fresh shell as the value. A Map
 * copied in place (`new Map(map)`) holds the entries of the one it copies, so they are read there.
 */
export function heldByMapGet(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const values = new Set<Expression>();
  // A formal receiver reads on from what the call a frame stands for hands it.
  const options = {
    made: false,
    nativeCopies: true,
    formals: (name: Expression) => framedActuals(name, scene),
  };
  framedMapResult(call, options, NO_TYPES, (value) => {
    values.add(value);
    return false;
  });
  if (values.size === 0) return heldByArrayCopy(call, path, scene, held);
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const context = returnedContext(shiftedContext(scene, 0));
  return [
    ...prior,
    ...[...values].flatMap((value) => {
      const found = ofModule(held(value, by, context), value, call);
      return found.map((each): HeldImport => ({ ...each, fromCall: true }));
    }),
  ];
}
