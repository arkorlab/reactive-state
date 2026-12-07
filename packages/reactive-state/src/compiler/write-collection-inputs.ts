import type { Expression, NewExpression, Node } from 'typescript/ast';

import { framedNativeConstructor } from './framed-sources.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { originQuery, returnedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

/** A native Set or Map made of an input iterates what the input iterates. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const COLLECTIONS: ReadonlySet<string> = new Set(['Map', 'Set']);

/**
 * Where a native Set or Map is iterated (`scene.elements`), its elements are the elements of the
 * input it was made of: a Set's, deduplicated, and a Map's entry pairs. The input is read for them
 * as an array spread reads its input, so a shallow copy of an imported collection keeps the import.
 */
export function heldByCollectionInput(
  call: NewExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (scene.elements !== true || !framedNativeConstructor(call.expression, COLLECTIONS)) return [];
  const marker = `collection-input:${originQuery(path, scene)}`;
  if (scene.get(call)?.has(marker) === true) return [];
  const context = returnedContext(scene);
  context.set(call, new Set([...(context.get(call) ?? []), marker]));
  return nativeArgumentAt(call, call.arguments ?? [], 0).flatMap((input) =>
    held(input, path, context).map((each): HeldImport => ({ ...each, fromCall: true })),
  );
}
