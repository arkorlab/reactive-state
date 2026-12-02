import {
  type ClassElement,
  type ClassLikeDeclaration,
  type GetAccessorDeclaration,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPrivateIdentifier,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  isStringLiteral,
  type MethodDeclaration,
  type Node,
  type PrivateIdentifier,
  type PropertyDeclaration,
  type PropertyName,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { hasUnknownMethods, knownMethodNames, uncertainMethods } from './method-uncertainty.ts';

/**
 * The entries a class's own members give its prototype, its instances or itself, in runtime order,
 * as `held-methods.ts` reads a receiver's methods: a method, a field's function, a data entry that
 * shadows a base's — and a getter, whose answer the compile does not follow, so a call of it stays
 * unresolved, as an object literal's getter does (`held-object-methods.ts`).
 */

type ClassMember =
  | GetAccessorDeclaration
  | MethodDeclaration
  | PropertyDeclaration
  | SetAccessorDeclaration;

/** What one class's members give a receiver's methods, so far. */
interface ClassEntries {
  readonly methods: Map<string, Node | readonly Node[]>;
  readonly known: Set<string>;
  readonly getters: Set<string>;
  opaque: boolean;
  unreadGetter: boolean;
}

/** Own prototype entries precede instance fields; a surviving nonfunction also shadows a base. */
export function memberEntries(
  declared: ClassLikeDeclaration,
  methods: Map<string, Node | readonly Node[]>,
  phase: { readonly statics: boolean; readonly fields: boolean },
): void {
  const entries: ClassEntries = {
    methods,
    known: new Set(knownMethodNames(methods)),
    getters: new Set(),
    opaque: hasUnknownMethods(methods),
    unreadGetter: false,
  };
  for (const member of declared.members) {
    if (!inPhase(member, phase)) continue;
    const key = keyOf(member.name);
    if (key === undefined) {
      entries.opaque = true;
      entries.unreadGetter ||= isGetAccessorDeclaration(member);
      entries.known.clear();
      continue;
    }
    memberEntry(member, key, entries);
  }
  if (entries.opaque) uncertainMethods(methods, entries.known);
}

/** Whether `member` gives a runtime entry of the phase read: static or not, fields or not. */
function inPhase(
  member: ClassElement,
  phase: { readonly statics: boolean; readonly fields: boolean },
): member is ClassMember {
  if (
    (!isMethodDeclaration(member) &&
      !isPropertyDeclaration(member) &&
      !isGetAccessorDeclaration(member) &&
      !isSetAccessorDeclaration(member)) ||
    isPropertyDeclaration(member) !== phase.fields ||
    typeOnlyMember(member)
  ) {
    return false;
  }
  const isStatic =
    member.modifiers?.some((each) => each.kind === SyntaxKind.StaticKeyword) === true;
  return isStatic === phase.statics;
}

/** One own entry: a getter, and a setter paired with one, leave a call of the name unresolved. */
function memberEntry(member: ClassMember, key: string, entries: ClassEntries): void {
  if (
    isGetAccessorDeclaration(member) ||
    (isSetAccessorDeclaration(member) &&
      (entries.getters.has(key) || (entries.unreadGetter && !entries.known.has(key))))
  ) {
    entries.getters.add(key);
    entries.methods.set(key, []);
    entries.known.delete(key);
    entries.opaque = true;
    return;
  }
  entries.getters.delete(key);
  const fn =
    isMethodDeclaration(member) || isPropertyDeclaration(member)
      ? memberFunction(member)
      : undefined;
  const opaque = fn?.opaque === true;
  if (opaque) {
    entries.opaque = true;
    entries.known.delete(key);
  } else {
    entries.known.add(key);
  }
  const value = fn?.value;
  if (value === undefined && !opaque) {
    entries.methods.delete(key);
  } else {
    entries.methods.set(key, value ?? []);
  }
}

/** Type-only method signatures, accessors and declared fields emit no runtime entry. */
function typeOnlyMember(member: ClassMember): boolean {
  if (!isPropertyDeclaration(member)) return member.body === undefined;
  return (
    member.modifiers?.some(
      (each) => each.kind === SyntaxKind.DeclareKeyword || each.kind === SyntaxKind.AbstractKeyword,
    ) === true
  );
}

/** A method or field's available function bodies and any unresolved callable alternatives. */
function memberFunction(member: MethodDeclaration | PropertyDeclaration): {
  readonly value: Node | readonly Node[] | undefined;
  readonly opaque: boolean;
} {
  if (isMethodDeclaration(member)) {
    return { value: member, opaque: false };
  }
  const value = member.initializer === undefined ? undefined : unwrapped(member.initializer);
  if (value === undefined || isArrowFunction(value)) {
    return { value, opaque: false };
  }
  const { functions, imports, opaque } = functionSources(value);
  const available = functions.filter((fn) => !isArrowFunction(fn) || fieldOwnsThis(fn, member));
  return {
    value: available.length === 0 ? undefined : available,
    opaque: opaque || imports.length > 0,
  };
}

/** An inline arrow inherits this field's receiver until an ordinary function or class intervenes. */
function fieldOwnsThis(arrow: Node, member: PropertyDeclaration): boolean {
  for (let parent = arrow.parent; parent !== member; parent = parent.parent) {
    if (ownsThis(parent) || isSourceFile(parent)) return false;
  }
  return true;
}

/** The key of a member whose name the code writes directly or with a literal expression. */
export function keyOf(name: PropertyName | undefined): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  if (isPrivateIdentifier(name)) {
    return privateName(name);
  }
  if (isComputedPropertyName(name)) {
    const value = unwrapped(name.expression);
    if (isNumericLiteral(value)) return String(Number(value.text));
    return isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value)
      ? value.text
      : undefined;
  }
  if (isNumericLiteral(name)) return String(Number(name.text));
  return isIdentifier(name) || isStringLiteral(name) ? name.text : undefined;
}

/** Private names belong to their declaring class rather than shadowing a base's same spelling. */
function privateName(name: PrivateIdentifier): string {
  let owner: Node = name.parent;
  while (!isClassDeclaration(owner) && !isClassExpression(owner)) {
    owner = owner.parent;
  }
  return `${name.text}@${owner.pos}`;
}

/** Whether `node` is code of a `this` of its own: a function but an arrow, a class. */
export function ownsThis(node: Node): boolean {
  return (
    isFunctionDeclaration(node) ||
    isFunctionExpression(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isClassDeclaration(node) ||
    isClassExpression(node)
  );
}
