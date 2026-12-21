import {
  isBinaryExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isJsxText,
  isStringLiteral,
  type JsxChild,
  type JsxElement,
  type JsxExpression,
  type JsxFragment,
  type JsxSelfClosingElement,
  type Node,
  type ReturnStatement,
  SyntaxKind,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import { type ControlledFields, controlledFields } from './controlled-fields.ts';
import type { DatabaseExport } from './database-handle.ts';
import { type EditorFields, editorFields } from './editor-fields.ts';
import { jsxAttributeString, jsxTextChild } from './entities.ts';
import type { FieldFormRegion } from './field-form-region.ts';
import { type FilteredList, filteredList } from './filtered-list.ts';
import { stateOnlyOwner } from './fixed-slot-owner.ts';
import {
  type ControlProp,
  independentControls,
  type IndependentControls,
} from './independent-controls.ts';
import {
  readsNamedBinding,
  retainsProps,
  textPropCandidates,
  type TextProp,
  withViewText,
} from './jsx-text-props.ts';
import { isRenderedChild, isStructuralHost, literalTagName } from './jsx.ts';
import { type LocalDisclosure, localDisclosure } from './local-disclosure.ts';
import { contains } from './node-ranges.ts';
import { unwrapped } from './page-shape.ts';
import type { RetainedClientProps } from './project-client-input.ts';
import { readOnce } from './read-once.ts';
import { type ReadOnlyHeading, readOnlyHeading } from './read-only-heading.ts';
import { type ReadOnlyTail, readOnlyTail } from './read-only-tail.ts';
import type { Sides } from './sides.ts';
import type { Slot } from './slots.ts';

type Element = JsxElement | JsxSelfClosingElement;
type Markup = Element | JsxFragment;

interface BoundaryContext {
  readonly database: DatabaseExport | undefined;
  readonly getGraph: () => ComponentDependencies;
}

type ClientMarkup =
  | { readonly kind: 'element'; readonly element: Element }
  | { readonly kind: 'siblings'; readonly children: readonly JsxChild[] };

/** The JSX kept in one Client Component and all slots placed by the server view, where it has any. */
export type ClientSubtree = ClientMarkup & {
  readonly slots?: readonly { readonly child: JsxChild; readonly name: string }[];
  /** Empty child positions preserving the adjacent slot's original React useId path. */
  readonly emptySiblings?: number;
  readonly textProps?: readonly TextProp[];
  readonly disclosure?: LocalDisclosure;
  readonly heading?: ReadOnlyHeading;
  readonly filteredList?: FilteredList;
  readonly fieldForm?: FieldFormRegion;
  /** A narrower input when the extracted client can render without its authority part. */
  readonly input?: 'states' | 'none' | 'props-and-states' | ControlProp;
  readonly projection?: RetainedClientProps;
};

export type { IndependentControl, IndependentControls } from './independent-controls.ts';
export type ViewExtraction = ClientSubtree | IndependentControls;
export type PrivateFields = ControlledFields | EditorFields;
export type ClientExtraction = ViewExtraction | PrivateFields;

/** A private child whose parent still renders its entire original root. */
export type PrivateClient =
  | { readonly kind: 'private'; readonly heading: ReadOnlyHeading; readonly tail?: never }
  | { readonly kind: 'private'; readonly tail: ReadOnlyTail; readonly heading?: never };

const EMPTY = { kind: 'empty' } as const;
const STATIC = { kind: 'static' } as const;
const FRAGMENT = { kind: 'fragment' } as const;
const GUARD = { kind: 'guard' } as const;
const EXPRESSION = { kind: 'expression' } as const;
type Selection = ClientMarkup | typeof EMPTY | typeof STATIC | typeof FRAGMENT;
type ChildSelection = Selection | typeof GUARD | typeof EXPRESSION;

/** Whether this host can move above the hook owner with its attributes as written. */
export function literalHost(node: Element): boolean {
  const tag = literalTagName(node);
  return tag !== undefined && isStructuralHost(tag);
}

/** An identifier guarding an element can stay verbatim beside an unconditional client child. */
function expressionSelection(child: JsxExpression): ChildSelection {
  if (child.dotDotDotToken !== undefined) return EXPRESSION;
  if (child.expression === undefined) return EMPTY;
  const value = unwrapped(child.expression);
  if (
    !isBinaryExpression(value) ||
    value.operatorToken.kind !== SyntaxKind.AmpersandAmpersandToken ||
    !isIdentifier(unwrapped(value.left))
  ) {
    return EXPRESSION;
  }
  const shown = unwrapped(value.right);
  return isJsxElement(shown) || isJsxSelfClosingElement(shown) ? GUARD : EXPRESSION;
}

/** A child's browser work, static content, or an expression that keeps its enclosing element. */
function childSelection(
  child: JsxChild,
  text?: ReadonlySet<Node>,
  slots?: ReadonlyMap<JsxChild, string>,
): ChildSelection {
  if (slots?.has(child) === true) return STATIC;
  if (isJsxText(child)) return (jsxTextChild(child.text) ?? '').trim() === '' ? EMPTY : STATIC;
  if (isJsxExpression(child)) {
    return child.expression !== undefined && text?.has(child.expression) === true
      ? STATIC
      : expressionSelection(child);
  }
  return keptSubtree(child, text, slots);
}

function needsClient(kept: ChildSelection): boolean {
  return kept !== EMPTY && kept !== STATIC;
}

type ControlBranch = 'controls' | 'static' | 'empty';

/** Each pair of branches containing controls needs a rendered sibling between them at this level. */
function controlBranch(node: JsxChild, leaves: Element[]): ControlBranch | undefined {
  if (isJsxText(node)) return childSelection(node) === STATIC ? 'static' : 'empty';
  if (isJsxExpression(node)) {
    return node.expression === undefined && node.dotDotDotToken === undefined ? 'empty' : undefined;
  }
  if (!isJsxFragment(node) && !literalHost(node)) {
    leaves.push(node);
    return 'controls';
  }
  if (isJsxSelfClosingElement(node)) return 'static';
  return controlChildren(node, leaves);
}

function controlChildren(
  node: JsxElement | JsxFragment,
  leaves: Element[],
): ControlBranch | undefined {
  let result: ControlBranch = isJsxFragment(node) ? 'empty' : 'static';
  let needsSeparator = false;
  for (const child of node.children) {
    const branch = controlBranch(child, leaves);
    if (branch === undefined || (needsSeparator && branch === 'controls')) return undefined;
    if (branch === 'empty') continue;
    needsSeparator = branch === 'controls';
    if (branch === 'controls' || result === 'empty') result = branch;
  }
  return result;
}

function separateControls(root: JsxElement | JsxFragment): readonly Element[] | undefined {
  const leaves: Element[] = [];
  return controlBranch(root, leaves) === 'controls' && leaves.length >= 2 ? leaves : undefined;
}

/** The smallest unconditional element or sibling range containing all the browser work. */
function keptSubtree(
  node: Markup,
  text?: ReadonlySet<Node>,
  slots?: ReadonlyMap<JsxChild, string>,
  liftRootWrapper?: boolean,
): Selection {
  const whole: Selection = isJsxFragment(node) ? FRAGMENT : { kind: 'element', element: node };
  if (!isJsxFragment(node) && !literalHost(node)) return whole;
  if (isJsxSelfClosingElement(node)) return STATIC;
  const selections = node.children.map((child) => childSelection(child, text, slots));
  if (selections.includes(EXPRESSION)) return whole;
  const first = selections.findIndex((kept) => needsClient(kept));
  if (first === -1) {
    return isJsxFragment(node) && !selections.includes(STATIC) ? EMPTY : STATIC;
  }
  const last = selections.findLastIndex((kept) => needsClient(kept));
  if (first === last) {
    const kept = selections[first];
    return kept?.kind === 'element' || kept?.kind === 'siblings' || kept?.kind === 'fragment'
      ? kept
      : whole;
  }
  const outside = selections.some(
    (kept, index) => kept === STATIC && (index < first || index > last),
  );
  const unconditional = node.children.some((child, index) => {
    return (
      (isJsxElement(child) || isJsxSelfClosingElement(child)) &&
      needsClient(selections[index] ?? EMPTY)
    );
  });
  const wrapsSiblings =
    outside || (liftRootWrapper === true && wrapsClientChildren(node, selections));
  return wrapsSiblings && unconditional
    ? { kind: 'siblings', children: node.children.slice(first, last + 1) }
    : whole;
}

/** A styled-jsx block scopes markup across the original function, including its static ancestors. */
function hasScopedStyle(node: Node): boolean {
  if (
    (isJsxOpeningElement(node) || isJsxSelfClosingElement(node)) &&
    isIdentifier(node.tagName) &&
    node.tagName.text === 'style' &&
    node.attributes.properties.some(
      (attribute) =>
        isJsxAttribute(attribute) && isIdentifier(attribute.name) && attribute.name.text === 'jsx',
    )
  ) {
    return true;
  }
  return node.forEachChild((child) => hasScopedStyle(child) || undefined) === true;
}

/** `hasScopedStyle`, of each declaration once. */
const scopesStyle = readOnce(hasScopedStyle);

/** The complete direct JSX child a slot supplies; an expression in braces includes its braces. */
export function slotChild({ unit }: Slot): JsxChild | undefined {
  const parent = unit.parent;
  if (
    isJsxExpression(parent) &&
    parent.dotDotDotToken === undefined &&
    parent.expression === unit
  ) {
    return parent;
  }
  return isJsxElement(unit) || isJsxSelfClosingElement(unit) || isJsxFragment(unit)
    ? unit
    : undefined;
}

const NO_SLOTS: ReadonlyMap<JsxChild, string> = new Map();

/** A fixed slot can occupy a whole child of the root or a child of one literal host below it. */
function rootSlots(
  root: Markup,
  slots: readonly Slot[],
): ReadonlyMap<JsxChild, string> | undefined {
  if (slots.length === 0) return NO_SLOTS;
  const fixed = new Map<JsxChild, string>();
  for (const slot of slots) {
    const child = slotChild(slot);
    if (child === undefined) return undefined;
    const { parent } = child;
    if (
      parent !== root &&
      !(parent.parent === root && isJsxElement(parent) && literalHost(parent))
    ) {
      return undefined;
    }
    fixed.set(child, slot.name);
  }
  return fixed;
}

/** Move slots together only when the client span leaves each outside it. */
function withSlots(
  kept: ClientMarkup,
  fixed: ReadonlyMap<JsxChild, string>,
): ClientSubtree | undefined {
  if (fixed.size === 0) return kept;
  const children = kept.kind === 'element' ? [kept.element] : kept.children;
  const first = children[0];
  const last = children.at(-1);
  if (first === undefined || last === undefined) return undefined;
  for (const slot of fixed.keys()) {
    if (first.pos <= slot.pos && slot.end <= last.end) return undefined;
  }
  return { ...kept, slots: Array.from(fixed, ([child, name]) => ({ child, name })) };
}

/** A single button may take its one native scalar input, or no input for a literal local hook. */
export function buttonInput(
  component: Component,
  sides: Sides,
  subtree: ClientSubtree,
  getGraph: BoundaryContext['getGraph'],
): 'none' | ControlProp | undefined {
  if (
    subtree.kind !== 'element' ||
    component.states.some((state) => state.kind !== 'state' || !sides.local.has(state)) ||
    (subtree.slots?.length ?? 0) !== sides.slots.length ||
    readsNamedBinding(component.declaration, ['arguments', 'eval', 'part'])
  )
    return undefined;
  const owner = independentControls(component, [subtree.element], sides.browser, {
    getGraph,
    moved: subtree.textProps,
  })?.controls[0];
  if (owner === undefined || owner.props.length > 1) return undefined;
  return owner.props[0] ?? 'none';
}

/** The client input for the selected JSX after the view's text and fixed slots are known. */
function clientOwner(
  kept: ClientSubtree | undefined,
  component: Component,
  sides: Sides,
  getGraph: BoundaryContext['getGraph'],
): ClientSubtree | undefined {
  if (kept === undefined) return undefined;
  const input = buttonInput(component, sides, kept, getGraph);
  if (kept.slots !== undefined) {
    const children = kept.kind === 'element' ? [kept.element] : kept.children;
    if (!stateOnlyOwner(component, sides, children, typeof input === 'object')) return undefined;
  }
  return input === undefined ? kept : { ...kept, input };
}

/** A literal root whose client children are separated only by unrendered trivia. */
function wrapsClientChildren(root: Markup, selections: readonly ChildSelection[]): boolean {
  if (!isJsxElement(root)) return false;
  const attributed = root.openingElement.attributes.properties.some((attribute) => {
    return (
      isJsxAttribute(attribute) &&
      attribute.initializer !== undefined &&
      isStringLiteral(attribute.initializer) &&
      jsxAttributeString(attribute.initializer.text).trim() !== ''
    );
  });
  return (
    attributed &&
    root.children.every((child, index) => {
      if (isJsxText(child)) return jsxTextChild(child.text) === undefined;
      if (isJsxExpression(child)) return selections[index] === EMPTY;
      return !isJsxFragment(child) && needsClient(selections[index] ?? EMPTY);
    })
  );
}

/** The synchronous view can surround the unchanged site owner with literal markup. */
function siteOwner(root: JsxElement | JsxFragment, sides: Sides): ClientSubtree | undefined {
  if (!isJsxElement(root) || !literalHost(root)) return undefined;
  const selections = root.children.map((child) => childSelection(child));
  const first = selections.findIndex((kept) => needsClient(kept));
  const last = selections.findLastIndex((kept) => needsClient(kept));
  if (first !== last) {
    return wrapsClientChildren(root, selections)
      ? { kind: 'siblings', children: root.children.slice(first, last + 1) }
      : undefined;
  }
  const element = root.children[first];
  if (element === undefined || !isJsxElement(element) || !literalHost(element)) return undefined;
  // At least one literal edge element must render. Between elements only JSX trivia can move.
  if (
    !selections.includes(STATIC) ||
    !root.children.every((child) =>
      isJsxText(child) ? jsxTextChild(child.text) === undefined : !isJsxFragment(child),
    )
  )
    return undefined;
  // Keep each complete rewrite (including a keyed site's map) inside the client's original host.
  const slotsInside = sides.slots.every((slot) => contains(element, slot.unit));
  const sitesInside = sides.sites.every((site) => {
    return (
      contains(element, site.element) &&
      (site.list === undefined || contains(element, site.list.call))
    );
  });
  return slotsInside && sitesInside ? { kind: 'element', element } : undefined;
}

/** The returned JSX when moving its boundary preserves scoped styles and compiler directives. */
export function returnedMarkup(component: Component): JsxElement | JsxFragment | undefined {
  return movableMarkup(component, component.render?.exits[0]);
}

/** Check a single exit before using its JSX in a view. */
export function movableMarkup(
  component: Component,
  returned: ReturnStatement | undefined,
): JsxElement | JsxFragment | undefined {
  const { sourceFile } = component;
  if (returned?.expression === undefined) return undefined;
  const root = unwrapped(returned.expression);
  if (!isJsxElement(root) && !isJsxFragment(root)) return undefined;
  // A directive can apply across the cut, including one on the line just before the return.
  if (
    /@ts-(?:expect-error|ignore)/u.test(returned.getFullText(sourceFile)) ||
    scopesStyle(component.declaration)
  ) {
    return undefined;
  }
  return root;
}

// Each additional owner leaves an empty string in the Flight children array. Four controls
// still save bytes for the longest structural hosts, article and section.
const MAX_SLOT_CONTROLS = 4;

/** One client span must preserve all of its JSX trivia and leave the fixed slot outside it. */
function besideSlot(
  root: JsxElement,
  branch: JsxChild,
  component: Component,
  sides: Sides,
): ClientMarkup | undefined {
  const peers = root.children.filter((item) => item !== branch && isRenderedChild(item));
  if (peers.length > MAX_SLOT_CONTROLS) return undefined;
  const elements = peers.filter((item) => isJsxElement(item) || isJsxSelfClosingElement(item));
  const [first] = elements;
  const last = elements.at(-1);
  if (
    first === undefined ||
    last === undefined ||
    elements.length !== peers.length ||
    (first.end <= branch.pos && branch.end <= last.pos) ||
    !stateOnlyOwner(component, sides, elements, false)
  )
    return undefined;
  if (first === last) return { kind: 'element', element: first };
  return {
    kind: 'siblings',
    children: root.children.slice(root.children.indexOf(first), root.children.indexOf(last) + 1),
  };
}

/** Place one fixed slot beside its local owners under the original, attribute-free host.
 * Flight puts the calling key on that host. A fragment root could add a keyed wrapper row.
 */
export function fragmentSlotBoundary(
  component: Component,
  sides: Sides,
): ClientSubtree | undefined {
  const [slot] = sides.slots;
  if (slot === undefined || sides.sites.length > 0 || sides.slots.length !== 1) return undefined;
  const root = returnedMarkup(component);
  if (
    root === undefined ||
    !isJsxElement(root) ||
    root.openingElement.attributes.properties.length > 0 ||
    !literalHost(root)
  )
    return undefined;
  const child = slotChild(slot);
  if (child === undefined) return undefined;
  let branch = child;
  while (branch.parent !== root) {
    const only = branch;
    const parent = only.parent;
    if (
      !isJsxFragment(parent) ||
      parent.children.some((item) => item !== only && isRenderedChild(item))
    )
      return undefined;
    branch = parent;
  }
  const kept = besideSlot(root, branch, component, sides);
  return kept === undefined ? undefined : { ...kept, slots: [{ child, name: slot.name }] };
}

/**
 * Whether each of the component's states is a `useState`-like one the browser starts itself, as
 * independent controls' are.
 */
export function browserStatesOnly(component: Component, sides: Sides): boolean {
  return component.states.every((state) => state.kind === 'state' && sides.local.has(state));
}

/** What the generated Client Component returns when literal JSX can render around it. */
export function clientSubtree(
  component: Component,
  sides: Sides,
  context: BoundaryContext,
): ClientExtraction | PrivateClient | undefined {
  const root = returnedMarkup(component);
  if (root === undefined) return undefined;
  if (sides.sites.length > 0) return siteOwner(root, sides);
  const fixed = rootSlots(root, sides.slots);
  if (fixed === undefined) return undefined;
  if (fixed.size === 0 && browserStatesOnly(component, sides)) {
    const elements = separateControls(root);
    if (elements !== undefined) {
      const split = independentControls(component, elements, sides.browser, {
        getGraph: context.getGraph,
      });
      if (split !== undefined) return split;
    }
  }
  const select = (props?: readonly TextProp[]): ClientSubtree | undefined => {
    const text = props === undefined ? undefined : new Set(props.flatMap((prop) => prop.reads));
    const liftRootWrapper = text === undefined && fixed.size === 0;
    const kept = keptSubtree(root, text, fixed, liftRootWrapper);
    if (
      (kept.kind !== 'element' && kept.kind !== 'siblings') ||
      (kept.kind === 'element' && kept.element.pos === root.pos && kept.element.end === root.end)
    ) {
      return undefined;
    }
    const subtree = withSlots(kept, fixed);
    return clientOwner(
      props === undefined ? subtree : withViewText(subtree, props),
      component,
      sides,
      context.getGraph,
    );
  };
  const candidates = textPropCandidates(component, sides, root);
  if (candidates.length > 0) {
    const projected = select(candidates);
    if (projected !== undefined) return withLocalComponent(projected, component, sides, context);
  }
  // If all the potential browser work was prop text, retain the original client cut.
  const kept = withLocalComponent(select(), component, sides, context);
  if (kept !== undefined || fixed.size > 0) return kept;
  return (
    privateChild(component, sides, root, context) ??
    (isJsxElement(root)
      ? (controlledFields(root, component, sides) ??
        editorFields(root, component, sides, candidates))
      : undefined)
  );
}

/** Preserve the complete root and the public client input for a client-only split. */
function privateChild(
  component: Component,
  sides: Sides,
  root: JsxElement | JsxFragment,
  context: BoundaryContext,
): PrivateClient | undefined {
  const tag = isJsxElement(root) ? literalTagName(root) : undefined;
  if (
    (tag === 'div' || tag === 'section' || isJsxFragment(root)) &&
    !retainsProps(component, sides, [])
  ) {
    const heading = readOnlyHeading(component, sides, root.children, context);
    if (heading !== undefined) return { kind: 'private', heading };
  }
  const tail = readOnlyTail(component, sides, root);
  return tail === undefined ? undefined : { kind: 'private', tail };
}

function withLocalComponent(
  kept: ClientSubtree | undefined,
  component: Component,
  sides: Sides,
  context: BoundaryContext,
): ClientSubtree | undefined {
  if (kept?.kind !== 'siblings') return kept;
  const disclosure = localDisclosure(component, sides, kept);
  if (disclosure !== undefined) return { ...kept, disclosure };
  const moved = kept.textProps?.filter((prop) => prop.viewOnly) ?? [];
  if (retainsProps(component, sides, moved)) return kept;
  if (kept.textProps === undefined) {
    const list = filteredList(component, sides, kept.children);
    if (list !== undefined) return { ...kept, filteredList: list };
  }
  const heading = readOnlyHeading(component, sides, kept.children, context);
  return heading === undefined ? kept : { ...kept, heading };
}
