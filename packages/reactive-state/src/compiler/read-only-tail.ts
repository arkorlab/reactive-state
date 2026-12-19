/** A trailing display of independent read-only values inside the original list item client. */
import {
  type Expression,
  type Identifier,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxText,
  isNumericLiteral,
  isStringLiteral,
  type JsxChild,
  type JsxElement,
  type JsxFragment,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import type { DatabaseExport } from './database-handle.ts';
import { scalarClientProp } from './independent-controls.ts';
import { isRenderedChild } from './jsx.ts';
import { unwrapped } from './page-shape.ts';
import { headingTextValue, readOnlyTextValue } from './read-only-heading.ts';
import { rowFieldInputs } from './row-field-inputs.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';
import { unusedName } from './splice.ts';

export interface ReadOnlyTail {
  readonly name: string;
  readonly root: JsxElement;
  readonly prefix: JsxElement;
  readonly start: number;
  readonly end: number;
  readonly fields: readonly string[];
  /** Subscriptions moved into the summary, in the original hook order. */
  readonly subscriptions?: readonly string[];
}

/** All attribute expressions, including a link's href, stay on the original element in the owner. */
function hasDisplayAttributes(element: JsxElement, link: boolean): boolean {
  return element.openingElement.attributes.properties.every((attribute) => {
    if (!isJsxAttribute(attribute) || !isIdentifier(attribute.name)) return false;
    const name = attribute.name.text;
    return (
      (link && name === 'href') ||
      name === 'className' ||
      name === 'id' ||
      name === 'title' ||
      name === 'role' ||
      name.startsWith('aria-') ||
      name.startsWith('data-')
    );
  });
}

/** The leading element renders unconditionally and retains its original children and props. */
function displayPrefix(child: JsxChild): child is JsxElement {
  if (!isJsxElement(child)) return false;
  const { tagName, typeArguments } = child.openingElement;
  if (typeArguments !== undefined || !isIdentifier(tagName)) return false;
  const tag = tagName.text;
  return (
    (tag === 'a' || tag === 'span' || /^[A-Z]/u.test(tag)) &&
    hasDisplayAttributes(child, true) &&
    child.children.every((item) => isJsxText(item) || isJsxExpression(item))
  );
}

function readOnlyOwner(component: Component, sides: Sides): boolean {
  return (
    sides.slots.length === 0 &&
    sides.sites.length === 0 &&
    component.constants.every((statement) => sides.dropped.has(statement)) &&
    component.states.length === sides.evaluated.length &&
    component.states.every((state, index) => {
      const entry = sides.evaluated[index];
      return (
        state.kind === 'state' &&
        state.setter === undefined &&
        entry?.state === state &&
        canBindField(entry) &&
        entry.key === state.value.text
      );
    })
  );
}

/** A literal or a single scalar read whose spelling can be moved unchanged into the child. */
function tailFields(
  children: readonly JsxChild[],
  component: Component,
  sides: Sides,
): readonly string[] | undefined {
  const reads = new Set<Identifier>();
  const fields = new Set<string>();
  for (const child of children) {
    if (isJsxText(child)) continue;
    if (!isJsxExpression(child) || child.dotDotDotToken !== undefined) return undefined;
    const value = child.expression;
    if (value === undefined || isStringLiteral(unwrapped(value))) continue;
    const read = readOnlyTextValue(value);
    if (read === undefined || component.names.get(read.text)?.kind !== 'state') return undefined;
    reads.add(read);
    fields.add(read.text);
  }
  if (fields.size < 2) return undefined;
  for (const field of fields) {
    const uses = sides.browser.values.get(field);
    if (sides.browser.types.has(field) || uses?.some((use) => !reads.has(use)) !== false)
      return undefined;
  }
  return [...fields];
}

/** Reserve source names, including ambient globals in the retained markup and its types. */
export function privateClientName(component: Component, base: string): string | undefined {
  const taken = new Set(component.declared);
  const collect = (node: Node): void => {
    if (isIdentifier(node)) taken.add(node.text);
    else node.forEachChild(collect);
  };
  collect(component.declaration);
  // A direct eval can observe module bindings even when its argument never spells the name here.
  return taken.has('eval') ? undefined : unusedName(base, (name) => taken.has(name));
}

/** A retained host may skip its render only when every expression is an inert scalar read. */
function inertPrefix(
  component: Component,
  root: JsxElement,
  prefix: JsxElement,
  columns: ReadonlyMap<string, string>,
): boolean {
  const tag = prefix.openingElement.tagName;
  if (!isIdentifier(tag) || (tag.text !== 'span' && tag.text !== 'a')) return false;
  const scalarRead = (read: Identifier): boolean => {
    if (columns.has(read.text)) return true;
    const binding = component.names.get(read.text);
    return binding?.kind === 'prop' && scalarClientProp(component, binding.prop) !== undefined;
  };
  const inert = (expression: Expression, text: boolean): boolean => {
    const value = unwrapped(expression);
    if (
      isStringLiteral(value) ||
      isNumericLiteral(value) ||
      value.kind === SyntaxKind.TrueKeyword ||
      value.kind === SyntaxKind.FalseKeyword
    )
      return true;
    if (isIdentifier(value)) return scalarRead(value);
    const read = text ? headingTextValue(value) : undefined;
    return read !== undefined && scalarRead(read);
  };
  const attributes = (element: JsxElement): boolean => {
    return element.openingElement.attributes.properties.every((attribute) => {
      if (!isJsxAttribute(attribute) || !isIdentifier(attribute.name)) return false;
      const value = attribute.initializer;
      if (attribute.name.text === 'href') {
        if (value === undefined || tag.text !== 'a') return false;
        return (
          isStringLiteral(value) ||
          (isJsxExpression(value) &&
            value.dotDotDotToken === undefined &&
            value.expression !== undefined &&
            isStringLiteral(unwrapped(value.expression)))
        );
      }
      return (
        value === undefined ||
        isStringLiteral(value) ||
        (isJsxExpression(value) &&
          value.dotDotDotToken === undefined &&
          value.expression !== undefined &&
          inert(value.expression, false))
      );
    });
  };
  if (
    tag.text === 'a' &&
    !prefix.openingElement.attributes.properties.some((attribute) => {
      return (
        isJsxAttribute(attribute) && isIdentifier(attribute.name) && attribute.name.text === 'href'
      );
    })
  )
    return false;
  return (
    attributes(root) &&
    attributes(prefix) &&
    prefix.children.every((child) => {
      return (
        isJsxText(child) ||
        (isJsxExpression(child) &&
          child.dotDotDotToken === undefined &&
          (child.expression === undefined || inert(child.expression, true)))
      );
    })
  );
}

/** Extend a retained prefix to include every alias of a column it reads. */
function independentSuffix(columns: ReadonlyMap<string, string>, retained: number): number {
  // rowFieldInputs records one column per subscription, in declaration order.
  const ordered = [...columns.values()];
  const ends = new Map<string, number>();
  for (const [index, column] of ordered.entries()) {
    if (Object.hasOwn(Object.prototype, column)) return ordered.length;
    ends.set(column, index + 1);
  }
  let first = retained;
  for (const [index, column] of ordered.entries()) {
    if (index === first) break;
    // A newly retained alias can bring another column into the prefix.
    first = Math.max(first, ends.get(column) ?? first);
  }
  return first;
}

/** The summary can own the longest trailing run of independent subscriptions used only by its text. */
export function subscribeReadOnlyTail(
  component: Component,
  sides: Sides,
  tail: ReadOnlyTail,
  {
    database,
    getGraph,
  }: {
    readonly database: DatabaseExport | undefined;
    readonly getGraph: () => ComponentDependencies;
  },
): ReadOnlyTail {
  const { root, prefix, fields } = tail;
  if (sides.evaluated.length === fields.length) return tail;
  const summary = new Set(fields);
  const columns = rowFieldInputs(component, sides, database);
  if (columns === undefined || !inertPrefix(component, root, prefix, columns)) return tail;
  // The retained markup includes the row's own attributes as well as its leading element.
  const graph = getGraph();
  const parent = graph.dependenciesOf([root.openingElement, prefix], 'browser');
  const retained = sides.evaluated.findLastIndex(({ key, state }) => {
    if (!summary.has(key) || state.kind !== 'state' || parent.has(state.value)) return true;
    const reads = graph.readsOf(state.value);
    return (
      reads.size === 0 || [...reads].some((read) => read.pos < tail.start || read.end > tail.end)
    );
  });
  const first = independentSuffix(columns, retained + 1);
  if (first === sides.evaluated.length) return tail;
  return { ...tail, subscriptions: sides.evaluated.slice(first).map(({ key }) => key) };
}

/** The trailing read-only text of a whole-root list item and the fields it displays. */
export function readOnlyTail(
  component: Component,
  sides: Sides,
  root: JsxElement | JsxFragment,
): ReadOnlyTail | undefined {
  if (!isJsxElement(root)) return undefined;
  const { tagName, typeArguments } = root.openingElement;
  if (
    typeArguments !== undefined ||
    !isIdentifier(tagName) ||
    tagName.text !== 'li' ||
    !hasDisplayAttributes(root, false) ||
    !readOnlyOwner(component, sides)
  )
    return undefined;
  const [prefix, ...tail] = root.children.filter((child) => isRenderedChild(child));
  const first = tail[0];
  const last = tail.at(-1);
  if (prefix === undefined || first === undefined || last === undefined || !displayPrefix(prefix))
    return undefined;
  const fields = tailFields(tail, component, sides);
  if (fields === undefined) return undefined;
  const name = privateClientName(component, 'ReadOnlySummary');
  if (name === undefined) return undefined;
  return { root, prefix, start: first.pos, end: last.end, fields, name };
}
