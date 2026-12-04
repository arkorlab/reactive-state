import {
  type CallExpression,
  type Expression,
  type ObjectLiteralExpression,
  type Identifier,
  isBinaryExpression,
  isPropertyAccessExpression,
  isElementAccessExpression,
  SyntaxKind,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isVariableDeclaration,
  isVariableDeclarationList,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { enumeratedArrayViews, framedEnumeratedKeys } from './framed-array-enumerations.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { regexpHeldSelections } from './render-regexp-held-selections.ts';
import type { RegexpSelection } from './render-regexp-member-selection.ts';

const VALUES: ReadonlySet<string> = new Set(['Object.values']);
const ENTRIES: ReadonlySet<string> = new Set(['Object.entries']);
const MAX_INDEX = 4_294_967_294;
const LIMIT = 2048;

/** An unchanged source-known literal retains its original enumeration values and member paths. */
export function regexpEnumerationSelections(
  call: CallExpression,
  keys: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const entries = framedNativeConstructor(call.expression, ENTRIES);
  if (!entries && !framedNativeConstructor(call.expression, VALUES)) return [];
  if (!validSelection(keys, entries)) return [];
  const index = keys[0];
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  const argument = prefix.values[0];
  if (argument === undefined || prefix.unknown || prefix.alternatives !== undefined) return [];
  const first = unwrapped(argument);
  const source = originalObject(first) ?? mutableObject(first);
  const rest = keys.slice(entries ? 2 : 1);
  if (source === undefined)
    return isIdentifier(first) ? regexpHeldSelections(first, [undefined, ...rest]) : [];
  if (source.written && isIdentifier(first))
    return writtenSelection(first, source.object, index, rest);
  const views =
    enumeratedArrayViews(
      call,
      index === undefined ? undefined : Number(index),
      entries,
      source.object,
    ) ?? [];
  return views.map((view) => ({ value: view.value, keys: [...(view.keys ?? []), ...rest] }));
}

/** Native values select one numeric slot; entries first select a value tuple slot. */
function validSelection(keys: RegexpSelection['keys'], entries: boolean): boolean {
  if (keys.length < (entries ? 2 : 1)) return false;
  const index = keys[0];
  if (index !== undefined && (!/^(?:0|[1-9]\d*)$/u.test(index) || Number(index) > MAX_INDEX))
    return false;
  return !entries || keys[1] === '1' || keys[1] === undefined;
}

/** Only unexposed const aliases keep literal member order and values at the original call. */
function originalObject(
  expression: Expression,
): { object: ObjectLiteralExpression; written: boolean } | undefined {
  let value = unwrapped(expression);
  const aliases = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const selected = frameBindingOf(value);
    if (selected === undefined || selected.keys.length > 0 || aliases.has(selected.binding))
      return undefined;
    const binding = selected.binding;
    if (
      isVariableDeclaration(binding) &&
      isVariableDeclarationList(binding.parent) &&
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) &&
      aliases.size > 0
    )
      return retainedMutableAlias(expression, value, aliases, binding);
    if (
      !isVariableDeclaration(binding) ||
      !isVariableDeclarationList(binding.parent) ||
      !/^const\b/u.test(binding.parent.getText(binding.getSourceFile())) ||
      binding.initializer === undefined
    )
      return undefined;
    aliases.add(binding);
    value = unwrapped(binding.initializer);
  }
  if (!isObjectLiteralExpression(value)) return undefined;
  if (!argumentArrayExposed(expression, aliases)) return { object: value, written: false };
  const names = framedEnumeratedKeys(value);
  if (
    names === undefined ||
    argumentArrayExposed(
      expression,
      aliases,
      (name) => plainData(value) && ownFieldWrite(name, names),
    )
  )
    return undefined;
  return { object: value, written: true };
}

