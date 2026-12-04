import {
  type Expression,
  isArrowFunction,
  isExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { isPrototypeEntry, prototypeInitializer } from './exported-prototypes.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { callableAnswers } from './write-call-returns.ts';
import { assignedCreatedValues } from './write-created-assignments.ts';
import { memberName } from './write-declarations.ts';

/** The own data values and source-known getter results installed by native Object.create. */

interface CreatedMember {
  readonly value: Expression;
  readonly path: readonly string[];
  readonly returned?: true;
  readonly receiver?: true;
}

interface PendingMember {
  readonly value: Node;
  readonly inherited: boolean;
}

/** A fixed selected property consumes its descriptor-map key, leaving the value's member path. */
export function createdMembers(
  descriptors: Expression,
  path: readonly string[],
  point: Node,
): readonly CreatedMember[] {
  const [key, ...rest] = path;
  const members: CreatedMember[] = [];
  for (const descriptor of selectedMembers(descriptors, key, false, point))
    for (const value of memberValues(descriptor))
      members.push(...descriptorMembers(value, rest, isGetAccessorDeclaration(descriptor), point));
  if (key !== undefined) {
    for (const value of assignedCreatedValues(descriptors, [key, 'value'], point))
      members.push({ value, path: rest });
    for (const getter of assignedCreatedValues(descriptors, [key, 'get'], point))
      members.push(...getterMembers(getter, rest));
  }
  return members;
}

/** A single native definition uses its original descriptor without a synthetic descriptor map. */
export function createdDescriptorMembers(
  descriptor: Expression,
  path: readonly string[],
  point: Node,
): readonly CreatedMember[] {
  return descriptorMembers(descriptor, path, false, point);
}

/** A native field read invokes its source getter; ordinary entries retain their original node. */
function memberValues(value: Node): readonly Node[] {
  return isGetAccessorDeclaration(value) ? callableAnswers(value) : [value];
}

/** Data and getter fields retain the result-view marker of a descriptor-producing accessor. */
function descriptorMembers(
  descriptor: Node,
  path: readonly string[],
  returned: boolean,
  point: Node,
): readonly CreatedMember[] {
  const members: CreatedMember[] = [];
  for (const field of selectedMembers(descriptor, 'value', true, point)) {
    const fromGetter = returned || isGetAccessorDeclaration(field);
    for (const value of memberValues(field)) {
      if (isExpression(value))
        members.push({ value, path, ...(fromGetter && { returned: true as const }) });
    }
  }
  for (const getter of selectedMembers(descriptor, 'get', true, point))
    members.push(...getterMembers(getter, path));
  return members;
}

/** A get-field accessor supplies the function before the installed getter answers its holder. */
function getterMembers(getter: Node, path: readonly string[]): readonly CreatedMember[] {
  const members: CreatedMember[] = [];
  for (const source of memberValues(getter))
    for (const fn of functionSources(source).functions)
      for (const value of callableAnswers(fn))
        members.push({
          value,
          path,
          returned: true,
          ...(!isArrowFunction(fn) && { receiver: true as const }),
        });
  return members;
}

/** A whole immutable lexical alias preserves its descriptor map or individual descriptor. */
function constantInitializer(value: Node): Expression | undefined {
  if (!isIdentifier(value)) return undefined;
  const declared = frameDeclarationOf(value);
  if (declared === undefined || !isVariableDeclaration(declared) || !isIdentifier(declared.name))
    return undefined;
  const statement = declared.parent.parent;
  return isVariableStatement(statement) &&
    /^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
    ? declared.initializer
    : undefined;
}

/** A map contributes own selected entries; a literal prototype initializer contributes none. */
function selectsOwnDescriptor(
  property: ObjectLiteralElementLike,
  key: string | undefined,
): boolean {
  if (isSpreadAssignment(property) || isPrototypeEntry(property)) return false;
  const named = memberName(property.name);
  return key === undefined || named === undefined || named === key;
}

/** A definite own field, including a copied literal field, shadows an inherited descriptor field. */
function ownsField(value: Node, key: string | undefined): boolean {
  if (key === undefined) return false;
  const pending: Node[] = [value];
  const seen = new Set<Node>();
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const source = isExpression(at) ? unwrapped(at) : at;
    if (seen.has(source)) continue;
    seen.add(source);
    const initial = constantInitializer(source);
    if (initial !== undefined) pending.push(initial);
    if (!isObjectLiteralExpression(source)) continue;
    if (ownsLiteralField(source.properties, key, pending)) return true;
  }
  return false;
}

