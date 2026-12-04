import {
  type Expression,
  type Identifier,
  isBinaryExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isSpreadAssignment,
  type Node,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { AssignedFrameSource } from './framed-assignment-patterns.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues, type HeldValues } from './framed-held-members.ts';
import { framedCapturedObjectSources } from './framed-object-members.ts';
import { writesToCapturedPath } from './framed-postcapture-writes.ts';
import { framedRecordOrigin } from './framed-record-origins.ts';
import { framedSourceValues } from './framed-sources.ts';

interface PropertyRead {
  readonly name: string;
  readonly point: Node;
  readonly member?: boolean;
  readonly captured?: boolean;
}
interface Selection {
  readonly value: Expression;
  readonly path: readonly PropertyRead[];
}

/** Each captured property is read where its value was taken. Remaining keys read the saved object. */
export function framedCapturedValues(
  source: AssignedFrameSource,
  point: Node,
): readonly AssignedFrameSource[] {
  const pending: Selection[] = [
    { value: source.value, path: source.keys.map((name) => ({ name, point })) },
  ];
  const result: AssignedFrameSource[] = [];
  const seen = new Map<Expression, Set<string>>();
  for (let select = pending.pop(); select !== undefined; select = pending.pop()) {
    const value = unwrapped(select.value);
    const { path } = select;
    const state = JSON.stringify(path.map((item) => [item.name, item.point.pos, item.point.end]));
    const visited = seen.get(value) ?? new Set<string>();
    if (visited.has(state)) continue;
    seen.set(value, visited.add(state));
    const next = selectionSources(value, path);
    if (next === undefined) result.push({ value, keys: path.map((item) => item.name) });
    else pending.push(...next);
  }
  return result;
}

/** An intermediate member expression contributes its own capture point before the remaining keys. */
function selectionSources(
  value: Expression,
  path: readonly PropertyRead[],
): readonly Selection[] | undefined {
  const [first, ...rest] = path;
  if (first === undefined) return undefined;
  if (isElementAccessExpression(value) || isPropertyAccessExpression(value)) {
    const name = frameMemberName(value);
    if (name === undefined || path.some((item) => item.member === true && item.point === value))
      return undefined;
    return [{ value: value.expression, path: [{ name, point: value, member: true }, ...path] }];
  }
  if (isIdentifier(value)) return bindingSelections(value, path, first.point);
  if (isBinaryExpression(value) || isConditionalExpression(value))
    return framedSourceValues(value)?.map((branch) => ({ value: branch, path }));
  const selections = isObjectLiteralExpression(value)
    ? framedCapturedObjectSources(value, first.name, unchangedSpread)
    : framedSelectedValues(value, [first.name], first.point);
  if (selections.length === 1 && selections[0]?.value === value && selections[0].keys.length > 0)
    return undefined;
  return selections.map((entry) => {
    const capture = isSpreadAssignment(entry.value.parent) ? entry.value : first.point;
    return {
      value: entry.value,
      path: [...entry.keys.map((name) => ({ name, point: capture })), ...rest],
    };
  });
}

const SPREAD_RECORDS = new WeakMap<Expression, ObjectLiteralExpression | null>();

/** Keep only stable named spreads as definite own-key writes. Other spreads keep possible values. */
function unchangedSpread(value: Expression): ObjectLiteralExpression | undefined {
  const cached = SPREAD_RECORDS.get(value);
  if (cached !== undefined) return cached ?? undefined;
  const record = framedRecordOrigin(value, value, true);
  const found =
    record?.unchanged === true && record.record.end < value.pos ? record.record : undefined;
  SPREAD_RECORDS.set(value, found ?? null);
  return found;
}

/** A name may store a destructured value; its selected prefix was read at the binding's source. */
function bindingSelections(
  value: Identifier,
  path: readonly PropertyRead[],
  point: Node,
): readonly Selection[] | undefined {
  if (value.end <= point.pos) {
    const captured = framedHeldValues(value, [], value);
    const reached = framedHeldValues(value, [], point);
    if (captured !== undefined && reached !== undefined && !sameSources(captured, reached))
      return capturedSelections(value, [], path, { held: captured, point: value });
  }
  const later = path.findIndex((item) => item.point !== point);
  const prefix = later === -1 ? path : path.slice(0, later);
  const rest = path.slice(prefix.length);
  const held = framedHeldValues(
    value,
    prefix.map((item) => item.name),
    point,
  );
  if (held === undefined) return undefined;
  const laterRead = rest[0];
  if (laterRead !== undefined && laterRead.point.pos >= point.pos) {
    const laterHeld = framedHeldValues(
      value,
      prefix.map((item) => item.name),
      laterRead.point,
    );
    if (laterHeld !== undefined && sameSources(held, laterHeld))
      return [
        { value, path: [...prefix.map((item) => ({ ...item, point: laterRead.point })), ...rest] },
      ];
  }
  return capturedSelections(value, prefix, rest, { held, point });
}

/** Apply writes to the original object between capture and the next key read through the saved object. */
function capturedSelections(
  name: Identifier,
  prefix: readonly PropertyRead[],
  rest: readonly PropertyRead[],
  { held, point }: { readonly held: HeldValues; readonly point: Node },
): readonly Selection[] {
  const sources = heldFromSelection(held, prefix, rest);
  const [read] = rest;
  if (read === undefined) return sources;
  const path = [...prefix, ...rest];
  const changed = writesToCapturedPath(
    name,
    path.map((item) => item.name),
    { capture: point, read: read.point, prefix: prefix.length },
  );
  const writes = changed.values.map(({ value, length }) => ({ value, path: path.slice(length) }));
  return changed.replaces ? writes : [...sources, ...writes];
}

/** Carry a binding pattern's captured prefix ahead of its caller's remaining selection. */
function heldFromSelection(
  held: HeldValues,
  prefix: readonly PropertyRead[],
  rest: readonly PropertyRead[],
): readonly Selection[] {
  const path = [...prefix, ...rest];
  const sources = held.initial === undefined ? held.held : [...held.held, held.initial];
  return sources.flatMap((entry) => {
    let copied = 0;
    while (
      copied < prefix.length &&
      copied < entry.keys.length &&
      prefix.at(-1 - copied)?.name === entry.keys.at(-1 - copied)
    )
      copied += 1;
    const captured = entry.keys
      .slice(0, entry.keys.length - copied)
      .map((name) => ({ name, point: entry.value, captured: true }));
    if (
      captured.length > 0 &&
      path.some((item) => item.captured === true && item.point === entry.value)
    )
      return [];
    return [
      {
        value: entry.value,
        path: [...captured, ...prefix.slice(prefix.length - copied), ...rest],
      },
    ];
  });
}

/** A shallow copy keeps object identity when the captured property still selects the same sources. */
function sameSources(left: HeldValues, right: HeldValues): boolean {
  const sources = left.initial === undefined ? left.held : [left.initial, ...left.held];
  const other = right.initial === undefined ? right.held : [right.initial, ...right.held];
  return (
    sources.length === other.length &&
    sources.every((item, index) => {
      const candidate = other[index];
      return (
        candidate?.value === item.value &&
        item.keys.length === candidate.keys.length &&
        item.keys.every((key, i) => key === candidate.keys[i])
      );
    })
  );
}
