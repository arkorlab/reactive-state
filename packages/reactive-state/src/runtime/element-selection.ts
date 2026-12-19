import {
  cloneElement,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
  Suspense,
} from 'react';

import type { Branch } from './property-selection.ts';

/**
 * What a root of a build that runs no authority hands each Client Component its server part
 * renders, of the props that component reads (`modulePropertyReads`), where its framework's build
 * says it checked the compile's reads (`verifiedPropertyBuild`): the props of each element of such a
 * component, by the component itself, kept to the paths it reads, in the tree the server part
 * answered. The walk of the tree is the property projection's of the authority's (`src/authority/property-projection.ts`):
 *
 * - it goes into a list, a fragment, `<Suspense>` and an element of the DOM's, of their children —
 *   a list of the language's own, by its items' indices, as Flight renders it, and no list of an
 *   accessor's item or of a hole;
 * - it stops at every other component: an application's wrapper may read the props of what it is
 *   handed, and a Client Component may read those of its slots, so what is under it is kept whole;
 * - of an element of a component that reads a prop, it keeps that prop to the paths read, of plain
 *   objects and lists alone — a value of any other kind, at any depth, is kept whole: an element, a
 *   function, a thenable, an object of another prototype (a date, a map, a class's instance), an
 *   object of a symbol's key or of an accessor, a list of an accessor's item or of a hole, and an
 *   object or a list of its own `toJSON`, which Flight writes in its place; a list's items are read
 *   by their indices, as Flight reads them, of none of its own iterator or methods;
 * - a value is copied only where a member of it is left out, once for each branch it is read by in
 *   one walk, so that Flight writes one value handed twice once still.
 */

/** What each component reads of each prop, by the component. */
export type ElementReads = ReadonlyMap<unknown, ReadonlyMap<string, Branch>>;

/**
 * Whether `value` writes itself of its own `toJSON`, which `JSON.stringify` — and so Flight — writes
 * of in its place: a field it masks is none of what is sent, and a copy, of no `toJSON`, would send
 * it.
 */
function ownsToJson(value: unknown): boolean {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, 'toJSON');
}

/** Whether `value` is a list of the language's own, of no `toJSON` of its own. */
function isList(value: unknown): value is readonly unknown[] {
  return (
    Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && !ownsToJson(value)
  );
}

/**
 * Whether `value` is a record that holds its fields as data alone, and nothing but by its names: of
 * the language's own prototype, or none, of no symbol's key, no React element, no thenable, and no
 * `toJSON` of its own.
 */
function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return false;
  if ('$$typeof' in value || Object.getOwnPropertySymbols(value).length > 0) return false;
  if (ownsToJson(value)) return false;
  return typeof (value as { readonly then?: unknown }).then !== 'function';
}

/**
 * `list`'s items, read once each by its index, as Flight reads them — none of its own iterator or
 * methods, and of a proxy what its trap answers — or none where one of them is an accessor's, or a
 * hole.
 */
function listItems(list: readonly unknown[]): unknown[] | undefined {
  const items: unknown[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const item = Object.getOwnPropertyDescriptor(list, index);
    if (item === undefined || !('value' in item)) return undefined;
    items.push(list[index]);
  }
  return items;
}

/**
 * `list`, each item as `change` answers it, copied only where one changes: whole where it is no list
 * of the language's own, or holds an item that is no data of its own, which Flight reads itself.
 */
function changedItems(
  list: readonly unknown[],
  change: (item: unknown) => unknown,
): readonly unknown[] {
  const items = isList(list) ? listItems(list) : undefined;
  if (items === undefined) return list;
  let changed = false;
  const kept: unknown[] = [];
  for (const item of items) {
    const next = change(item);
    changed ||= next !== item;
    kept.push(next);
  }
  return changed ? kept : list;
}

/**
 * `value`'s fields of `branch`, each as Flight reads it — of a proxy, what its trap answers — or
 * none where any of its fields is an accessor's — one none reads too, which Flight runs as it
 * writes the record, and a copy would leave out.
 */
