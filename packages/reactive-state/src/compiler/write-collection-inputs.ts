import {
  type Expression,
  type NewExpression,
  type Node,
  isArrayLiteralExpression,
  isOmittedExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import {
  elementContext,
  originQuery,
  returnedContext,
  unreadContext,
} from './write-call-returns.ts';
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
  return nativeArgumentAt(call, call.arguments ?? [], 0).flatMap((input) => {
    const found = heldByElements(input, path, context, held);
    return found.map((each): HeldImport => ({ ...each, fromCall: true }));
  });
}

/**
 * What an input holds of `path` within each element it iterates. A written list's elements are
 * read one by one, for `path` within the element (a list's own reader takes the first key of a
 * path for the position of an element, which `path` has already passed), and a spread of another
 * list in it the same; any other input is read as a list (`heldByIterable`).
 */
function heldByElements(
  input: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const list = unwrapped(input);
  if (!isArrayLiteralExpression(list)) return heldByIterable(input, path, scene, held);
  const within = elementContext(scene, false);
  return list.elements.flatMap((element): readonly HeldImport[] => {
    if (isOmittedExpression(element)) return [];
    return isSpreadElement(element)
      ? heldByElements(element.expression, path, scene, held)
      : held(element, path, within);
  });
}

/**
 * An input not written as a list (a name, a call, a member, another collection) is read as the
 * list it iterates, at a position it does not know and then `path` within the element, as
 * `input[index].path` is read: a list's reader takes the first key of a path for the position of
 * an element, so `path` alone would be read one element's key too far in, past the keys it names.
 * A read already at an unknown position (`scene.unread`) carries that selection with it.
 */
function heldByIterable(
  input: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (path.length === 0 || scene.unread !== undefined) return held(input, path, scene);
  return held(input, [], unreadContext(scene, { offset: 0, tail: [undefined, ...path] }));
}
