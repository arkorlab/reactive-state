import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { membersOff } from './write-await-selections.ts';
import { knownKeys } from './write-binding-paths.ts';
import {
  awaitedContext,
  elementContext,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { heldBySetEntryComposition } from './write-set-composition-origins.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** A selected slot of a fresh Set entry tuple retains its original element, not the tuple. */
export function heldBySetEntrySelection(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const selection = membersOff(value, scene.awaitedAt ?? []);
  const keys = [...selection.keys, ...path];
  if (keys[0] !== 'value' || keys.length < 2) return [];
  const slot = keys[1];
  if (slot !== undefined && slot !== '0' && slot !== '1') return [];
  const next = unwrapped(selection.of);
  if (!isCallExpression(next) || next.arguments.length > 0) return [];
  const member = unwrapped(next.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return [];
  if (frameMemberName(member) !== 'next') return [];
  const entries = unwrapped(member.expression);
  if (!isCallExpression(entries)) return [];
  const awaited = awaitedContext(scene, selection.awaitedAt);
  const elements = elementContext(awaited, true);
  const context = returnedContext(shiftedContext(elements, 1));
  const result = heldBySetEntryComposition(entries, knownKeys(keys.slice(2)), context, held) ?? [];
  return result;
}