function recordEntries(
  record: Readonly<Record<string, unknown>>,
  branch: Branch,
): [string, unknown, Branch][] | undefined {
  const entries: [string, unknown, Branch][] = [];
  // eslint-disable-next-line unicorn/prefer-object-iterable-methods -- `Object.entries` runs an accessor before its descriptor is read.
  for (const name of Object.keys(record)) {
    const field = Object.getOwnPropertyDescriptor(record, name);
    if (field === undefined || !('value' in field)) return undefined;
    const child = branch.get(name);
    if (child !== undefined) entries.push([name, record[name], child]);
  }
  return entries;
}

/** One walk of a tree, which copies each value once for each branch it is read by. */
class Walk {
  readonly #reads: ElementReads;
  readonly #values = new Map<Branch, WeakMap<WeakKey, unknown>>();

  constructor(reads: ElementReads) {
    this.#reads = reads;
  }

  /** `value` kept to `branch`, of plain objects and lists alone. */
  #selected(value: unknown, branch: Branch): unknown {
    if (typeof value !== 'object' || value === null || branch.size === 0) return value;
    let values = this.#values.get(branch);
    if (values === undefined) {
      values = new WeakMap();
      this.#values.set(branch, values);
    }
    if (values.has(value)) return values.get(value);
    const next = this.#copied(value, branch);
    values.set(value, next);
    return next;
  }

  #copied(value: unknown, branch: Branch): unknown {
    const each = branch.get(null);
    if (isList(value)) {
      return each === undefined || branch.size !== 1
        ? value
        : changedItems(value, (item) => this.#selected(item, each));
    }
    if (each !== undefined || !isPlainRecord(value)) return value;
    const entries = recordEntries(value, branch);
    if (entries === undefined) return value;
    let changed = entries.length !== Object.keys(value).length;
    const kept: [string, unknown][] = [];
    for (const [name, field, child] of entries) {
      const next = this.#selected(field, child);
      changed ||= next !== field;
      kept.push([name, next]);
    }
    // Own data properties, `__proto__` among them, as an object of entries makes them.
    return changed ? Object.fromEntries(kept) : value;
  }

  /** The element `node` of a component that reads `reads` of its props, those props kept to them. */
  #element(node: ReactElement, reads: ReadonlyMap<string, Branch>): ReactNode {
    const props = node.props as Readonly<Record<string, unknown>>;
    let changed: Record<string, unknown> | undefined;
    for (const [name, branch] of reads) {
      if (name === 'children' || !Object.hasOwn(props, name)) continue;
      const value = props[name];
      const next = this.#selected(value, branch);
      if (next !== value) {
        changed ??= Object.create(null) as Record<string, unknown>;
        Object.defineProperty(changed, name, {
          configurable: true,
          enumerable: true,
          value: next,
          writable: true,
        });
      }
    }
    return changed === undefined ? node : cloneElement(node, changed);
  }

  /** `node`, each element under it of a component that reads its props kept to what it reads. */
  // eslint-disable-next-line sonarjs/function-return-type -- A tree is a recursive union of nodes, lists and scalars.
  node(node: ReactNode): ReactNode {
    if (Array.isArray(node)) {
      return changedItems(node, (item) => this.node(item as ReactNode)) as ReactNode;
    }
    if (!isValidElement(node)) return node;
    const reads = this.#reads.get(node.type);
    if (reads !== undefined) return this.#element(node, reads);
    if (typeof node.type !== 'string' && node.type !== Fragment && node.type !== Suspense) {
      return node;
    }
    const parent = node as ReactElement<{ readonly children?: ReactNode }>;
    const { children } = parent.props;
    const next = this.node(children);
    // Handed as a prop, not as an argument: the list a JSX element holds keeps its own keys.
    return next === children ? node : cloneElement(parent, { children: next });
  }
}

/** `node`, the tree a server part answered, each Client Component's props kept to what it reads. */
export function selectedElements(node: ReactNode, reads: ElementReads): ReactNode {
  return new Walk(reads).node(node);
}
