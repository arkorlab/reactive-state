import { type CallExpression, type Expression, type Node } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedMapMutations } from './framed-map-mutations.ts';
import { nativeMap } from './framed-map-readings.ts';
import { mapGetSelection, framedMapResult } from './framed-map-results.ts';
import { framedUnreadInput } from './framed-unread-inputs.ts';
import { heldByArrayCopy } from './write-array-copy-origins.ts';
import {
  elementContext,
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
  if (values.size === 0)
    return [...heldByArrayCopy(call, path, scene, held), ...heldByUnreadInput(call, scene, held)];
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
    ...heldByUnreadInput(call, scene, held),
  ];
}

/**
 * A Map made of an input no written selection reads (`framedUnreadInput`: an imported Map, entries
 * an import holds, a mapped or spread list, another Map) answers a lookup with what the input
 * holds, unless a later write of the selected key replaces every entry. The input is read whole,
 * as the elements it iterates, so a copy of a copy reaches the import too (`heldByCollectionInput`).
 * A chain of Maps copied in place that ends in a written list or in nothing is not such an input:
 * the lookup reads its entries (`framedMapResult`), key by key, and answers no more than they do.
 * Maps made of each other's lookups (`new Map(flag ? other.get('k') : undefined)` both ways) read
 * each input once along a read, as the other readers follow a call once.
 */
function heldByUnreadInput(call: CallExpression, scene: Scene, held: Hold): readonly HeldImport[] {
  const selection = mapGetSelection(call);
  if (selection === undefined) return [];
  const identity = (node: Expression) => nativeMap(node, (name) => framedActuals(name, scene));
  const selected = identity(selection.receiver);
  const input = selected?.construction?.arguments?.[0];
  if (selected === undefined || input === undefined || !framedUnreadInput(input, true)) return [];
  const source = copiedSource(input, identity);
  if (source === undefined || !framedUnreadInput(source, true)) return [];
  const context = { key: selection.key, initial: undefined, identity, anyEntry: false };
  if (framedMapMutations(call, selected, context)?.complete === true) return [];
  const entries = elementContext(returnedContext(scene), true);
  const marker = `unread-input:${originQuery([], entries)}`;
  if (entries.get(input)?.has(marker) === true) return [];
  entries.set(input, new Set([...(entries.get(input) ?? []), marker]));
  return held(input, [], entries).map((each): HeldImport => ({ ...each, fromCall: true }));
}

/**
 * What a chain of Maps copied in place from `input` is made of, as `copiedChain` walks it: the
 * input of the innermost Map, or none where that Map is made of nothing. A Map whose construction
 * is not written (a declared type), or one the chain reaches again, stands for itself.
 */
function copiedSource(
  input: Expression,
  identity: (node: Expression) => ReturnType<typeof nativeMap>,
): Expression | undefined {
  const seen = new Set<Expression>();
  let source: Expression | undefined = input;
  while (source !== undefined) {
    const current = unwrapped(source);
    const inner = identity(current);
    if (inner?.construction === undefined || seen.has(current)) return source;
    seen.add(current);
    source = inner.construction.arguments?.[0];
  }
  return undefined;
}
