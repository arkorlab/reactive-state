/** Read-only subscriptions owned by a text display and its independent sibling paragraphs. */
import {
  type Expression,
  type Identifier,
  isBinaryExpression,
  isConditionalExpression,
  isIdentifier,
  isJsxElement,
  isJsxExpression,
  isJsxText,
  isStringLiteral,
  type JsxChild,
  type JsxElement,
  SyntaxKind,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import type { DatabaseExport } from './database-handle.ts';
import { isRenderedChild, literalTagName } from './jsx.ts';
import { unwrapped } from './page-shape.ts';
import { independentColumns, rowFieldInputs } from './row-field-inputs.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';
import type { StateDeclaration } from './statements.ts';

export interface ReadOnlyParagraph {
  readonly element: JsxElement;
  readonly fields: readonly string[];
}

export interface ReadOnlyHeading {
  readonly element: JsxElement;
  readonly state: StateDeclaration;
  readonly paragraphs?: readonly ReadOnlyParagraph[];
}

/** The heading shows one state, optionally with a literal fallback for a falsy value. */
function headingRead(element: JsxElement): Identifier | undefined {
  const children = element.children.filter((child) => isRenderedChild(child));
  const [child] = children;
  if (
    child === undefined ||
    children.length !== 1 ||
    !isJsxExpression(child) ||
    child.dotDotDotToken !== undefined ||
    child.expression === undefined
  )
    return undefined;
  return headingTextValue(child.expression);
}

/** One value displayed as written, with an optional literal fallback. */
export function headingTextValue(expression: Expression): Identifier | undefined {
  const value = unwrapped(expression);
  if (isIdentifier(value)) return value;
  if (
    !isBinaryExpression(value) ||
    value.operatorToken.kind !== SyntaxKind.BarBarToken ||
    !isStringLiteral(unwrapped(value.right))
  )
    return undefined;
  const left = unwrapped(value.left);
  return isIdentifier(left) ? left : undefined;
}

/** A directly displayed value or the condition selecting between two literal labels. */
export function readOnlyTextValue(expression: Expression): Identifier | undefined {
  const value = unwrapped(expression);
  if (isIdentifier(value)) return value;
  if (
    !isConditionalExpression(value) ||
    !isStringLiteral(unwrapped(value.whenTrue)) ||
    !isStringLiteral(unwrapped(value.whenFalse))
  )
    return undefined;
  const condition = unwrapped(value.condition);
  return isIdentifier(condition) ? condition : undefined;
}

/** Each inert text read belongs to this paragraph's group of subscriptions. */
function recordParagraph(
  paragraph: JsxElement,
  sites: Map<Identifier, Set<string>>,
  paragraphs: Map<JsxElement, Set<string>>,
): boolean {
  const fields = new Set<string>();
  const before = sites.size;
  for (const child of paragraph.children) {
    if (isJsxText(child)) continue;
    if (!isJsxExpression(child) || child.dotDotDotToken !== undefined) return false;
    if (child.expression === undefined) continue;
    const read = readOnlyTextValue(child.expression);
    if (read === undefined) return false;
    sites.set(read, fields);
  }
  if (sites.size !== before) paragraphs.set(paragraph, fields);
  return true;
}

/** One unconditional heading or span among paragraphs, with only inert attributes and text. */
function headingAmongParagraphs(
  children: readonly JsxChild[],
  sites: Map<Identifier, Set<string>>,
  paragraphs: Map<JsxElement, Set<string>>,
): JsxElement | undefined {
  let heading: JsxElement | undefined;
  for (const child of children) {
    if (!isRenderedChild(child)) continue;
    if (!isJsxElement(child)) return undefined;
    const tag = literalTagName(child);
    if (tag === 'p') {
      if (!recordParagraph(child, sites, paragraphs)) return undefined;
      continue;
    }
    if (heading !== undefined || tag === undefined || !/^(?:h[1-6]|span)$/u.test(tag))
      return undefined;
    heading = child;
  }
  return paragraphs.size > 0 ? heading : undefined;
}

/** Only the authority's directly declared, read-only subscriptions can change owners here. */
function readOnlyStates(
  component: Component,
  sides: Sides,
): readonly StateDeclaration[] | undefined {
  if (component.states.length < 2 || component.states.length !== sides.evaluated.length)
    return undefined;
  const states: StateDeclaration[] = [];
  for (const [index, state] of component.states.entries()) {
    const entry = sides.evaluated[index];
    if (
      state.kind !== 'state' ||
      state.setter !== undefined ||
      entry?.state !== state ||
      !canBindField(entry) ||
      entry.key !== state.value.text ||
      sides.browser.types.has(state.value.text)
    )
      return undefined;
    states.push(state);
  }
  return states;
}

/** Assign bindings to their displays only when every browser read belongs to one of them. */
function displayOwners(
  states: readonly StateDeclaration[],
  graph: ComponentDependencies,
  sites: Map<Identifier, Set<string>>,
  titleRead: Identifier,
): StateDeclaration | undefined {
  let heading: StateDeclaration | undefined;
  for (const state of states) {
    const reads = graph.readsOf(state.value, 'browser');
    if (reads.size === 0) return undefined;
    if (reads.has(titleRead)) {
      if (reads.size !== 1) return undefined;
      heading = state;
    }
    for (const read of reads) {
      const fields = sites.get(read);
      if (fields === undefined) return undefined;
      sites.delete(read);
      fields.add(state.value.text);
    }
  }
  return sites.size === 0 ? heading : undefined;
}

/** A stable client child can own the heading when its state is read only in that heading. */
export function readOnlyHeading(
  component: Component,
  sides: Sides,
  children: readonly JsxChild[],
  {
    database,
    getGraph,
  }: {
    readonly database: DatabaseExport | undefined;
    readonly getGraph: () => ComponentDependencies;
  },
): ReadOnlyHeading | undefined {
  if (
    sides.slots.length > 0 ||
    sides.sites.length > 0 ||
    component.constants.some((statement) => !sides.dropped.has(statement))
  )
    return undefined;
  const sites = new Map<Identifier, Set<string>>();
  const paragraphs = new Map<JsxElement, Set<string>>();
  const heading = headingAmongParagraphs(children, sites, paragraphs);
  if (heading === undefined) return undefined;
  const read = headingRead(heading);
  if (read === undefined) return undefined;
  const titleFields = new Set<string>();
  sites.set(read, titleFields);
  const states = readOnlyStates(component, sides);
  if (states === undefined) return undefined;
  const state = displayOwners(states, getGraph(), sites, read);
  if (state === undefined) return undefined;
  const selected = { element: heading, state };
  const span = literalTagName(heading) === 'span';
  // A new span owner needs independent field identities, even when just one paragraph has state.
  if (span || paragraphs.size === 2) {
    const columns = rowFieldInputs(component, sides, database);
    if (!independentColumns(columns, [titleFields, ...paragraphs.values()]))
      return span ? undefined : selected;
  }
  if (paragraphs.size > 2) return selected;
  const declared = sides.evaluated.map(({ key }) => key);
  const inputs = [...paragraphs].map(([element, reads]) => {
    const fields = declared.filter((field) => reads.has(field));
    return { element, fields };
  });
  return { ...selected, paragraphs: inputs };
}
