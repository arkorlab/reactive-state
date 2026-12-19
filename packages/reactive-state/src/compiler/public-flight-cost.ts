import {
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxText,
  isStringLiteral,
  type JsxChild,
  type JsxElement,
  type JsxAttributes,
} from 'typescript/ast';

import { jsxAttributeString, jsxTextChild } from './entities.ts';
import type { ControlProp } from './independent-controls.ts';
import { literalAttribute } from './jsx.ts';

/** A normalized production Flight model. Module ids and opaque data depend on the deployment. */
const REFERENCE = '$L1';
const SLOT = '$L2';
const MODEL_NULL = 'null'.length;
const ENCODING = new TextEncoder();
const ARRAY_DELIMITERS = 2;
const WIDEST_NUMBER = -0.0000012345678901234567;

function bytes(value: unknown): number {
  return ENCODING.encode(JSON.stringify(value)).byteLength;
}

/** Flight reserves a leading dollar for its own model references. */
function escaped(value: string): string {
  return value.startsWith('$') ? `$${value}` : value;
}

/** A removed child has no position. A present opaque child costs zero fixed bytes. */
export type ChildCost = number | undefined;

export interface WireOwner {
  readonly children: readonly JsxChild[];
  readonly props: readonly ControlProp[];
}

function frame(props: Record<string, unknown>): number {
  return bytes(['$', REFERENCE, null, props]);
}

/** Repeated instances can share the original props object in Flight. Flattening a string into each
 * reference has unbounded cost. Charge each bounded primitive at its widest JSON spelling.
 */
function projectedFrame(props: readonly ControlProp[]): number {
  const fields: Record<string, boolean | number> = {};
  for (const prop of props) {
    if (prop.type === 'string') return Infinity;
    fields[prop.key] = prop.type === 'boolean' ? false : WIDEST_NUMBER;
  }
  return frame(fields);
}

/** Opaque prop values may be shared between instances. Credit only known field and slot names. */
export function originalWireCost(slots: ReadonlyMap<JsxChild, string>): number {
  const fixed = Object.fromEntries([...slots.values()].map((name) => [name, SLOT]));
  return frame({ part: { props: {}, slots: fixed, states: {} } });
}

function nestedBytes(
  children: readonly JsxChild[],
  replacements: ReadonlyMap<JsxChild, ChildCost>,
): number | undefined {
  let count = 0;
  let total = 0;
  for (const child of children) {
    const size = modelBytes(child, replacements);
    if (size === undefined) continue;
    total += size;
    count += 1;
  }
  if (count === 0) return undefined;
  return count === 1 ? total : total + ARRAY_DELIMITERS + count - 1;
}

function shellProps(attributes: JsxAttributes): Record<string, unknown> | undefined {
  const props: Record<string, unknown> = {};
  for (const attribute of attributes.properties) {
    if (!literalAttribute(attribute) || !isJsxAttribute(attribute) || !isIdentifier(attribute.name))
      return undefined;
    const { initializer } = attribute;
    props[attribute.name.text] =
      initializer !== undefined && isStringLiteral(initializer)
        ? escaped(jsxAttributeString(initializer.text))
        : true;
  }
  return props;
}

/** The server shell must have no residual reads of lexical browser bindings. */
function modelBytes(node: JsxChild, replacements: ReadonlyMap<JsxChild, ChildCost>): ChildCost {
  if (replacements.has(node)) return replacements.get(node);
  if (isJsxText(node)) {
    const value = jsxTextChild(node.text);
    return value === undefined ? undefined : bytes(escaped(value));
  }
  if (isJsxExpression(node)) return node.expression === undefined ? undefined : Infinity;
  // Flight unwraps a fragment to its children prop, which is undefined for an empty fragment.
  if (isJsxFragment(node)) return nestedBytes(node.children, replacements) ?? bytes('$undefined');
  const tag = isJsxElement(node) ? node.openingElement : node;
  if (!isIdentifier(tag.tagName)) return Infinity;
  const props = shellProps(tag.attributes);
  if (props === undefined) return Infinity;
  const children = isJsxElement(node) ? nestedBytes(node.children, replacements) : undefined;
  if (children === undefined) return bytes(['$', tag.tagName.text, null, props]);
  return bytes(['$', tag.tagName.text, null, { ...props, children: null }]) - MODEL_NULL + children;
}

/** What a reference to a client costs, handed `fields`: an opaque value credited as written. */
export function referenceCost(fields: Readonly<Record<string, unknown>>): number {
  return frame({ ...fields });
}

/**
 * What a reference to a client costs, handed `props` one by one, each at its widest spelling — a
 * string, an opaque value, credited as written — and the states map beside them where `states`.
 */
export function scalarsCost(props: readonly ControlProp[], states: boolean): number {
  const fields: Record<string, unknown> = {};
  for (const prop of props) {
    if (prop.type === 'string') fields[prop.key] = '';
    else fields[prop.key] = prop.type === 'boolean' ? false : WIDEST_NUMBER;
  }
  return frame(states ? { ...fields, states: {} } : fields);
}

/** What the markup of `root` costs, each node of `replacements` what it maps to. */
export function markupCost(root: JsxChild, replacements: ReadonlyMap<JsxChild, ChildCost>): number {
  return modelBytes(root, replacements) ?? 0;
}

/** What a reference to a fixed slot costs where the view renders it. */
export const SLOT_COST = bytes(SLOT);

/** What an empty child costs, one the view writes to keep a slot's place (`padded`). */
export const PADDING_COST = bytes('') + 1;

/** The slots of a part, by name, each a reference, as a reference's part holds them. */
export function slotReferences(names: readonly string[]): Readonly<Record<string, string>> {
  return Object.fromEntries(names.map((name) => [name, SLOT]));
}

// The production probe uses a six-byte module id and two named exports. Unlike default, each
// distinct export adds an import row even when both elements reference the same client module.
const FIRST_NAMED_IMPORT = 'FirstControl'.length - 'default'.length;
const EXTRA_IMPORT = '1:I["000000",[],"SecondControl"]\n'.length;

/** What the import rows of a view that renders `units` references of one module cost. */
export function importsCost(units: number): number {
  return units === 1 ? 0 : FIRST_NAMED_IMPORT + EXTRA_IMPORT * (units - 1);
}

export function viewWireCost(
  root: JsxElement,
  owners: readonly WireOwner[],
  slots: ReadonlyMap<JsxChild, string>,
): number {
  const replacements = new Map<JsxChild, ChildCost>();
  for (const slot of slots.keys()) replacements.set(slot, bytes(SLOT));
  for (const owner of owners) {
    const [first] = owner.children;
    if (first === undefined) return Infinity;
    for (const child of owner.children) replacements.set(child, undefined);
    replacements.set(first, projectedFrame(owner.props));
  }
  const imports = owners.length === 1 ? 0 : FIRST_NAMED_IMPORT + EXTRA_IMPORT * (owners.length - 1);
  return markupCost(root, replacements) + imports;
}
