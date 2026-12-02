import {
  type BinaryExpression,
  type BindingElement,
  type ArrayLiteralExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBindingElement,
  isBinaryExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { argumentArrayExposed } from './framed-array-exposure.ts';
import { frameDeclarationOf, type FrameBinding } from './framed-bindings.ts';
import { initializerOf } from './framed.ts';
import { middlewareArrayElement } from './middleware-array-elements.ts';
import { canonicalArrayIndex } from './middleware-array-selector-guards.ts';
import { middlewareEnumeration } from './middleware-enumerations.ts';
import { middlewareReflection } from './middleware-reflections.ts';
import {
  copiedBelow,
  restElementOf,
  restSourceKey,
  restSourceSelection,
} from './middleware-rest-copies.ts';
import { constantValue } from './numbers.ts';
import { bindingIdentifiers } from './scope.ts';
import { knownKeys, takenApart } from './write-binding-paths.ts';
import { declaringOf } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';

/**
 * What a middleware's written value selects through literal own properties, as
 * `middleware-shared-writes.ts` reads its constants: the value a name or a member read holds where
 * the code writes it, and whether a value holds a collection among its members.
 */

/** A selected value keeps its original references and the quietness of native reflective reads. */
interface LiteralSelection {
  readonly value: Expression;
  readonly references: readonly Identifier[];
  readonly reflected: boolean;
  readonly quiet: boolean;
}

/** Existing callers keep the selected expression without depending on reflection metadata. */
export function selectedValue(
  expression: Expression,
  selectedKeys: readonly string[] = [],
): Expression | undefined {
  return literalSelection(expression, selectedKeys)?.value;
}

/** A rest-selected snapshot may use its literal primitive only before the copied value can change. */
export function unchangedRestSelection(
  expression: Expression,
  references: readonly Identifier[],
): boolean {
  if (
    !references.some((reference) => {
      const bound = patternSource(reference)?.bound;
      return bound !== undefined && restElementOf(bound) !== undefined;
    })
  )
    return true;
  const bindings = new Set<FrameBinding>();
  const reads = new Set(references);
  for (const reference of references) {
    const binding = frameDeclarationOf(reference);
    if (
      binding === undefined ||
      (!isParameterDeclaration(binding) && !isVariableDeclaration(binding))
    )
      return false;
    bindings.add(binding);
    for (const declared of bindingIdentifiers(binding.name)) reads.add(declared);
  }
  return !argumentArrayExposed(expression, bindings, (read) => reads.has(read), 'lexical');
}

/** A written own data value retains the lexical reads that supply its original collection. */
export function literalSelection(
  expression: Expression,
  selectedKeys: readonly string[] = [],
): LiteralSelection | undefined {
  const seen = new Set<Expression>();
  let keys = [...selectedKeys];
  const references: Identifier[] = [];
  let reflected = false;
  let quiet = true;
  let value = unwrapped(expression);
  for (;;) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const reflection =
      middlewareReflection(value) ?? middlewareEnumeration(value) ?? middlewareArrayElement(value);
    if (reflection !== undefined) {
      keys.unshift(...reflection.keys);
      value = unwrapped(reflection.of);
      reflected = true;
      quiet &&= reflection.quiet;
      continue;
    }
    const path = selectedPath(value);
    keys.unshift(...path.keys);
    value = path.root;
    if (isIdentifier(value)) {
      references.push(value);
      const source = bindingSource(value, keys);
      if (source === undefined)
        return unresolvedName(value, keys, { references, reflected, quiet });
      keys = [...source.keys];
      value = unwrapped(source.value);
      continue;
    }
    const key = keys.shift();
    if (key !== undefined) {
      const selected = literalMember(value, key);
      if (selected === undefined) return undefined;
      value = unwrapped(selected);
      continue;
    }
    return { value, references, reflected, quiet };
  }
}

