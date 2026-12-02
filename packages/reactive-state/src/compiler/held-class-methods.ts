import {
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  isArrowFunction,
  isBinaryExpression,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isStringLiteral,
  type MethodDeclaration,
  type Node,
  type PropertyDeclaration,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { keyOf, ownsThis } from './class-member-entries.ts';
import { methodBodies } from './method-bodies.ts';

/**
 * What a class defines or installs beside its members, which a receiver's methods are read of
 * (`held-methods.ts`): the functions a constructor installs on the instance, and the code a nested
 * class or function runs where it is defined.
 */

/**
 * The functions a constructor installs on the instance, `this.bump = () => { … }` or `this['bump'] =
 * function () { … }`, each one more body the name may hold, beside what it held: the constructor may
 * return before the assignment, wrap the method it replaces, or assign on a path that does not run, so
 * an install never takes a body away. A value that is no function written there leaves what the name
 * held, and the functions the constructor defines, which run later, install nothing.
 */
export function constructorCallables(
  declared: ClassLikeDeclaration,
  methods: Map<string, Node | readonly Node[]>,
): void {
  const constructor = declared.members.find(
    (member): member is ConstructorDeclaration =>
      isConstructorDeclaration(member) && member.body !== undefined,
  );
  const visit = (node: Node): void => {
    if (isArrowFunction(node) || ownsThis(node)) {
      return;
    }
    if (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken) {
      const key = installedKey(unwrapped(node.left));
      const value = unwrapped(node.right);
      if (key !== undefined && (isArrowFunction(value) || isFunctionExpression(value))) {
        const held = methods.get(key);
        methods.set(key, [...(held === undefined ? [] : methodBodies(held)), value]);
      }
    }
    node.forEachChild(visit);
  };
  constructor?.body?.forEachChild(visit);
}

/** The member `this.name` or `this['name']` names, as text. */
function installedKey(target: Expression): string | undefined {
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) {
    return undefined;
  }
  if (target.expression.kind !== SyntaxKind.ThisKeyword) {
    return undefined;
  }
  return isPropertyAccessExpression(target)
    ? keyOf(target.name)
    : literalKey(unwrapped(target.argumentExpression));
}

/** A static string, template or numeric property key as its runtime property name. */
function literalKey(node: Node): string | undefined {
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return isNumericLiteral(node) ? String(Number(node.text)) : undefined;
}

/**
 * What `node`, code of a `this` of its own, runs where it is defined, with the `this` around it: a
 * class's `extends` expression and its computed member names, a function's or method's computed
 * name — `class extends this.base() {}`, `{ [this.next()]() {} }`.
 */
export function definedExpressions(node: Node): readonly Expression[] {
  if (isClassDeclaration(node) || isClassExpression(node)) {
    return heritageExpressions(node);
  }
  const name =
    isMethodDeclaration(node) || isGetAccessorDeclaration(node) || isSetAccessorDeclaration(node)
      ? node.name
      : undefined;
  return name !== undefined && isComputedPropertyName(name) ? [name.expression] : [];
}

/** A class's `extends` expression, then the computed names of its members. */
function heritageExpressions(declared: ClassLikeDeclaration): readonly Expression[] {
  const found: Expression[] = [];
  const clauses = declared.heritageClauses;
  if (clauses !== undefined) {
    for (const clause of clauses) {
      const types = clause.token === SyntaxKind.ExtendsKeyword ? clause.types : [];
      for (const type of types) {
        if (isExpressionWithTypeArguments(type)) {
          found.push(type.expression);
        }
      }
    }
  }
  return [...found, ...memberNameExpressions(declared)];
}

/** The expressions of the computed names of a class's methods, fields and accessors. */
function memberNameExpressions(declared: ClassLikeDeclaration): readonly Expression[] {
  const found: Expression[] = [];
  for (const member of declared.members) {
    const name = isNamedMember(member) ? member.name : undefined;
    if (name !== undefined && isComputedPropertyName(name)) {
      found.push(name.expression);
    }
  }
  return found;
}

/** Whether `member` is a method, a field or an accessor, which a computed name may name. */
function isNamedMember(
  member: Node,
): member is
  | GetAccessorDeclaration
  | MethodDeclaration
  | PropertyDeclaration
  | SetAccessorDeclaration {
  return (
    isMethodDeclaration(member) ||
    isPropertyDeclaration(member) ||
    isGetAccessorDeclaration(member) ||
    isSetAccessorDeclaration(member)
  );
}