/** An immutable saved alias retains its mutable source as read at alias initialization. */
function retainedMutableAlias(
  expression: Expression,
  source: Identifier,
  aliases: Set<FrameBinding>,
  binding: FrameBinding,
): { object: ObjectLiteralExpression; written: boolean } | undefined {
  const held = framedHeldValues(source, [], source);
  if (held === undefined) return undefined;
  const values = [...(held.initial === undefined ? [] : [held.initial]), ...held.held];
  const first = values[0];
  if (
    first === undefined ||
    values.some((value) => value.value !== first.value || value.keys.length > 0)
  )
    return undefined;
  const object = unwrapped(first.value);
  if (!isObjectLiteralExpression(object)) return undefined;
  aliases.add(binding);
  if (argumentArrayExposed(expression, aliases, wholeWrite)) return undefined;
  return { object, written: false };
}

/** Only plain own data fields can exclude setter interception of a written key. */
function plainData(object: ObjectLiteralExpression): boolean {
  return object.properties.every(
    (property) => isPropertyAssignment(property) || isShorthandPropertyAssignment(property),
  );
}

/** Definite own data writes keep their original key position without exposing the object. */
function ownFieldWrite(name: Identifier, names: readonly string[]): boolean {
  const member = name.parent;
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    member.expression !== name
  )
    return false;
  const key = frameMemberName(member);
  const assignment = member.parent;
  return (
    key !== undefined &&
    names.includes(key) &&
    isBinaryExpression(assignment) &&
    assignment.left === member &&
    assignment.operatorToken.kind === SyntaxKind.EqualsToken
  );
}

/** Existing per-field history resolves known literal slots at the original enumeration read. */
function writtenSelection(
  name: Identifier,
  object: ObjectLiteralExpression,
  index: string | undefined,
  rest: RegexpSelection['keys'],
): readonly RegexpSelection[] | undefined {
  const names = framedEnumeratedKeys(object);
  if (names === undefined) return undefined;
  const chosen = index === undefined ? names : names.slice(Number(index), Number(index) + 1);
  const found: RegexpSelection[] = [];
  for (const key of chosen) {
    const held = framedHeldValues(name, [key], name);
    if (held === undefined) return undefined;
    const candidates = held.initial === undefined ? [...held.held] : [held.initial, ...held.held];
    for (const value of candidates) {
      found.push({ value: value.value, keys: [...value.keys, ...rest] });
      if (found.length > LIMIT) return undefined;
    }
  }
  return found;
}

/** A local mutable binding keeps an exact literal when its only prior replacement is known. */
function mutableObject(
  expression: Expression,
): { object: ObjectLiteralExpression; written: boolean } | undefined {
  if (!isIdentifier(expression)) return undefined;
  const selected = frameBindingOf(expression);
  if (
    selected === undefined ||
    selected.keys.length > 0 ||
    !isVariableDeclaration(selected.binding)
  )
    return undefined;
  const held = framedHeldValues(expression, [], expression);
  if (held === undefined) return undefined;
  const values = [...(held.initial === undefined ? [] : [held.initial]), ...held.held];
  const only = values[0];
  if (
    only === undefined ||
    values.some((value) => value.value !== only.value || value.keys.length > 0)
  )
    return undefined;
  const object = unwrapped(only.value);
  if (!isObjectLiteralExpression(object)) return undefined;
  const names = framedEnumeratedKeys(object);
  if (names === undefined) return undefined;
  const aliases = new Set<FrameBinding>([selected.binding]);
  if (
    argumentArrayExposed(
      expression,
      aliases,
      (name) => (plainData(object) && ownFieldWrite(name, names)) || wholeWrite(name),
    )
  )
    return undefined;
  return { object, written: true };
}

/** A direct whole-binding assignment does not expose the assigned object. */
function wholeWrite(name: Identifier): boolean {
  const parent = name.parent;
  return (
    isBinaryExpression(parent) &&
    parent.left === name &&
    parent.operatorToken.kind === SyntaxKind.EqualsToken
  );
}