/**
 * The keys `node` reads in turn — by name, or in brackets of text, a number or a constant of them —
 * and what it reads the first of: `['decision']` and `holder` of `holder[key]`, `const key = …`.
 */
function selectedPath(node: Expression): {
  readonly keys: readonly string[];
  readonly root: Expression;
} {
  const keys: string[] = [];
  let root = unwrapped(node);
  for (;;) {
    const key = memberKey(root);
    if (
      key === undefined ||
      (!isPropertyAccessExpression(root) && !isElementAccessExpression(root))
    )
      return { keys, root };
    keys.unshift(key);
    root = unwrapped(root.expression);
  }
}

/** The key a member read takes where the code shows it: a name, text, a number, a constant of them. */
function memberKey(node: Expression): string | undefined {
  if (isPropertyAccessExpression(node)) return node.name.text;
  if (!isElementAccessExpression(node)) return undefined;
  const key = constantValue(unwrapped(node.argumentExpression), constantOf);
  return key === undefined ? undefined : String(key);
}

/** What a `const` name holds, as it declares it; none of another name. */
function constantOf(name: Identifier): Expression | undefined {
  const declared = declaringOf(name)?.variable;
  if (
    declared === undefined ||
    !isVariableDeclaration(declared) ||
    !isIdentifier(declared.name) ||
    declared.initializer === undefined
  )
    return undefined;
  const list = declared.parent;
  return isVariableDeclarationList(list) && /^const\b/u.test(list.getText(list.getSourceFile()))
    ? declared.initializer
    : undefined;
}

/**
 * Whether an unresolved member write may reach `collection`. An unread key may select any
 * retained value; a rest copy may also retain a value from a spread under a known key.
 */
export function unreadReaches(written: Expression, collection: Node): boolean {
  for (
    let at = unwrapped(written);
    isPropertyAccessExpression(at) || isElementAccessExpression(at);
    at = unwrapped(at.expression)
  ) {
    const key = memberKey(at);
    if (key !== undefined) {
      if (unreadRestMember(at, key, collection)) return true;
      continue;
    }
    const value = selectedValue(at.expression);
    if (value === undefined) continue;
    if (holds(value, collection) || within(value, collection)) return true;
    // An unread bracket can remain its original syntax node instead of becoming undefined.
    if (!isElementAccessExpression(value) || memberKey(value) !== undefined) return false;
  }
  return false;
}

/** An unresolved rest member may select a retained value from a spread or computed entry. */
function unreadRestMember(
  at: ElementAccessExpression | PropertyAccessExpression,
  key: string,
  collection: Node,
): boolean {
  const name = unwrapped(at.expression);
  if (!isIdentifier(name)) return false;
  const rest = restHolder(name);
  if (rest === undefined) return false;
  const original = restSourceKey(rest.element, key, 'possible');
  if (original === undefined || selectedValue(at) !== undefined) return false;
  return reachesHeld(objectRestHeld(rest.value, rest.element, original), collection, false);
}

/** Whether `value` is written within `collection`, a member of it at some depth. */
function within(value: Node, collection: Node): boolean {
  for (let at: Node = value; !isSourceFile(at); at = at.parent) {
    if (at.parent === collection) return true;
  }
  return false;
}

/**
 * Whether `value`, as the code selects it, is `collection` or a literal holding it among its
 * members, through what it spreads, whose members it copies: `{ decision }` of `decision`.
 */
export function holds(
  value: Expression | undefined,
  collection: Node,
  unreadArguments = false,
  retainedMember?: (value: Expression) => boolean,
): boolean {
  const pending = value === undefined ? [] : [{ value, itself: true }];
  return reachesHeld(pending, collection, unreadArguments, retainedMember);
}

