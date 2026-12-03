import {
  type ArrayLiteralExpression,
  type BindingElement,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyAssignment,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { argumentArrayExposed } from './framed-array-exposure.ts';
import { frameDeclarationOf, type FrameBinding } from './framed-bindings.ts';
import { constantInitializer } from './framed-native-calls.ts';
import { canonicalArrayIndex } from './middleware-array-selector-guards.ts';
import { memberName } from './write-member-names.ts';

/**
 * What a rest element copies of a written collection, as `middleware-shared-writes.ts` reads it: a
 * shell of its own, holding the values the collection's members hold — but those its pattern takes
 * beside the rest (`const { decision: taken, ...copy } = holder`).
 */

/** The rest element `name` is bound by itself, where it is one: `copy` of `{ ...copy }`. */
export function restElementOf(name: Identifier): BindingElement | undefined {
  const element = name.parent;
  return isBindingElement(element) && element.dotDotDotToken !== undefined ? element : undefined;
}

type RestKeyMode = 'exact' | 'possible';

/** Exact reads require a retained key. Possible reads discard only a definite exclusion. */
export function restSourceKey(
  rest: BindingElement,
  key: string,
  mode: RestKeyMode = 'exact',
): string | undefined {
  const pattern = rest.parent;
  if (isArrayBindingPattern(pattern)) {
    const index = Number(key);
    return Number.isSafeInteger(index) && index >= 0 && String(index) === key
      ? String(index + pattern.elements.indexOf(rest))
      : undefined;
  }
  if (!isObjectBindingPattern(pattern)) return undefined;
  const excluded = pattern.elements.some((element) => {
    if (element === rest) return false;
    const taken = takenKey(element);
    return taken === key || (taken === undefined && mode === 'exact');
  });
  return excluded ? undefined : key;
}

/** A rest selection translates each enclosing array tail before reading the original literal. */
export function restSourceSelection(
  rest: BindingElement,
  selected: readonly string[],
  mode: RestKeyMode = 'exact',
): { readonly keys: readonly string[]; readonly arrayStart: number } | undefined {
  const keys = [...selected];
  let arrayStart = 0;
  let element = rest;
  for (;;) {
    const pattern = element.parent;
    if (element.dotDotDotToken === undefined) {
      const key = bindingElementKey(element);
      if (key === undefined) return undefined;
      keys.unshift(key);
    } else if (keys[0] !== undefined) {
      const key = restSourceKey(element, keys[0], mode);
      if (key === undefined) return undefined;
      keys[0] = key;
    } else if (isArrayBindingPattern(pattern)) {
      arrayStart += pattern.elements.indexOf(element);
    }
    const owner = pattern.parent;
    if (!isBindingElement(owner)) return { keys, arrayStart };
    element = owner;
  }
}

/** An ordinary binding element selects its array position or written object key. */
function bindingElementKey(element: BindingElement): string | undefined {
  const pattern = element.parent;
  return isArrayBindingPattern(pattern)
    ? String(pattern.elements.indexOf(element))
    : takenKey(element);
}

const FIXED_REST_ARRAYS = new WeakMap<BindingElement, WeakMap<Expression, boolean>>();

/** An array's written positions are usable at a fresh literal or an unexposed const capture. */
export function fixedRestArray(
  array: ArrayLiteralExpression,
  rest: BindingElement,
  source: Expression = array,
): boolean {
  let captures = FIXED_REST_ARRAYS.get(rest);
  if (captures === undefined) {
    captures = new WeakMap();
    FIXED_REST_ARRAYS.set(rest, captures);
  }
  const known = captures.get(source);
  if (known !== undefined) return known;
  const fixed = fixedArrayAtCapture(array, rest, source);
  captures.set(source, fixed);
  return fixed;
}

function fixedArrayAtCapture(
  array: ArrayLiteralExpression,
  rest: BindingElement,
  source: Expression,
): boolean {
  const capture = restInitializer(rest);
  if (capture === undefined) return false;
  const root = stableLiteralRoot(capture, rest);
  if (root === undefined) return false;
  if (inlineLiteralAt(array, root)) return true;
  if (source === array || !inlineLiteralAt(source, root)) return false;
  const spread = stableLiteralRoot(source, rest);
  return spread !== undefined && inlineLiteralAt(array, spread);
}

/** A whole const chain is valid only until a use can expose it before this capture. */
function stableLiteralRoot(
  source: Expression,
  rest: BindingElement,
  capture = source,
): Expression | undefined {
  const aliases = new Set<FrameBinding>();
  const selected = unwrapped(source);
  let root = selected;
  while (isIdentifier(root)) {
    const binding = frameDeclarationOf(root);
    if (binding === undefined || !isVariableDeclaration(binding) || aliases.has(binding))
      return undefined;
    const initializer = constantInitializer(root);
    if (initializer === undefined) return undefined;
    aliases.add(binding);
    root = unwrapped(initializer);
  }
  return aliases.size === 0 ||
    (quietRestPattern(rest) &&
      !argumentArrayExposed(capture, aliases, (name) => name === selected, 'lexical'))
    ? root
    : undefined;
}

function restInitializer(rest: BindingElement): Expression | undefined {
  for (let at: Node = rest; !isSourceFile(at); at = at.parent) {
    if (isVariableDeclaration(at)) return at.initializer;
    if (isParameterDeclaration(at)) return undefined;
  }
  return undefined;
}

/** Only a directly nested literal is known without evaluating a call or following another alias. */
function inlineLiteralAt(value: Expression, root: Expression): boolean {
  for (let at: Node = value; at !== root; at = at.parent) {
    const parent = at.parent;
    if (isArrayLiteralExpression(parent) || isObjectLiteralExpression(parent)) continue;
    if (isPropertyAssignment(parent) && parent.initializer === at) continue;
    if (isSpreadAssignment(parent) || isSpreadElement(parent)) continue;
    if (isExpression(parent) && isExpression(at) && unwrapped(parent) === unwrapped(at)) continue;
    return false;
  }
  return true;
}

/** Computed keys and defaults may run after evaluating the source but before making the copy. */
export function quietRestPattern(rest: BindingElement): boolean {
  for (let at: Node = rest; isBindingElement(at); at = at.parent.parent) {
    const pattern = at.parent;
    if (!isArrayBindingPattern(pattern) && !isObjectBindingPattern(pattern)) return false;
    const unknown = pattern.elements.some((element) => {
      if (!isBindingElement(element)) return false;
      const name = element.propertyName;
      return (
        element.initializer !== undefined || (name !== undefined && memberName(name) === undefined)
      );
    });
    if (unknown) return false;
  }
  return true;
}

export interface RestMemberRead {
  readonly element: BindingElement | undefined;
  readonly remaining: number;
}

/** Concurrent captures leave an array's positions unresolved until both copied paths are read. */
export function combinedRestRead(
  current: RestMemberRead | undefined,
  source: RestMemberRead | undefined,
): RestMemberRead | undefined {
  if (current === undefined || source === undefined) return source ?? current;
  return { element: undefined, remaining: Math.min(current.remaining, source.remaining) };
}

/** After the first copied key, the selected value is read normally. */
export function continuedRestRead(
  rest: RestMemberRead | undefined,
  remaining: number,
): RestMemberRead | undefined {
  return rest !== undefined && remaining < rest.remaining ? undefined : rest;
}

/** An unresolved rest member may retain an unproved identity. */
export const UNREAD_REST = { kind: undefined } as const;

type LiteralMemberSelection = Expression | typeof UNREAD_REST | undefined;

export function isUnreadRest(value: unknown): value is typeof UNREAD_REST {
  return value === UNREAD_REST;
}

/** A surviving own data value, or a selection whose rest source remains unknown. */
export function literalMember(
  value: Expression,
  name: string,
  rest: RestMemberRead | undefined,
  remaining: number,
): LiteralMemberSelection {
  if (isObjectLiteralExpression(value))
    return literalObjectMember(value, name, restKeyPosition(rest, remaining), rest?.element);
  return isArrayLiteralExpression(value) ? restArrayMember(value, name, rest) : undefined;
}

type RestKeyPosition = 'ordinary' | 'prefix' | 'copied' | 'ambiguous';

/** A combined path can encounter an earlier rest boundary before its final one. */
function restKeyPosition(rest: RestMemberRead | undefined, remaining: number): RestKeyPosition {
  if (rest === undefined) return 'ordinary';
  if (remaining < rest.remaining) return 'copied';
  return rest.element === undefined ? 'ambiguous' : 'prefix';
}

/** Later data properties take precedence; an unread entry can replace any preceding key. */
const ORDINARY_MEMBERS = new WeakMap<ObjectLiteralExpression, ReadonlyMap<string, Expression>>();
const HAS_SPREAD = new WeakMap<ArrayLiteralExpression, boolean>();

function ordinaryMember(value: ObjectLiteralExpression, name: string): Expression | undefined {
  let known = ORDINARY_MEMBERS.get(value);
  if (known === undefined) {
    const entries = new Map<string, Expression>();
    for (const property of value.properties) {
      if (isPrototypeEntry(property)) continue;
      const entry = literalProperty(property, 'ordinary');
      if (entry?.name === undefined || isUnreadRest(entry.value)) entries.clear();
      else entries.set(entry.name, entry.value);
    }
    known = entries;
    ORDINARY_MEMBERS.set(value, known);
  }
  return known.get(name);
}

function arrayHasSpread(value: ArrayLiteralExpression): boolean {
  let spread = HAS_SPREAD.get(value);
  if (spread === undefined) {
    spread = value.elements.some((each) => isSpreadElement(each));
    HAS_SPREAD.set(value, spread);
  }
  return spread;
}

function literalObjectMember(
  value: ObjectLiteralExpression,
  name: string,
  position: RestKeyPosition,
  rest: BindingElement | undefined,
): LiteralMemberSelection {
  if (position === 'ordinary') return ordinaryMember(value, name);
  const prototypePrefix =
    name === '__proto__' && (position === 'prefix' || position === 'ambiguous');
  let fallback: LiteralMemberSelection;
  for (const property of value.properties.toReversed()) {
    if (isPrototypeEntry(property)) {
      fallback = prototypeEntrySelection(property, name, position, rest);
      continue;
    }
    if (prototypePrefix && isSpreadAssignment(property)) return UNREAD_REST;
    const entry = literalProperty(property, position);
    if (entry === undefined) return isUnreadRest(fallback) ? fallback : undefined;
    if (entry.name === undefined || entry.name === name) return entry.value;
  }
  return fallback;
}

/** A prototype entry only describes a possible inherited read before a rest copy. */
function prototypeEntrySelection(
  property: PropertyAssignment,
  name: string,
  position: RestKeyPosition,
  rest: BindingElement | undefined,
): LiteralMemberSelection {
  if (name !== '__proto__') return undefined;
  if (position === 'ambiguous') return UNREAD_REST;
  if (position !== 'prefix') return undefined;
  const holder = property.parent;
  return isObjectLiteralExpression(holder)
    ? literalPrototype(property.initializer, holder, rest)
    : UNREAD_REST;
}

/** Both the holder and its explicit prototype remain current until the rest binding reads them. */
function literalPrototype(
  initializer: Expression,
  holder: ObjectLiteralExpression,
  rest: BindingElement | undefined,
): LiteralMemberSelection {
  if (rest === undefined) return UNREAD_REST;
  const capture = restInitializer(rest);
  if (capture === undefined) return UNREAD_REST;
  const root = stableLiteralRoot(capture, rest);
  if (root === undefined || !inlineLiteralAt(holder, root)) return UNREAD_REST;
  const written = stableLiteralRoot(initializer, rest, capture);
  return written !== undefined && isObjectLiteralExpression(written) && nativePrototypeRead(written)
    ? initializer
    : UNREAD_REST;
}

/** An own field or an unknown spread may interrupt lookup of the native prototype accessor. */
function nativePrototypeRead(prototype: ObjectLiteralExpression): boolean {
  return prototype.properties.every((property) => {
    if (isSpreadAssignment(property)) return false;
    const key = memberName(property.name);
    return key !== undefined && key !== '__proto__';
  });
}

/** A literal data value, or the unknown value a copied getter supplies for a possible key. */
function literalProperty(
  property: ObjectLiteralElementLike,
  position: RestKeyPosition,
):
  | { readonly name: string | undefined; readonly value: Expression | typeof UNREAD_REST }
  | undefined {
  if (position !== 'ordinary' && isGetAccessorDeclaration(property))
    return { name: memberName(property.name), value: UNREAD_REST };
  if (isPropertyAssignment(property)) {
    const name = memberName(property.name);
    return name === undefined ? undefined : { name, value: property.initializer };
  }
  return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
    ? { name: property.name.text, value: property.name }
    : undefined;
}

/** Only a fixed position selects an element exactly. */
function restArrayMember(
  value: ArrayLiteralExpression,
  name: string,
  rest: RestMemberRead | undefined,
): LiteralMemberSelection {
  const index = Number(name);
  if (!Number.isSafeInteger(index) || index < 0 || String(index) !== name) return undefined;
  if (rest !== undefined && (rest.element === undefined || !fixedRestArray(value, rest.element)))
    return UNREAD_REST;
  const element = value.elements[index];
  if (element === undefined || isOmittedExpression(element) || arrayHasSpread(value))
    return undefined;
  return element;
}

/** Fresh nested literals expand in order; aliased sources keep their unknown positions. */
function* inlineArrayElements(array: ArrayLiteralExpression): Iterable<Expression> {
  const pending = [array.elements[Symbol.iterator]()];
  for (let at = pending.at(-1); at !== undefined; at = pending.at(-1)) {
    const next = at.next();
    if (next.done === true) pending.pop();
    else {
      const element = next.value;
      const spread = isSpreadElement(element) ? unwrapped(element.expression) : undefined;
      if (spread !== undefined && isArrayLiteralExpression(spread))
        pending.push(spread.elements[Symbol.iterator]());
      else yield element;
    }
  }
}

type HeldArrayMember =
  | typeof UNREAD_REST
  | { readonly value: Expression; readonly itself: boolean };

interface RestArrayRead {
  readonly arrayStart: number;
  readonly key: string | undefined;
  readonly rest: BindingElement;
  readonly selectedValue: (value: Expression) => Expression | undefined;
}

/** Closed array spreads supply fixed positions relative to the copied tail. */
export function objectRestArray(
  array: ArrayLiteralExpression,
  source: Expression,
  read: RestArrayRead,
): readonly HeldArrayMember[] {
  const { arrayStart, key, rest } = read;
  const index = key === undefined ? undefined : canonicalArrayIndex(key);
  if (key !== undefined && index === undefined) return [];
  if (!fixedRestArray(array, rest, source)) return [UNREAD_REST];
  const members: HeldArrayMember[] = [];
  let position: number | undefined = -arrayStart;
  for (const element of inlineArrayElements(array)) {
    if (index !== undefined && position !== undefined && position > index) break;
    if (isSpreadElement(element)) {
      members.push(restSpreadMember(element.expression, read));
      position = undefined;
      continue;
    }
    if (index === undefined || position === undefined || position === index)
      rememberRestArrayMember(members, element, position, read);
    if (position !== undefined) position += 1;
  }
  return members;
}

function restSpreadMember(source: Expression, read: RestArrayRead): HeldArrayMember {
  const value = read.selectedValue(source) ?? source;
  return isArrayLiteralExpression(value) && !fixedRestArray(value, read.rest, source)
    ? UNREAD_REST
    : { value, itself: false };
}

function rememberRestArrayMember(
  members: HeldArrayMember[],
  item: Expression,
  position: number | undefined,
  read: RestArrayRead,
): void {
  if (isOmittedExpression(item)) return;
  if (
    position !== undefined &&
    (position < 0 || restSourceKey(read.rest, String(position), 'possible') === undefined)
  )
    return;
  members.push({ value: read.selectedValue(item) ?? item, itself: true });
}

/**
 * Whether a write into what the code selects as `value` reaches what `rest` copies of `collection`:
 * a value within one of its members that the pattern might retain.
 */
export function copiedBelow(
  value: Expression | undefined,
  collection: ArrayLiteralExpression | ObjectLiteralExpression,
  rest: BindingElement,
): boolean {
  if (value === undefined || value === collection) return false;
  let member: Node = value;
  while (member.parent !== collection) {
    if (isSourceFile(member.parent)) return false;
    member = member.parent;
  }
  return !takenBeside(rest, member, collection);
}

/** Whether the pattern definitely takes the member beside the rest. */
function takenBeside(
  rest: BindingElement,
  member: Node,
  collection: ArrayLiteralExpression | ObjectLiteralExpression,
): boolean {
  const pattern = rest.parent;
  if (isArrayLiteralExpression(collection)) return arrayMemberTakenBeside(rest, member, collection);
  const key =
    isPropertyAssignment(member) || isShorthandPropertyAssignment(member)
      ? memberName(member.name)
      : undefined;
  return (
    key !== undefined &&
    isObjectBindingPattern(pattern) &&
    restSourceKey(rest, key, 'possible') === undefined
  );
}

/** An object pattern applied to an array tail names positions relative to the start of that tail. */
function arrayMemberTakenBeside(
  rest: BindingElement,
  member: Node,
  collection: ArrayLiteralExpression,
): boolean {
  if (!fixedRestArray(collection, rest)) return false;
  const elements: readonly Node[] = collection.elements;
  const index = elements.indexOf(member);
  if (elements.slice(0, index + 1).some((each) => isSpreadElement(each))) return false;
  const start = restSourceSelection(rest, [], 'possible')?.arrayStart;
  if (start === undefined) return false;
  if (index < start) return true;
  return (
    isObjectBindingPattern(rest.parent) &&
    restSourceKey(rest, String(index - start), 'possible') === undefined
  );
}

/** The key an element of an object's pattern takes its member by, where the code writes it. */
function takenKey(element: BindingElement): string | undefined {
  if (element.propertyName !== undefined) return memberName(element.propertyName);
  return element.name !== undefined && isIdentifier(element.name) ? element.name.text : undefined;
}
