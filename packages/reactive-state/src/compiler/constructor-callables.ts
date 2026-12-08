import {
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isElementAccessExpression,
  isFunctionExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isStringLiteral,
  type Node,
  type PropertyName,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-instance-home.ts';
import { privateSelector } from './class-private-names.ts';
import { methodBodies } from './method-bodies.ts';

/**
 * The functions a constructor installs on the instance, `this.bump = () => { … }` or `this['bump'] =
 * function () { … }`, each one more body the name may hold, beside what it held: the constructor may
 * return before the assignment, wrap the method it replaces, or assign on a path that does not run, so
 * an install never takes a body away. A value that is no function written there leaves what the name
 * held, and the functions the constructor defines, which run later, install nothing. With
 * `publicOnly`, a `this.#name` install is none of the instance's public methods.
 */
export function constructorCallables(
  declared: ClassLikeDeclaration,
  methods: Map<string, Node | readonly Node[]>,
  publicOnly = false,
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
      const key = installedKey(unwrapped(node.left), publicOnly);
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
function installedKey(target: Expression, publicOnly: boolean): string | undefined {
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) {
    return undefined;
  }
  if (target.expression.kind !== SyntaxKind.ThisKeyword) {
    return undefined;
  }
  if (isPropertyAccessExpression(target))
    return publicOnly && isPrivateIdentifier(target.name) ? undefined : keyOf(target.name);
  return literalKey(unwrapped(target.argumentExpression));
}

/** A static string, template or numeric property key as its runtime property name. */
function literalKey(node: Node): string | undefined {
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return isNumericLiteral(node) ? String(Number(node.text)) : undefined;
}

/** The name of a member the code writes: of a name, a private one, text, or a number. */
export function keyOf(name: PropertyName | undefined): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  if (isPrivateIdentifier(name)) {
    return privateSelector(name)?.key;
  }
  if (isComputedPropertyName(name)) {
    return literalKey(unwrapped(name.expression));
  }
  return isIdentifier(name) ? name.text : literalKey(name);
}