function reachesHeld(
  pending: Held[],
  collection: Node,
  unreadArguments: boolean,
  retainedMember?: (value: Expression) => boolean,
): boolean {
  const seen = { retained: new Set<Expression>(), copied: new Set<Expression>() };
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    // A copied shell does not gain the retained identity of a rest-shared member.
    if (each.itself && (each.value === collection || retainedMember?.(each.value) === true))
      return true;
    // The enclosing-receiver proof calls holds in its default mode, without unread expansion.
    if (unreadArguments && each.itself && unreadReaches(each.value, collection)) return true;
    // One source can be copied before another path retains that same source's identity.
    const visited = each.itself ? seen.retained : seen.copied;
    if (visited.has(each.value)) continue;
    visited.add(each.value);
    for (const child of heldBy(each.value, unreadArguments, each.itself)) pending.push(child);
  }
  return false;
}

/** A value a literal holds, or one whose members it copies (`itself` false). */
interface Held {
  readonly value: Expression;
  readonly itself: boolean;
}

/** What a written literal holds: each member's selected value, and what it spreads. */
function heldBy(value: Expression, unreadArguments = false, itself = true): readonly Held[] {
  const alternatives = unreadArguments ? argumentAlternatives(value) : undefined;
  if (alternatives !== undefined)
    return alternatives.map((at) => ({ value: selectedValue(at) ?? unwrapped(at), itself }));
  const rest = unreadArguments && isIdentifier(value) ? restHolder(value) : undefined;
  if (rest === undefined) return literalHeldBy(value, unreadArguments);
  return isObjectLiteralExpression(rest.value)
    ? objectRestHeld(rest.value, rest.element)
    : literalHeldBy(rest.value, unreadArguments, rest.element);
}

/** Inline spreads retain their written members only where the object-rest pattern copies them. */
function objectRestHeld(value: Expression, rest: BindingElement, key?: string): Held[] {
  const members: Expression[] = [];
  const arrayMembers: Held[] = [];
  const pending = [value];
  const seen = new Set<Expression>();
  for (let source = pending.pop(); source !== undefined; source = pending.pop()) {
    const literal = selectedValue(source) ?? unwrapped(source);
    if (seen.has(literal)) continue;
    seen.add(literal);
    const alternatives = argumentAlternatives(literal);
    if (alternatives !== undefined) pending.push(...alternatives);
    else if (isObjectLiteralExpression(literal))
      members.push(...objectRestEntries(literal, rest, pending, key));
    else if (isArrayLiteralExpression(literal))
      for (const member of objectRestArray(literal, rest, key)) arrayMembers.push(member);
  }
  return [
    ...members.map((at) => ({ value: selectedValue(at) ?? at, itself: true })),
    ...arrayMembers,
  ];
}

/** Literal object spreads are expanded under the same exclusions as the outer rest. */
function objectRestEntries(
  literal: ObjectLiteralExpression,
  rest: BindingElement,
  pending: Expression[],
  key?: string,
): readonly Expression[] {
  const members: Expression[] = [];
  for (const property of literal.properties) {
    if (isSpreadAssignment(property)) pending.push(property.expression);
    else {
      const data = writtenPropertyValue(property, key);
      if (data !== undefined && copiedBelow(data, literal, rest)) members.push(data);
    }
  }
  return members;
}

/** Closed array spreads supply fixed positions; unknown lengths keep all possible later members. */
function objectRestArray(
  array: ArrayLiteralExpression,
  rest: BindingElement,
  key?: string,
): readonly Held[] {
  const index = key === undefined ? undefined : canonicalArrayIndex(key);
  if (key !== undefined && index === undefined) return [];
  const members: Held[] = [];
  let position: number | undefined = 0;
  for (const element of inlineArrayElements(array)) {
    if (index !== undefined && position !== undefined && position > index) break;
    if (isSpreadElement(element)) {
      members.push({
        value: selectedValue(element.expression) ?? element.expression,
        itself: false,
      });
      position = undefined;
      continue;
    }
    if (index === undefined || position === undefined || position === index)
      rememberRestArrayMember(members, element, position, rest);
    if (position !== undefined) position += 1;
  }
  return members;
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

function rememberRestArrayMember(
  members: Held[],
  item: Expression,
  position: number | undefined,
  rest: BindingElement,
): void {
  if (isOmittedExpression(item)) return;
  if (position !== undefined && restSourceKey(rest, String(position), 'possible') === undefined)
    return;
  members.push({ value: selectedValue(item) ?? item, itself: true });
}

function writtenPropertyValue(
  property: ObjectLiteralElementLike,
  key?: string,
): Expression | undefined {
  if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) return undefined;
  if (key !== undefined && isPrototypeEntry(property)) return undefined;
  const written = key === undefined ? undefined : memberName(property.name);
  if (written !== undefined && written !== key) return undefined;
  if (isPropertyAssignment(property)) return property.initializer;
  return isIdentifier(property.name) ? property.name : undefined;
}

