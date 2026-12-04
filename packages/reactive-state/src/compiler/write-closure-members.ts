import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import type { Held } from './framed-held-members.ts';
import { alternativesOf } from './framed-mutator-getters.ts';
import { constantOrigin } from './framed-sources.ts';

export const MAX_CLOSURE_TARGETS = 128;
export type ClosureCreation = Expression | { readonly holder: Expression | null };

/** Read the factory that supplied a member at the original property access, including a saved read. */
export function memberCreations(at: Expression): readonly ClosureCreation[] | undefined {
  let holder = at;
  const keys: string[] = [];
  while (isPropertyAccessExpression(holder) || isElementAccessExpression(holder)) {
    const key = frameMemberName(holder);
    if (key === undefined) return undefined;
    keys.push(key);
    holder = unwrapped(holder.expression);
  }
  if (keys.length === 0) return undefined;
  return projectedCreations([{ value: holder, keys: keys.toReversed() }], at);
}

/** A keyed source that cannot be selected stays uncertain beside any source-known creation. */
export function projectedCreations(
  entries: readonly Held[],
  point: Expression,
): readonly ClosureCreation[] | undefined {
  const pending = [...entries];
  const seen = new Map<Expression, Set<string>>();
  const values = new Set<Expression>();
  const unread = new Set<Expression>();
  let visits = 0;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const path = JSON.stringify(item.keys);
    const paths = seen.get(item.value) ?? new Set<string>();
    if (paths.has(path)) continue;
    seen.set(item.value, paths.add(path));
    const selected = framedSelectedValues(item.value, item.keys, point);
    if (visits + selected.length > MAX_CLOSURE_TARGETS) return [{ holder: null }];
    visits += selected.length;
    for (const entry of selected) projectEntry(entry, pending, values, unread);
  }
  const known = [...values];
  if (known.every((value) => !isCallExpression(value) && alternativesOf(value) === undefined))
    return undefined;
  return [...known, ...[...unread].map((holder) => ({ holder }))];
}

function projectEntry(
  entry: Held,
  pending: Held[],
  values: Set<Expression>,
  unread: Set<Expression>,
): void {
  const value = constantOrigin(entry.value) ?? unwrapped(entry.value);
  if (entry.keys.length === 0) {
    values.add(value);
    return;
  }
  const branches = alternativesOf(value);
  if (branches === undefined) unread.add(value);
  else for (const branch of branches) pending.push({ value: branch, keys: entry.keys });
}
