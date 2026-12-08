import {
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedSourceValues } from './framed-sources.ts';
import { initializerOf } from './framed.ts';
import { regexpArraySelections } from './render-regexp-array-source.ts';
import { regexpAssignments } from './render-regexp-assignments.ts';
import { regexpEnumerationSelections } from './render-regexp-enumeration.ts';
import { regexpGroupedSelections } from './render-regexp-groupby.ts';
import { regexpHelperSelections } from './render-regexp-helper-selections.ts';
import { regexpIndexedSelections } from './render-regexp-indexed.ts';
import { regexpMapGroupedSelections } from './render-regexp-map-grouped.ts';
import { regexpMemberSelection, type RegexpSelection } from './render-regexp-member-selection.ts';

const LIMIT = { sources: 2048 } as const;

/** A separately awaited selected array field preserves the original element and field boundary. */
export function regexpAwaitedArrayFields(
  value: Expression,
  keys: RegexpSelection['keys'],
  point: Expression,
): readonly Expression[] | undefined {
  const pending: RegexpSelection[] = [{ value, keys }];
  const seen = new Map<Expression, Set<string>>();
  const found: Expression[] = [];
  let checked = 0;
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    const current = unwrapped(source.value);
    const paths = seen.get(current) ?? new Set<string>();
    const path = JSON.stringify(source.keys);
    if (paths.has(path)) continue;
    paths.add(path);
    seen.set(current, paths);
    checked += 1;
    if (checked > LIMIT.sources) return undefined;
    const fields = arrayFields(current, source.keys, point);
    if (fields === undefined || found.length + fields.length > LIMIT.sources) return undefined;
    found.push(...fields);
    pending.push(...aliasInputs(current, source.keys));
  }
  return found;
}

/** A native array selection supplies original possible values with their remaining field paths. */
function arrayFields(
  value: Expression,
  keys: RegexpSelection['keys'],
  point: Expression,
): readonly Expression[] | undefined {
  const indexed = regexpIndexedSelections(value, keys);
  if (indexed === undefined) return undefined;
  const called = isCallExpression(value)
    ? regexpArraySelections(value, keys, keys.length === 0)
    : [];
  if (called === undefined) return undefined;
  const grouped = isCallExpression(value) ? regexpGroupedSelections(value, keys) : [];
  if (grouped === undefined) return undefined;
  const mapped = isCallExpression(value) ? regexpMapGroupedSelections(value, keys) : [];
  if (mapped === undefined) return undefined;
  const enumerated = isCallExpression(value) ? regexpEnumerationSelections(value, keys) : [];
  if (enumerated === undefined) return undefined;
  const selected = [...indexed, ...called, ...grouped, ...mapped, ...enumerated];
  const found: Expression[] = [];
  for (const source of selected) {
    const named = source.keys.filter((key): key is string => key !== undefined);
    if (named.length !== source.keys.length) return undefined;
    const values = helperFieldValues(source.value, named, point);
    if (values === undefined) return undefined;
    found.push(...values);
  }
  return found;
}

/** Whole aliases and written assignments retain their lexical values and selected paths. */
function aliasInputs(value: Expression, keys: RegexpSelection['keys']): readonly RegexpSelection[] {
  const found: RegexpSelection[] = [];
  if (isIdentifier(value)) {
    const selected = frameBindingOf(value);
    const initial = selected?.keys.length === 0 ? initializerOf(value) : undefined;
    if (initial !== undefined) found.push({ value: initial, keys });
    found.push(
      ...regexpAssignments(value).map((source) => {
        return {
          value: source.value,
          keys: [...source.keys, ...keys],
        };
      }),
    );
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    const selected = regexpMemberSelection(value);
    found.push({ value: selected.value, keys: [...selected.keys, ...keys] });
  }
  if (isConditionalExpression(value) || isBinaryExpression(value))
    found.push(...(framedSourceValues(value) ?? []).map((source) => ({ value: source, keys })));
  return found;
}

/** Original helper member selections before fulfillment of the selected original field. */
function helperFieldValues(
  value: Expression,
  keys: readonly string[],
  point: Expression,
): readonly Expression[] | undefined {
  const pending: RegexpSelection[] = [{ value, keys }];
  const seen = new Map<Expression, Set<string>>();
  const found: Expression[] = [];
  let count = 0;
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const node = unwrapped(current.value);
    const paths = seen.get(node) ?? new Set<string>();
    const key = JSON.stringify(current.keys);
    if (paths.has(key)) continue;
    paths.add(key);
    seen.set(node, paths);
    count += 1;
    if (count > LIMIT.sources) return undefined;
    const named = current.keys.filter((each): each is string => each !== undefined);
    if (named.length !== current.keys.length) return undefined;
    if (!queueHelperValues(node, named, point, { pending, found })) return undefined;
  }
  return found;
}

/** Unresolved original selections for the same bounded worklist. */
function queueHelperValues(
  value: Expression,
  keys: readonly string[],
  point: Expression,
  state: { pending: RegexpSelection[]; found: Expression[] },
): boolean {
  const { pending, found } = state;
  for (const each of framedSelectedValues(value, keys, point)) {
    if (each.keys.length === 0) found.push(each.value);
    else {
      const more = regexpHelperSelections(each.value, each.keys);
      if (more === undefined || more.length === 0) return false;
      pending.push(...more);
    }
    if (found.length + pending.length > LIMIT.sources) return false;
  }
  return true;
}
