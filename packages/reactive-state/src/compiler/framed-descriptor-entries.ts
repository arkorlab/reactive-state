import {
  type Expression,
  isComputedPropertyName,
  isIdentifier,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  type Node,
  type PropertyName,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { framedKeyNames } from './framed-keys.ts';

/**
 * Written own data entries, without executing accessor bodies or inferring an input's shape. A name
 * written by a computed key that only may be it (`[flag ? 'writable' : 'configurable']`, a key
 * declared as a union) keeps what an earlier entry of the name wrote, as `framedDescriptorChoices`
 * does: only a key that is the name alone replaces it.
 */
export function framedDescriptorEntries(
  node: Expression,
  names: readonly string[] | undefined,
): readonly Expression[] | undefined {
  const value = unwrapped(node);
  if (!isObjectLiteralExpression(value)) return undefined;
  const entries = new Map<string, readonly Expression[]>();
  for (const property of value.properties) {
    if (isSpreadAssignment(property)) return undefined;
    const keys = entryKeys(property.name);
    if (keys === undefined) return undefined;
    const entry = entryValue(property);
    for (const key of keys) {
      const kept = keys.length === 1 ? [] : (entries.get(key) ?? []);
      entries.set(key, entry === undefined ? kept : [...kept, entry]);
    }
  }
  const values: Expression[] = [];
  const selected = names ?? entries.keys();
  for (const name of selected) values.push(...(entries.get(name) ?? []));
  return values;
}

/** Possible own data payloads for positive write origins, never an exact descriptor-field quiet proof. */
export function framedDescriptorDataCandidates(
  node: Expression,
  names: readonly string[] | undefined,
): readonly Expression[] | undefined {
  const value = unwrapped(node);
  if (!isObjectLiteralExpression(value)) return undefined;
  const entries = new Map<string, readonly Expression[]>();
  const own = value.properties.filter((property): boolean => !isPrototypeEntry(property));
  for (const property of own) {
    if (isSpreadAssignment(property)) return undefined;
    const keys = entryKeys(property.name);
    if (keys === undefined) return undefined;
    const entry = entryValue(property);
    const selected = entry === undefined ? [] : [entry];
    for (const key of keys) {
      const values = keys.length === 1 ? selected : [...(entries.get(key) ?? []), ...selected];
      entries.set(key, values);
    }
  }
  const values: Expression[] = [];
  const selected = names ?? entries.keys();
  for (const name of selected) values.push(...(entries.get(name) ?? []));
  return values;
}

/** A possible computed name preserves earlier values and the target when that entry is absent. */
export function framedDescriptorChoices(
  node: Expression,
  name: string,
): { readonly values: readonly Expression[]; readonly absent: boolean } | undefined {
  const value = unwrapped(node);
  if (!isObjectLiteralExpression(value)) return undefined;
  let values: Expression[] = [];
  let absent = true;
  for (const property of value.properties) {
    if (isSpreadAssignment(property)) return undefined;
    const keys = entryKeys(property.name);
    if (keys === undefined) return undefined;
    if (!keys.includes(name)) continue;
    const entry = entryValue(property);
    if (entry === undefined) return undefined;
    if (keys.length === 1) {
      values = [entry];
      absent = false;
    } else {
      values.push(entry);
    }
  }
  return { values, absent };
}

/** Written literal keys of an own entry; an unknown computed name keeps the selection opaque. */
function entryKeys(name: PropertyName): readonly string[] | undefined {
  if (isComputedPropertyName(name)) return framedKeyNames(name.expression);
  return isIdentifier(name) || isStringLiteral(name) || isNumericLiteral(name)
    ? [name.text]
    : undefined;
}

/** Only own data entries expose their initializer through a descriptor's value. */
function entryValue(node: Node): Expression | undefined {
  if (isPropertyAssignment(node)) return node.initializer;
  return isShorthandPropertyAssignment(node) && isIdentifier(node.name) ? node.name : undefined;
}
