import {
  type ClassElement,
  type ClassLikeDeclaration,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isExportAssignment,
  isExportDeclaration,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNamedExports,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  isVariableDeclaration,
  isVoidExpression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { memberRead, outermost, usesOf } from './write-handed-bound.ts';
import { declaredName, isStatic, lineOf } from './write-handed-classes.ts';
import { type Callees, sameNode } from './write-handed-formals.ts';
import { referencesOf } from './write-handed-references.ts';
import { writtenBy } from './written.ts';

/**
 * What a call of a method of `this` or `super` may run (`thisMethods`), for what a call hands on.
 * `super.m()` runs the first `m` the classes the class around it extends declare. `this.m()` runs
 * the first `m` the class and its bases declare only where no other class may stand in for it: one
 * no code but a `new` of it and a read of a static member off it names — none it is exported by,
 * extended by or handed to — and whose classes neither assign that member of `this` nor hand `this`
 * on whole. An instance must also stay local and be read alone. Otherwise, or where a class
 * declares the name as a field, an accessor or a key it computes, what it runs may be code the
 * compile does not read (`open`).
 */

/** The functions a call of a method of `this` or `super` may run, or whether code out of sight may supply it. */
export interface ThisMethods {
  readonly functions: readonly Node[];
  readonly open: boolean;
}

/** What `this` or `super` names where no class the compile reads declares it. */
export const NO_METHODS: ThisMethods = { functions: [], open: false };

const OPEN: ThisMethods = { functions: [], open: true };

/** Whether `node` is a method or an accessor of an object the code writes, whose `this` is what it is called on. */
function objectMember(node: Node): boolean {
  const member =
    isMethodDeclaration(node) || isGetAccessorDeclaration(node) || isSetAccessorDeclaration(node);
  return member && isObjectLiteralExpression(node.parent);
}

/**
 * The class `node` stands in, as `this` reads it: none past a function of its own but an arrow,
 * nor past a method of an object, whose `this` is what it is called on.
 */
function enclosingClass(node: Node): ClassLikeDeclaration | undefined {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (isClassDeclaration(at) || isClassExpression(at)) return at;
    if (isFunctionExpression(at) || at.kind === SyntaxKind.FunctionDeclaration) return undefined;
    if (objectMember(at)) return undefined;
  }
  return undefined;
}

/** Whether `node` stands in a static member of the class around it, where `this` is the class. */
function inStatic(node: Node): boolean {
  for (let at = node.parent; !isSourceFile(at); at = at.parent)
    if (isClassDeclaration(at.parent) || isClassExpression(at.parent)) return isStatic(at);
  return false;
}

/**
 * What `made` declares by `name`: a method with a body, or a field that holds a function as it is
 * written; open where a field holds anything else, an accessor or a computed key may be it;
 * `undefined` where it declares none.
 */
function declared(
  made: ClassLikeDeclaration,
  name: string,
  statics: boolean,
): ThisMethods | undefined {
  let found: ThisMethods | undefined;
  for (const member of made.members) {
    if (isStatic(member) !== statics) continue;
    const declaredAs = declaredName(member);
    if (declaredAs === null) return OPEN;
    // An overload's signature, which runs nothing, gives way to the body it declares.
    const signature = isMethodDeclaration(member) && member.body === undefined;
    if (declaredAs !== name || signature) continue;
    found = memberFunction(member);
    if (found.open) return found;
  }
  return found;
}

/** The function a class member declares: a method, or a field's function as it is written; open of any other. */
function memberFunction(member: ClassElement): ThisMethods {
  if (isMethodDeclaration(member)) return { functions: [member], open: false };
  const value = isPropertyDeclaration(member) ? member.initializer : undefined;
  return value !== undefined && (isArrowFunction(value) || isFunctionExpression(value))
    ? { functions: [value], open: false }
    : OPEN;
}

/** Whether `source` exports what `name` names, under any name, or whole. */
function exportsName(source: SourceFile, name: string): boolean {
  return source.statements.some((statement) => {
    if (isExportAssignment(statement)) {
      const value = unwrapped(statement.expression);
      return isIdentifier(value) && value.text === name;
    }
    if (!isExportDeclaration(statement) || statement.moduleSpecifier !== undefined) return false;
    const clause = statement.exportClause;
    return (
      clause !== undefined &&
      isNamedExports(clause) &&
      clause.elements.some((each) => (each.propertyName ?? each.name).text === name)
    );
  });
}

/** Whether a constructed instance is only discarded or used through read-only member access. */
function closedConstruction(made: Node): boolean {
  return (
    usesOf(made)?.every((use) => {
      const { parent } = outermost(use);
      return isExpressionStatement(parent) || isVoidExpression(parent) || memberRead(use);
    }) ?? false
  );
}

/** Whether `use` reads a static member or constructs an instance whose methods remain known. */
function closedUse(use: Node, statics: boolean): boolean {
  const at = outermost(use);
  const { parent } = at;
  if (isNewExpression(parent) && parent.expression === at)
    return statics || closedConstruction(parent);
  if (isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword)
    return parent.right === at;
  if (!memberRead(at)) return false;
  // A key the compile cannot name may be `prototype`.
  const name =
    isPropertyAccessExpression(parent) || isElementAccessExpression(parent)
      ? frameMemberName(parent)
      : undefined;
  return name !== undefined && name !== 'prototype';
}

