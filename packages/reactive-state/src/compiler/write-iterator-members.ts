import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  type ObjectLiteralElementLike,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { writtenArrayKey } from './framed-array-functions.ts';
import { literalArrayElements } from './framed-array-slots.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedSelectedMembers, framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues, type Held } from './framed-held-members.ts';
import { heldMemberSelections } from './framed-held-selections.ts';
import { framedKeyNames } from './framed-key-names.ts';
import { isPrimitiveNonObjectLeaf } from './primitive-assign-sources.ts';
import { useOf } from './uses.ts';

/** Select an iterator at the original field read, before later replacements of its holder. */
export function memberIterators(read: Expression): Expression[] {
  const { value, keys } = iteratorPath(read);
  let entries: readonly Held[] = [{ value, keys: [] }];
  const prefix: string[] = [];
  for (const key of keys) {
    if (key === undefined) {
      entries = entries.flatMap((entry) =>
        possibleMembers(entry.value, [...entry.keys, ...prefix], read),
      );
      prefix.length = 0;
    } else prefix.push(key);
  }
  return entries.flatMap((entry) => {
    return framedSelectedValues(entry.value, [...entry.keys, ...prefix], read)
      .filter((selected) => selected.keys.length === 0)
      .map((selected) => selected.value);
  });
}

function iteratorPath(read: Expression) {
  const keys: (string | undefined)[] = [];
  let value = unwrapped(read);
  for (;;) {
    if (isTypeAssertion(value)) {
      value = unwrapped(value.expression);
      continue;
    }
    if (!isPropertyAccessExpression(value) && !isElementAccessExpression(value)) break;
    const key = frameMemberName(value);
    const names =
      key === undefined && isElementAccessExpression(value)
        ? framedKeyNames(value.argumentExpression)
        : undefined;
    keys.push(names?.length === 1 ? names[0] : key);
    value = unwrapped(value.expression);
  }
  return { value, keys: keys.toReversed() };
}

/** An unread key can select a written field, including one added or replaced before this read. */
function possibleMembers(
  value: Expression,
  keys: readonly string[],
  read: Expression,
): readonly Held[] {
  const held = isIdentifier(value) ? heldMemberSelections(value, [...keys, undefined]) : undefined;
  if (held === undefined) return framedSelectedMembers(value, keys, read);
  return held.flatMap((entry) => {
    const known = entry.keys.filter((key) => key !== undefined);
    return known.length === entry.keys.length
      ? [{ value: entry.value, keys: known }]
      : framedSelectedMembers(entry.value, known, read);
  });
}

/** A freshly constructed holder cannot expose its iterator before the holder itself is read. */
export function iteratorStorage(source: Expression): {
  readonly value: Expression;
  readonly path: readonly string[];
} {
  let value = source;
  const path: string[] = [];
  for (;;) {
    const { at, parent } = useOf(value);
    if (
      isPropertyAssignment(parent) &&
      parent.initializer === at &&
      isObjectLiteralExpression(parent.parent)
    ) {
      const key = writtenArrayKey(parent.name);
      if (key === undefined) break;
      path.push(key);
      value = parent.parent;
    } else if (
      isArrayLiteralExpression(parent) &&
      !parent.elements.some((entry) => isSpreadElement(entry))
    ) {
      const index = parent.elements.findIndex((element) => Object.is(at, element));
      if (index === -1) break;
      path.push(String(index));
      value = parent;
    } else break;
  }
  return { value, path: path.toReversed() };
}

/** Null identifies a disjoint data read. An unknown use may expose the holder to other code. */
export function iteratorMemberRead(
  holder: Identifier,
  path: readonly string[],
): Expression | null | undefined {
  let value: Expression = holder;
  for (const [index, key] of path.entries()) {
    const { at, parent } = useOf(value);
    if (
      (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
      parent.expression !== at
    )
      return undefined;
    const name = frameMemberName(parent);
    if (name === undefined) return undefined;
    if (name !== key)
      return quietSibling(holder, [...path.slice(0, index), name]) ? null : undefined;
    value = parent;
  }
  return value;
}

/** Reading an unchanged primitive own data field cannot advance its sibling iterator. */
function quietSibling(holder: Identifier, keys: readonly string[]): boolean {
  const held = framedHeldValues(holder, keys, holder);
  if (held?.initial === undefined || held.held.length > 0) return false;
  let value = unwrapped(held.initial.value);
  for (const key of held.initial.keys) {
    const data = ownDataField(value, key);
    if (data === undefined) return false;
    value = unwrapped(data);
  }
  return isPrimitiveNonObjectLeaf(value);
}

/** Later own definitions win. An accessor, spread or unread computed property keeps the use opaque. */
function ownDataField(value: Expression, key: string): Expression | undefined {
  if (isArrayLiteralExpression(value)) {
    const index = Number(key);
    return String(index) === key ? literalArrayElements(value)?.[index] : undefined;
  }
  if (key === '__proto__' || !isObjectLiteralExpression(value)) return undefined;
  for (const property of value.properties.toReversed()) {
    if (isSpreadAssignment(property)) return undefined;
    const name = writtenArrayKey(property.name);
    if (name === undefined) return undefined;
    if (name !== key) continue;
    return dataInitializer(property);
  }
  return undefined;
}

function dataInitializer(property: ObjectLiteralElementLike): Expression | undefined {
  if (isPropertyAssignment(property)) return property.initializer;
  return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
    ? property.name
    : undefined;
}