/** Literal spread entries participate in own-field shadowing; prototype entries do not. */
function ownsLiteralField(
  properties: readonly ObjectLiteralElementLike[],
  key: string,
  pending: Node[],
): boolean {
  for (const property of properties) {
    if (isSpreadAssignment(property)) pending.push(property.expression);
    else if (!isPrototypeEntry(property) && memberName(property.name) === key) return true;
  }
  return false;
}

/** The same source may be selected with inherited fields or only its copied own entries. */
function newlySelected(source: Node, inherited: boolean, seen: Map<Node, Set<boolean>>): boolean {
  const modes = seen.get(source) ?? new Set<boolean>();
  if (modes.has(inherited)) return false;
  modes.add(inherited);
  seen.set(source, modes);
  return true;
}

/** Original source nodes preserve declaration identity through finite aliases and literal spreads. */
function selectedMembers(
  value: Node,
  key: string | undefined,
  inherited: boolean,
  point: Node,
): readonly Node[] {
  const pending: PendingMember[] = [{ value, inherited }];
  const seen = new Map<Node, Set<boolean>>();
  const members: Node[] = [];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const source = isExpression(at.value) ? unwrapped(at.value) : at.value;
    if (!newlySelected(source, at.inherited, seen)) continue;
    if (key !== undefined) members.push(...assignedCreatedValues(source, [key], point));
    const initial = constantInitializer(source);
    if (initial !== undefined) {
      pending.push({ value: initial, inherited: at.inherited });
      continue;
    }
    if (!isObjectLiteralExpression(source)) continue;
    collectOwnMembers(source.properties, key, pending, members);
    const prototype = inheritedDescriptor(source, key, at.inherited);
    if (prototype !== undefined) pending.push({ value: prototype, inherited: true });
  }
  return members;
}

/** An inherited-field selection keeps only its unshadowed original literal prototype. */
function inheritedDescriptor(
  source: ObjectLiteralExpression,
  key: string | undefined,
  inherited: boolean,
): Expression | undefined {
  if (!inherited) return undefined;
  const prototype = prototypeInitializer(source);
  if (prototype === undefined) return undefined;
  return ownsField(source, key) ? undefined : prototype;
}

/** Literal own entries and spread sources retain their original selection and traversal order. */
function collectOwnMembers(
  properties: readonly ObjectLiteralElementLike[],
  key: string | undefined,
  pending: PendingMember[],
  members: Node[],
): void {
  let setter = false;
  for (const property of properties.toReversed()) {
    if (isSpreadAssignment(property)) {
      if (spreadClosesSelection(property.expression, key, setter, pending)) break;
      continue;
    }
    if (!selectsOwnDescriptor(property, key)) continue;
    const exact = key !== undefined && memberName(property.name) === key;
    if (exact && isSetAccessorDeclaration(property)) {
      setter = true;
      continue;
    }
    collectDescriptor(property, setter, members);
    if (exact) break;
  }
}

/** A spread installs data; it cannot supply a getter for a later setter. */
function spreadClosesSelection(
  value: Expression,
  key: string | undefined,
  setter: boolean,
  pending: PendingMember[],
): boolean {
  if (!setter) pending.push({ value, inherited: false });
  return ownsField(value, key);
}

/** The installed value or accessor from one selected literal entry. */
function collectDescriptor(
  property: ObjectLiteralElementLike,
  setter: boolean,
  members: Node[],
): void {
  if (setter && !isGetAccessorDeclaration(property)) return;
  if (isPropertyAssignment(property)) members.push(property.initializer);
  else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
    members.push(property.name);
  else if (isMethodDeclaration(property) || isGetAccessorDeclaration(property))
    members.push(property);
}
