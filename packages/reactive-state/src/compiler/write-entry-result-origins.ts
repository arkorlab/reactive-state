import { type CallExpression, type Expression, type Node } from 'typescript/ast';

import { framedEntriesCall, framedEntryValues } from './framed-entry-values.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import {
  containedContext,
  heldByCall,
  originQuery,
  type returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldByJsonReviver } from './write-json-reviver-origins.ts';

/** Finite native entries retain original copied data values, not a new factory or iterable model. */
type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** An unread or whole entry result retains its original input candidates as a conservative superset. */
function possibleEntryInputs(
  call: CallExpression,
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  // One result field corresponds to an outer iterable element and the entry tuple's value slot.
  const context = shiftedContext(containedContext(scene), 1, 2);
  return nativeArgumentAt(call, call.arguments, 0).flatMap((input) => held(input, [], context));
}

/** Native result selection shares the original call stop/broadening and consumed-field contexts. */
export function heldByEntryResult(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  if (!framedEntriesCall(call)) return heldByJsonReviver(call, path, scene, held);
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const key = by[0];
  const selected = key === undefined ? undefined : framedEntryValues(call, key);
  const values =
    selected === undefined
      ? possibleEntryInputs(call, scene, held)
      : selected.flatMap(({ value, keys }) => {
          const context = shiftedContext(containedContext(scene), 1, keys.length);
          return held(value, [...keys, ...by.slice(1)], context);
        });
  const retained = values.map((each): HeldImport => {
    const origin: HeldImport = { ...each, fromCall: true };
    return origin;
  });
  return [...prior, ...retained];
}
