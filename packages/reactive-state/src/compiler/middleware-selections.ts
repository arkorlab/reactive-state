import {
  type BinaryExpression,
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
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { initializerOf } from './framed.ts';
import { middlewareArrayElement } from './middleware-array-elements.ts';
import { middlewareEnumeration } from './middleware-enumerations.ts';
import { middlewareReflection } from './middleware-reflections.ts';
import { constantValue } from './numbers.ts';
import { bindingIdentifiers } from './scope.ts';
import { knownKeys, takenApart } from './write-binding-paths.ts';
import { declaringOf } from './write-declarations.ts';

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

/** A written own data value retains the lexical reads that supply its original collection. */
export function literalSelection(
  expression: Expression,
  selectedKeys: readonly string[] = [],
): LiteralSelection | undefined {
  const seen = new Set<Expression>();
  const keys = [...selectedKeys];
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
      const source = bindingSource(value);
      if (source === undefined)
        return unresolvedName(value, keys, { references, reflected, quiet });
      keys.unshift(...source.keys);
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
 * Whether a write into `written` may reach `collection` through a key the code does not show: what
 * that key is read off is the collection, holds it or stands within it, so any member of it may be
 * the one written (`holder[pick(id)].allowed = …`).
 */
export function unreadReaches(written: Expression, collection: Node): boolean {
  for (
    let at = unwrapped(written);
    isPropertyAccessExpression(at) || isElementAccessExpression(at);
    at = unwrapped(at.expression)
  ) {
    if (memberKey(at) !== undefined) continue;
    const value = selectedValue(at.expression);
    if (value === undefined) continue;
    if (holds(value, collection) || within(value, collection)) return true;
    // An unread bracket can remain its original syntax node instead of becoming undefined.
    if (!isElementAccessExpression(value) || memberKey(value) !== undefined) return false;
  }
  return false;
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
  const pending: Held[] = value === undefined ? [] : [{ value, itself: true }];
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
    pending.push(...heldBy(each.value, unreadArguments, each.itself));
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
  return literalHeldBy(value, unreadArguments, itself);
}

/** Own literal entries retain their values; a spread copies only its source's members. */
function literalHeldBy(
  value: Expression,
  unreadArguments: boolean,
  retainsReceiver: boolean,
): readonly Held[] {
  const given = isObjectLiteralExpression(value)
    ? literalObjectEntries(value, retainsReceiver)
    : [];
  if (isArrayLiteralExpression(value))
    for (const element of value.elements)
      given.push(
        isSpreadElement(element)
          ? { at: element.expression, itself: false }
          : { at: element, itself: true },
      );
  return given.flatMap(({ at, itself }) => {
    const selected = selectedValue(at) ?? (unreadArguments ? at : undefined);
    return selected === undefined ? [] : [{ value: selected, itself }];
  });
}

/** An original object retains its prototype, while a copy retains only own members. */
function literalObjectEntries(
  value: ObjectLiteralExpression,
  retainsReceiver: boolean,
): { readonly at: Expression; readonly itself: boolean }[] {
  const entries: { readonly at: Expression; readonly itself: boolean }[] = [];
  for (const property of value.properties) {
    if (!retainsReceiver && isPrototypeEntry(property)) continue;
    if (isPropertyAssignment(property)) entries.push({ at: property.initializer, itself: true });
    else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
      entries.push({ at: property.name, itself: true });
    else if (isSpreadAssignment(property)) entries.push({ at: property.expression, itself: false });
  }
  return entries;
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
 * declares too (`const { decision } = holder`), but none taken through a rest, which copies, or one
 * a default may stand in for.
 */
function bindingSource(
  name: Identifier,
): { readonly value: Expression; readonly keys: readonly string[] } | undefined {
  const initializer = initializerOf(name);
  if (initializer !== undefined) return { value: initializer, keys: [] };
  const declared = declaringOf(name)?.variable;
  if (
    declared === undefined ||
    !isVariableDeclaration(declared) ||
    declared.initializer === undefined
  )
    return undefined;
  const bound = bindingIdentifiers(declared.name).find((each) => each.text === name.text);
  const apart = takenApart(declared.name, name.text);
  return bound === undefined ||
    copiedBinding(bound) ||
    apart.defaults.length > 0 ||
    apart.keys.includes(undefined)
    ? undefined
    : { value: declared.initializer, keys: knownKeys(apart.keys) };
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
      if (isPrototypeEntry(property)) continue;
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
