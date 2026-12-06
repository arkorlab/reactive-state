import {
  type Expression,
  type ArrayLiteralExpression,
  type ObjectLiteralExpression,
  type Identifier,
  type Node,
  isArrayLiteralExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  isSpreadAssignment,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { priorArrayMovements } from './framed-array-elements.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { remainingArrayEntries } from './framed-array-remaining.ts';
import { inlineArrayElements } from './framed-array-slots.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldFields, framedHeldMember, framedHeldValues } from './framed-held-members.ts';
import { possibleKey } from './framed-mutator-keys.ts';
import { framedObjectSources } from './framed-object-members.ts';
import { constantOrigin } from './framed-sources.ts';

export interface MemberSelection {
  readonly value: Expression;
  readonly keys: readonly (string | undefined)[];
}

const LIMIT = 2048;
const UNREAD_NAME = '\0';

/** Written holder fields retain the original read point and remaining member path. */
export function heldMemberSelections(
  value: Expression,
  keys: MemberSelection['keys'],
): readonly MemberSelection[] | undefined {
  if (keys.length === 0) return [];
  const unknown = keys.indexOf(undefined);
  if (unknown !== -1 && isObjectLiteralExpression(value)) {
    if (unknown === 0) return literalFields(value, keys.slice(1));
    const prefix = keys.slice(0, unknown) as readonly string[];
    const selected = framedObjectSources(value, prefix) ?? [];
    if (selected.length > LIMIT) return undefined;
    return selected.map((source) => {
      return {
        value: source.value,
        keys: [...source.keys, ...keys.slice(unknown)],
      };
    });
  }
  if (!isIdentifier(value)) return [];
  if (unknown === -1) return knownHolder(value, keys as readonly string[]);
  return unknownHolder(value, keys.slice(0, unknown) as readonly string[], keys.slice(unknown + 1));
}

/** A fixed member follows existing read-time assignment and overwrite proof. */
function knownHolder(
  value: Identifier,
  keys: readonly string[],
): readonly MemberSelection[] | undefined {
  const held = framedHeldValues(value, keys, value);
  if (held === undefined) return [];
  if (held.held.length + Number(held.initial !== undefined) > LIMIT) return undefined;
  return held.initial === undefined ? held.held : [held.initial, ...held.held];
}

/** An unread member retains each source-written candidate under the original holder read. */
function unknownHolder(
  value: Identifier,
  prefix: readonly string[],
  rest: MemberSelection['keys'],
): readonly MemberSelection[] | undefined {
  const fields = framedHeldFields(value, value, prefix);
  const whole = framedHeldValues(value, prefix, value);
  if (fields === undefined || whole === undefined) return [];
  const names = new Set(fields.names);
  const result = Array.from(fields.unknown, (source) => remainingSelection(source, rest));
  if (names.size + result.length > LIMIT) return undefined;
  const parents = [...(whole.initial === undefined ? [] : [whole.initial]), ...whole.held];
  const projected = parents.flatMap((source) =>
    framedSelectedValues(source.value, source.keys, value),
  );
  if (!appendProjected(projected, rest, names, result)) return undefined;
  return selectedEntries(value, projected, { prefix, rest, names }, result);
}

/** A closed removal has an exact set of survivors; other movements retain possible earlier slots. */
function selectedEntries(
  value: Identifier,
  projected: readonly MemberSelection[],
  selection: {
    readonly prefix: readonly string[];
    readonly rest: MemberSelection['keys'];
    readonly names: Set<string>;
  },
  result: MemberSelection[],
): readonly MemberSelection[] | undefined {
  const { prefix, rest, names } = selection;
  const arrays = new Set(
    projected.flatMap((entry) => {
      const array = unwrapped(entry.value);
      return entry.keys.length === 0 && isArrayLiteralExpression(array) ? [array] : [];
    }),
  );
  const movements =
    arrays.size === 0
      ? []
      : priorArrayMovements(value, (receiver) => selectsArray(receiver, arrays));
  const remaining =
    prefix.length === 0 && projected.length === 1 && movements.some((movement) => movement.removes)
      ? remainingArrayEntries(value, LIMIT)
      : undefined;
  if (remaining !== undefined) {
    const properties = new Set([...names].filter((name) => !possibleKey(name, undefined)));
    result.push(...remaining.map((entry) => ({ value: entry, keys: rest })));
    return result.length <= LIMIT &&
      appendNamed(value, { ...selection, names: properties }, value, result)
      ? result
      : undefined;
  }
  if (!appendNamed(value, selection, value, result)) return undefined;
  if (movements.length === 0) return result;
  const indices = new Set([...names].filter((name) => possibleKey(name, undefined)));
  for (const { call: point } of movements) {
    if (!appendNamed(value, { prefix, rest, names: indices }, point, result)) return undefined;
  }
  return result;
}

/** Resolve the mutator's receiver in its own frame, including arrays selected from a holder. */
function selectsArray(receiver: Expression, arrays: ReadonlySet<Expression>): boolean {
  const value = constantOrigin(receiver) ?? unwrapped(receiver);
  if (arrays.has(value)) return true;
  return framedHeldMember(value, [], (source, keys) => {
    return framedSelectedValues(source, keys, receiver).some((entry) => {
      return (
        entry.keys.length === 0 && arrays.has(constantOrigin(entry.value) ?? unwrapped(entry.value))
      );
    });
  });
}

/** An original field value keeps the path remaining after its selected member. */
function remainingSelection(
  source: MemberSelection,
  rest: MemberSelection['keys'],
): MemberSelection {
  return { value: source.value, keys: [...source.keys, ...rest] };
}

/** Original projected nodes retain the remaining path after their spread source. */
function appendProjected(
  projected: readonly MemberSelection[],
  rest: MemberSelection['keys'],
  names: Set<string>,
  result: MemberSelection[],
): boolean {
  for (const source of projected) {
    const initial = unwrapped(source.value);
    if (source.keys.length === 0 && isObjectLiteralExpression(initial))
      addLiteralCandidates(initial, rest, names, result);
    else if (source.keys.length === 0 && isArrayLiteralExpression(initial))
      addArrayCandidates(initial, rest, names, result);
    else result.push({ value: source.value, keys: [...source.keys, undefined, ...rest] });
    if (names.size + result.length > LIMIT) return false;
  }
  return true;
}

/** Resolve fixed slots on the holder. A spread can shift later elements to unknown indices. */
function addArrayCandidates(
  array: ArrayLiteralExpression,
  rest: MemberSelection['keys'],
  names: Set<string>,
  result: MemberSelection[],
): void {
  let shifted = false;
  let position = 0;
  for (const element of inlineArrayElements(array)) {
    const index = position;
    position += 1;
    if (isOmittedExpression(element)) continue;
    if (isSpreadElement(element)) {
      shifted = true;
      result.push({ value: element.expression, keys: [undefined, ...rest] });
    } else if (shifted) result.push({ value: element, keys: rest });
    else names.add(String(index));
  }
}

/** Each written name is resolved at the original read, after definite field replacements. */
function appendNamed(
  value: Identifier,
  selection: {
    readonly prefix: readonly string[];
    readonly rest: MemberSelection['keys'];
    readonly names: ReadonlySet<string>;
  },
  point: Node,
  result: MemberSelection[],
): boolean {
  const { prefix, rest, names } = selection;
  for (const name of names) {
    const selected = framedHeldValues(value, [...prefix, name], point);
    const sources = [
      ...(selected?.initial === undefined ? [] : [selected.initial]),
      ...(selected?.held ?? []),
    ];
    for (const source of sources) {
      result.push({ value: source.value, keys: [...source.keys, ...rest] });
      if (result.length > LIMIT) return false;
    }
  }
  return true;
}

/** A literal's named fields retain read-time overwrite handling; spreads keep original nodes. */
function addLiteralCandidates(
  object: ObjectLiteralExpression,
  rest: MemberSelection['keys'],
  names: Set<string>,
  result: MemberSelection[],
): void {
  for (const property of object.properties) {
    if (isSpreadAssignment(property))
      result.push({ value: property.expression, keys: [undefined, ...rest] });
    else {
      const name = writtenArrayKey(property.name);
      if (name !== undefined) names.add(name);
    }
  }
  const unread = framedObjectSources(object, [UNREAD_NAME]) ?? [];
  for (const source of unread) {
    // Spreads already contribute their unknown member above.
    if (!source.keys.includes(UNREAD_NAME)) result.push(remainingSelection(source, rest));
  }
}

/** Literal names and spreads remain original nodes; unread computed names stay possible. */
function literalFields(
  object: ObjectLiteralExpression,
  rest: MemberSelection['keys'],
): readonly MemberSelection[] | undefined {
  const names = new Set<string>();
  const sources: MemberSelection[] = [];
  addLiteralCandidates(object, rest, names, sources);
  if (names.size + sources.length > LIMIT) return undefined;
  for (const name of names) {
    const selected = framedObjectSources(object, [name]);
    if (selected === undefined) continue;
    for (const source of selected) {
      sources.push({ value: source.value, keys: [...source.keys, ...rest] });
      if (sources.length > LIMIT) return undefined;
    }
  }
  return sources;
}