/** Own literal entries retain their values; a spread copies only its source's members. */
function literalHeldBy(
  value: Expression,
  unreadArguments: boolean,
  rest?: BindingElement,
): readonly Held[] {
  return literalEntries(value).flatMap(({ at, itself }) => {
    if (
      rest !== undefined &&
      (isObjectLiteralExpression(value) || isArrayLiteralExpression(value)) &&
      !copiedBelow(at, value, rest)
    )
      return [];
    const selected = selectedValue(at) ?? (unreadArguments ? at : undefined);
    return selected === undefined ? [] : [{ value: selected, itself }];
  });
}

interface LiteralEntry {
  readonly at: Expression;
  readonly itself: boolean;
}

/** Source entries keep their own expression; a spread keeps only that expression's members. */
function literalEntries(value: Expression): readonly LiteralEntry[] {
  if (isArrayLiteralExpression(value))
    return value.elements.map((element) => {
      return isSpreadElement(element)
        ? { at: element.expression, itself: false }
        : { at: element, itself: true };
    });
  if (!isObjectLiteralExpression(value)) return [];
  return value.properties.flatMap<LiteralEntry>((property) => {
    if (isSpreadAssignment(property)) return [{ at: property.expression, itself: false }];
    const data = writtenPropertyValue(property);
    return data === undefined ? [] : [{ at: data, itself: true }];
  });
}

/** Only argument escapes follow written alternatives, preserving the enclosing copy's identity. */
function argumentAlternatives(value: Expression): readonly Expression[] | undefined {
  if (isConditionalExpression(value)) {
    const condition = unwrapped(value.condition);
    if (condition.kind === SyntaxKind.TrueKeyword) return [value.whenTrue];
    if (condition.kind === SyntaxKind.FalseKeyword) return [value.whenFalse];
    return [value.whenTrue, value.whenFalse];
  }
  if (!isBinaryExpression(value)) return undefined;
  if (value.operatorToken.kind === SyntaxKind.CommaToken) return [value.right];
  const selected = literalLogicalArgument(value);
  if (selected !== undefined) return [selected];
  return [
    SyntaxKind.AmpersandAmpersandToken,
    SyntaxKind.BarBarToken,
    SyntaxKind.QuestionQuestionToken,
  ].includes(value.operatorToken.kind)
    ? [value.left, value.right]
    : undefined;
}

/** Only written booleans select a definite logical result; other operands remain possible. */
function literalLogicalArgument(value: BinaryExpression): Expression | undefined {
  const left = unwrapped(value.left);
  if (left.kind !== SyntaxKind.TrueKeyword && left.kind !== SyntaxKind.FalseKeyword)
    return undefined;
  if (value.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken)
    return left.kind === SyntaxKind.TrueKeyword ? value.right : value.left;
  if (value.operatorToken.kind === SyntaxKind.BarBarToken)
    return left.kind === SyntaxKind.TrueKeyword ? value.left : value.right;
  return undefined;
}

