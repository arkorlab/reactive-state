import {
  type ClassDeclaration,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import type { Keys } from './write-declarations.ts';
import { outermost } from './write-handed-bound.ts';
import { declaredName, isStatic, lineOf } from './write-handed-classes.ts';
import { type Callees, type Resolved, sameNode } from './write-handed-formals.ts';
import { outsideOf, type Sight } from './write-handed-importers.ts';
import { referencesOf } from './write-handed-references.ts';
import { membersGiven, staticMembersGiven } from './write-members.ts';
import { writtenBy } from './written.ts';

/**
 * Whether a class's prototype lacks a member (`write-handed-callees.ts`): no class of its line
 * declares a method or an accessor by its name — an instance field is no prototype member — and no
 * code may give its prototype one.
 */

/**
 * Whether `C.prototype[name]`, of `made` a class its module declares and does not export, holds no
 * function: no class of its line (`lineOf`) declares a method, an accessor or a key it computes by
 * that name on its prototype, the line reads to its end, and code reads `made` but to construct it,
 * test an instance of it, read a static member or a member of its prototype, writing none of the
 * prototype's, nor handing the prototype on.
 */
export function prototypeLacks(made: ClassDeclaration, name: string, callees: Callees): boolean {
  const line = lineOf(made, callees);
  const last = line.at(-1);
  const extended = last?.heritageClauses?.some(
    (clause) => clause.token === SyntaxKind.ExtendsKeyword,
  );
  if (extended === true) return false;
  const declares = line.some((each) => {
    return each.members.some((member) => {
      if (isStatic(member)) return false;
      const declared = declaredName(member);
      if (declared === null) return true;
      const runs =
        isMethodDeclaration(member) ||
        isGetAccessorDeclaration(member) ||
        isSetAccessorDeclaration(member);
      return runs && declared === name;
    });
  });
  return !declares && line.every((each) => untouched(each));
}

/** Whether code reads `made` — a class declaration its module does not export — but to construct it, read a static member, or read members of its prototype. */
function untouched(made: Node): boolean {
  if (!isClassDeclaration(made) || made.name === undefined) return false;
  const modifiers = made.modifiers ?? [];
  if (modifiers.some((each) => each.kind === SyntaxKind.ExportKeyword)) return false;
  const bound = { name: made.name, declaration: made, scope: made.getSourceFile() };
  return referencesOf(bound).every((use) => {
    const at = outermost(use);
    const { parent } = at;
    if (isNewExpression(parent) && sameNode(parent.expression, at)) return true;
    if (isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword)
      return sameNode(parent.right, at);
    const member = isPropertyAccessExpression(parent) || isElementAccessExpression(parent);
    if (!member || !sameNode(parent.expression, at)) return false;
    if (frameMemberName(parent) !== 'prototype') return !written(parent);
    return prototypeRead(parent);
  });
}

/** Whether `prototype`, `C.prototype`, is read but to read a member off it, which no code writes. */
function prototypeRead(prototype: Node): boolean {
  const at = outermost(prototype);
  const { parent } = at;
  const member = isPropertyAccessExpression(parent) || isElementAccessExpression(parent);
  return member && sameNode(parent.expression, at) && !written(parent);
}

/** Whether code writes `member`, a member a read reads. */
function written(member: Node): boolean {
  const outer = outermost(member);
  return sameNode(writtenBy(outer.parent), outer);
}

/** Code this does not read. */
const UNREAD: Resolved = { functions: [], unread: true };

/**
 * What code gives `made`'s prototype by `name` — or, of `statics`, `made` itself — besides what it
 * declares: `C.prototype.read = …`, `Object.assign` and `Object.defineProperty` of it, in its
 * module and, through their imports, in others (`outsideOf`): the functions it writes there.
 * Unread where it gives one this does not read, by a key it cannot read, a prototype whole, or
 * where code hands the prototype on. `undefined` where code gives none.
 */
export function givenOn(
  made: ClassLikeDeclaration,
  name: string,
  statics: boolean,
  sight: Sight,
): Resolved | undefined {
  const named = nameOfClass(made);
  if (named === undefined) return undefined;
  const outside = outsideOf(named, sight);
  if (outside.open || (!statics && prototypeHandedOn(named, made))) return UNREAD;
  const given = [...membersGiven(named), ...staticMembersGiven(made), ...outside.given].flatMap(
    ({ path, value }) => {
      const keys = statics ? path : besidePrototype(path);
      return keys === undefined ? [] : givenAt(keys, value, name);
    },
  );
  if (given.length === 0) return undefined;
  const functions = given.map((value) =>
    value === undefined ? undefined : writtenFunction(value),
  );
  if (functions.includes(undefined)) return UNREAD;
  return { functions: functions.filter((fn) => fn !== undefined), unread: false };
}

/** The keys past a class's `prototype` a path read off the class reads; `undefined` of another. */
function besidePrototype(path: Keys): Keys | undefined {
  return path[0] === 'prototype' ? path.slice(1) : undefined;
}

/**
 * What `value`, given at `keys` off a prototype, gives it by `name`: itself, at that name or a key
 * this cannot read; what this does not read — `undefined` — of the prototype whole, its own
 * prototype, or a member within that one; none of another member.
 */
function givenAt(keys: Keys, value: Expression, name: string): readonly (Expression | undefined)[] {
  const [key] = keys;
  if (key === '__proto__' || keys.length === 0) return [undefined];
  if (key !== undefined && key !== name) return [];
  return [keys.length === 1 ? value : undefined];
}

/** The name code reads `made` by: a declaration's, a `const`'s that holds it as written. */
function nameOfClass(made: ClassLikeDeclaration): Identifier | undefined {
  if (isClassDeclaration(made)) return made.name;
  const holder = outermost(made).parent;
  return isVariableDeclaration(holder) && isIdentifier(holder.name) ? holder.name : undefined;
}

/** `value`, a function the code writes there, as it is. */
function writtenFunction(value: Expression): Node | undefined {
  const at = unwrapped(value);
  return isFunctionExpression(at) || isArrowFunction(at) ? at : undefined;
}

/** Whether code reads `named`'s prototype but to read or write a member off it: hands it on whole. */
function prototypeHandedOn(named: Identifier, made: ClassLikeDeclaration): boolean {
  const declaration = isClassDeclaration(made) ? made : outermost(made).parent;
  if (!isClassDeclaration(declaration) && !isVariableDeclaration(declaration)) return true;
  const bound = { name: named, declaration, scope: named.getSourceFile() };
  return referencesOf(bound).some((use) => {
    const at = outermost(use);
    const { parent } = at;
    const member = isPropertyAccessExpression(parent) || isElementAccessExpression(parent);
    if (!member || !sameNode(parent.expression, at) || frameMemberName(parent) !== 'prototype')
      return false;
    const prototype = outermost(parent);
    const off = prototype.parent;
    const read = isPropertyAccessExpression(off) || isElementAccessExpression(off);
    return !read || !sameNode(off.expression, prototype);
  });
}