/** Whether `node` names what `declaration` binds anywhere in it. */
function namesIn(node: Node, declaration: Node): boolean {
  if (isIdentifier(node)) return sameNode(frameDeclarationOf(node), declaration);
  let found = false;
  node.forEachChild((child) => {
    found ||= namesIn(child, declaration);
  });
  return found;
}

/**
 * Whether a class of `source` extends what `declaration` binds: an `extends` clause names it,
 * which the reads of the name, read past type positions, do not see.
 */
function extendedIn(source: SourceFile, declaration: Node): boolean {
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isClassDeclaration(node) || isClassExpression(node)) {
      const base = node.heritageClauses
        ?.find((clause) => clause.token === SyntaxKind.ExtendsKeyword)
        ?.types.at(0);
      const extended =
        base !== undefined &&
        isExpressionWithTypeArguments(base) &&
        namesIn(base.expression, declaration);
      if (extended) return true;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/**
 * Whether no class but `made` may stand in for `this` within it: it is no export, and code names
 * it but to construct it or read a static member off it — none extends it, none is handed it. For
 * instance methods, the constructions also have to leave their methods intact.
 */
function closed(made: ClassLikeDeclaration, statics: boolean): boolean {
  const modifiers = (made as { readonly modifiers?: readonly Node[] }).modifiers ?? [];
  if (modifiers.some((each) => each.kind === SyntaxKind.ExportKeyword)) return false;
  let declaration: Node | undefined;
  if (isClassDeclaration(made)) declaration = made;
  else {
    if (made.name !== undefined && exposesInnerName(made, made.name, statics)) return false;
    const holder = outermost(made).parent;
    if (!isVariableDeclaration(holder) || !isIdentifier(holder.name)) return false;
    if (constantInitializer(holder.name) === undefined) return false;
    declaration = holder;
  }
  const name = (declaration as { readonly name?: Node }).name;
  if (name === undefined || !isIdentifier(name)) return false;
  const source = made.getSourceFile();
  if (exportsName(source, name.text) || extendedIn(source, declaration)) return false;
  const bound = {
    name,
    declaration: declaration as never,
    path: [],
    scope: source,
  };
  return referencesOf(bound).every((use) => closedUse(use, statics));
}

/** Reads of an inner class-expression name may keep or extend it independently of its holder. */
function exposesInnerName(made: ClassLikeDeclaration, name: Identifier, statics: boolean): boolean {
  const pending: Node[] = [made];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (
      node !== name &&
      isIdentifier(node) &&
      node.text === name.text &&
      readsBinding(node) &&
      !closedUse(node, statics)
    )
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/**
 * Whether a class's own code assigns the member `name` of `this`, or one under a key it computes,
 * or hands `this` on whole, which may assign it: in its members and the arrows within them.
 */
function replacesOwn(made: ClassLikeDeclaration, name: string): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found) return;
    if (node.kind === SyntaxKind.ThisKeyword) {
      const at = outermost(node);
      const member = at.parent;
      const read = isPropertyAccessExpression(member) || isElementAccessExpression(member);
      if (!read || member.expression !== at) {
        found = true;
        return;
      }
      const key = frameMemberName(member);
      const outer = outermost(member);
      found = (key === undefined || key === name) && writtenBy(outer.parent) === outer;
      return;
    }
    // A function or a class of its own, or a method of an object, has a `this` of its own.
    const own =
      isFunctionExpression(node) ||
      node.kind === SyntaxKind.FunctionDeclaration ||
      isClassDeclaration(node) ||
      isClassExpression(node) ||
      objectMember(node);
    if (!own) node.forEachChild(visit);
  };
  for (const member of made.members) member.forEachChild(visit);
  return found;
}

/**
 * What a call of `name` off `this` or, where `superCall`, `super` may run at `at`, a callee: the
 * first declaration of the classes it dispatches to, or open where code out of sight may supply it.
 */
export function thisMethods(
  at: Node,
  superCall: boolean,
  name: string,
  callees: Callees,
): ThisMethods {
  const own = enclosingClass(at);
  if (own === undefined) return NO_METHODS;
  const line = lineOf(own, callees);
  const statics = inStatic(at);
  if (!superCall && (!closed(own, statics) || line.some((each) => replacesOwn(each, name))))
    return OPEN;
  const dispatched = superCall ? line.slice(1) : line;
  // What code gives a prototype by that name past the declaration may run as well (`givenOn`).
  const given: Node[] = [];
  for (const made of dispatched) {
    const replaced = callees.givenOn(made, name, statics);
    if (replaced?.unread === true) return OPEN;
    given.push(...(replaced?.functions ?? []));
    const found = declared(made, name, statics);
    if (found !== undefined)
      return found.open ? found : { functions: [...given, ...found.functions], open: false };
  }
  return given.length > 0 ? { functions: given, open: false } : NO_METHODS;
}