/** A rest binding copies its own fields instead of retaining its source collection's identity. */
export function copiedBinding(name: Identifier): boolean {
  let at: Node = name;
  while (!isVariableDeclaration(at) && !isSourceFile(at)) {
    if (isBindingElement(at) && at.dotDotDotToken !== undefined) return true;
    at = at.parent;
  }
  return false;
}

/**
 * A lexical binding's initializer with its explicitly selected pattern path: of a name a pattern
 * declares too (`const { decision } = holder`). A rest copy selects only its retained members,
 * and a binding a default may stand in for stays unresolved.
 */
function bindingSource(
  name: Identifier,
  selected: readonly string[],
): { readonly value: Expression; readonly keys: readonly string[] } | undefined {
  const initializer = initializerOf(name);
  if (initializer !== undefined) return { value: initializer, keys: selected };
  const source = patternSource(name);
  if (source === undefined) return undefined;
  const { value, keys, bound } = source;
  const rest = restElementOf(bound);
  if (rest !== undefined && selected.length > 0) {
    const original = restSourceSelection(rest, selected);
    return original === undefined ? undefined : { value, keys: original.keys };
  }
  return copiedBinding(bound) ? undefined : { value, keys: [...keys, ...selected] };
}

/** The source of a rest shell is read separately from the shell's new identity. */
function restHolder(
  name: Identifier,
): { readonly value: Expression; readonly element: BindingElement } | undefined {
  const source = patternSource(name);
  if (source === undefined) return undefined;
  const element = restElementOf(source.bound);
  if (element === undefined) return undefined;
  const location = restSourceSelection(element, [], 'possible');
  if (location === undefined) return undefined;
  const value = selectedValue(source.value, location.keys);
  return value === undefined ? undefined : { value, element };
}

/** A written binding's pattern prefix, before any selection from its new name. */
function patternSource(
  name: Identifier,
):
  | { readonly value: Expression; readonly keys: readonly string[]; readonly bound: Identifier }
  | undefined {
  const declared = declaringOf(name)?.variable;
  if (
    declared === undefined ||
    !isVariableDeclaration(declared) ||
    declared.initializer === undefined
  )
    return undefined;
  const bound = bindingIdentifiers(declared.name).find((each) => each.text === name.text);
  const apart = takenApart(declared.name, name.text);
  if (bound === undefined || apart.defaults.length > 0 || apart.keys.includes(undefined))
    return undefined;
  return { value: declared.initializer, keys: knownKeys(apart.keys), bound };
}

/** An unresolved name can stand alone, without asserting what a member of it holds. */
function unresolvedName(
  value: Identifier,
  keys: readonly string[],
  selection: Omit<LiteralSelection, 'value'>,
): LiteralSelection | undefined {
  return keys.length === 0 ? { value, ...selection } : undefined;
}

/** A surviving own data value from a written collection; opaque keys and spreads stay unproven. */
function literalMember(value: Expression, name: string): Expression | undefined {
  if (isObjectLiteralExpression(value)) {
    for (const property of value.properties.toReversed()) {
      const entry = literalProperty(property);
      if (entry === undefined) return undefined;
      if (entry.name === name) return entry.value;
    }
  }
  return literalArrayMember(value, name);
}

/** One explicitly named own data property. */
function literalProperty(
  property: ObjectLiteralElementLike,
): { readonly name: string; readonly value: Expression } | undefined {
  if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) return undefined;
  if (!isIdentifier(property.name)) return undefined;
  return {
    name: property.name.text,
    value: isPropertyAssignment(property) ? property.initializer : property.name,
  };
}

/** A fixed array element where no spread can shift its position. */
function literalArrayMember(value: Expression, name: string): Expression | undefined {
  if (!isArrayLiteralExpression(value)) return undefined;
  const index = Number(name);
  const element = value.elements[index];
  if (element === undefined || String(index) !== name) return undefined;
  if (isOmittedExpression(element) || value.elements.some((each) => isSpreadElement(each)))
    return undefined;
  return element;
}
