import { type Expression, isAwaitExpression, isCallExpression, type Node } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedReadableStreamResult } from './framed-readable-stream-results.ts';
import { membersOff } from './write-await-selections.ts';
import { awaitedContext, originQuery, returnedContext } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** A directly awaited native first read retains its original queued holder. */
export function heldByStreamRead(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const selected = membersOff(value, scene.awaitedAt ?? []);
  let target = unwrapped(value);
  while (isAwaitExpression(target)) {
    const inner = unwrapped(target.expression);
    if (path[0] === 'value' && isCallExpression(inner)) break;
    target = inner;
  }
  const marker = `stream-read:${originQuery(path, scene)}`;
  if (scene.get(value)?.has(marker) === true) return [];
  const offsets = selected.awaitedAt.filter((offset) => offset > 0).map((offset) => offset - 1);
  const context = returnedContext(awaitedContext(scene, offsets));
  context.set(value, new Set([...(context.get(value) ?? []), marker]));
  const found: HeldImport[] = [];
  framedReadableStreamResult(
    target,
    { made: false, keys: path },
    (chunk, _made, keys) => {
      found.push(...held(chunk, keys, context));
      return false;
    },
    true,
  );
  return found;
}
