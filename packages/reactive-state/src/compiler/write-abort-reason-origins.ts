import {
  type Expression,
  isAwaitExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedAbortReason } from './framed-abort-reasons.ts';
import { frameMemberName } from './framed-bindings.ts';
import { membersOff } from './write-await-selections.ts';
import {
  awaitedContext,
  originQuery,
  returnedContext,
  shiftedContext,
} from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { staticAbortReason } from './write-static-abort-reason.ts';

type Scene = Map<Node, Set<string>> & Parameters<typeof returnedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** The first native abort reason retains its original holder and selected member path. */
export function heldByAbortReason(
  value: Expression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] {
  const marker = `abort-reason:${originQuery(path, scene)}`;
  if (scene.get(value)?.has(marker) === true) return [];
  const selected = membersOff(value, scene.awaitedAt ?? []);
  const context = returnedContext(awaitedContext(scene, selected.awaitedAt));
  context.set(value, new Set([...(context.get(value) ?? []), marker]));
  const found: HeldImport[] = [];
  const followed = new Map<Expression, Set<string>>();
  for (const source of abortSelections(value, path)) {
    const staticReason = staticAbortReason(source.value, source.keys);
    if (staticReason !== undefined) {
      const consumed = Math.max(0, selected.keys.length + path.length - staticReason.keys.length);
      found.push(...held(staticReason.value, staticReason.keys, shiftedContext(context, consumed)));
    }
    framedAbortReason(source.value, { made: true, keys: source.keys }, (reason, _made, keys) => {
      const selectedKeys = JSON.stringify(keys);
      const seen = followed.get(reason) ?? new Set<string>();
      if (!seen.has(selectedKeys)) {
        seen.add(selectedKeys);
        followed.set(reason, seen);
        const consumed = Math.max(0, selected.keys.length + path.length - keys.length);
        found.push(...held(reason, keys, shiftedContext(context, consumed)));
      }
      return false;
    });
  }
  return found;
}

/** Each written reason member remains a possible native selection across original await nodes. */
function abortSelections(
  expression: Expression,
  path: readonly string[],
): readonly { readonly value: Expression; readonly keys: readonly string[] }[] {
  let value = unwrapped(expression);
  const keys = [...path];
  const found: { readonly value: Expression; readonly keys: readonly string[] }[] = [];
  for (;;) {
    if (isAwaitExpression(value)) {
      value = unwrapped(value.expression);
      continue;
    }
    if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value))
      return found.length > 0 ? found : [{ value, keys }];
    const name = frameMemberName(value);
    if (name === undefined) return [];
    if (name === 'reason') found.push({ value, keys: [...keys] });
    keys.unshift(name);
    value = unwrapped(value.expression);
  }
}
