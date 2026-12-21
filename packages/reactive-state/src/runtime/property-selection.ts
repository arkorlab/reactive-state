import type { Json } from '../program.ts';

/**
 * The fields of a JSON value a browser's code reads, of the paths the compile traced of it
 * (`PropertyPaths`): what the authority hands a client of the property projection
 * (`src/authority/property-projection.ts`), and what a root of a build that runs no authority hands
 * its Client Components (`src/next/no-authority.ts`). Runtime-neutral, and of no package: a value
 * is copied only where a member of it is left out.
 */

/** A path compiled once per authority. An empty branch keeps the entire value at that path. */
export type Branch = ReadonlyMap<string | null, Branch>;

export function branchOf(paths: readonly (readonly (string | null)[])[]): Branch {
  const groups = new Map<string | null, (readonly (string | null)[])[]>();
  for (const path of paths) {
    if (path.length === 0) return new Map();
    const [step, ...rest] = path;
    if (step === undefined) continue;
    const group = groups.get(step);
    if (group === undefined) groups.set(step, [rest]);
    else group.push(rest);
  }
  return new Map([...groups].map(([step, group]) => [step, branchOf(group)]));
}

/** Only copy a list if some member changes. */
export function withItems<T>(items: readonly T[], change: (item: T) => T): readonly T[] {
  let copy: T[] | undefined;
  for (const [index, item] of items.entries()) {
    const next = change(item);
    if (next !== item) {
      copy ??= [...items];
      copy[index] = next;
    }
  }
  return copy ?? items;
}

/** Rendered data can own any JSON key, including __proto__. Object spread creates own data properties. */
export function withFields<T>(
  fields: Readonly<Record<string, T>>,
  change: (item: T, key: string) => T,
): Readonly<Record<string, T>> {
  let copy: Record<string, T> | undefined;
  for (const [key, value] of Object.entries(fields)) {
    const next = change(value, key);
    if (next !== value) {
      copy ??= { ...fields };
      copy[key] = next;
    }
  }
  return copy ?? fields;
}

/** A certified plain JSON prop, restricted to the paths actually observed by its browser consumer. */
// eslint-disable-next-line sonarjs/function-return-type -- Preserves the JSON value's kind; only record members may be omitted.
export function picked(value: Json, branch: Branch): Json {
  if (value === null || typeof value !== 'object' || branch.size === 0) return value;
  const each = branch.get(null);
  if (Array.isArray(value)) {
    return each === undefined || branch.size !== 1
      ? value
      : withItems(value as readonly Json[], (item) => picked(item, each));
  }
  if (each !== undefined) return value;
  const record = value as Readonly<Record<string, Json>>;
  const entries: [string, Json][] = [];
  const names = Object.keys(record);
  let changed = false;
  for (const name of names) {
    const child = branch.get(name);
    if (child === undefined) continue;
    const original = record[name] as Json;
    const next = picked(original, child);
    changed ||= next !== original;
    entries.push([name, next]);
  }
  return changed || entries.length !== names.length ? Object.fromEntries(entries) : value;
}
