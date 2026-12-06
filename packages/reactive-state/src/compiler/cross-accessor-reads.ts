import {
  type AccessorDeclaration,
  type ElementAccessExpression,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isForInStatement,
  isForOfStatement,
  isGetAccessorDeclaration,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { keyOf } from './class-member-entries.ts';
import { frameMemberName } from './framed-bindings.ts';

const ACCESSORS = new WeakMap<SourceFile, readonly AccessorDeclaration[]>();

/** The getters and setters one source file declares, in a class or an object literal, listed once per file. */
function accessorsOf(file: SourceFile): readonly AccessorDeclaration[] {
  const known = ACCESSORS.get(file);
  if (known !== undefined) return known;
  const found: AccessorDeclaration[] = [];
  const visit = (node: Node): void => {
    if (isGetAccessorDeclaration(node) || isSetAccessorDeclaration(node)) found.push(node);
    node.forEachChild(visit);
  };
  visit(file);
  ACCESSORS.set(file, found);
  return found;
}

/** The syntax a pattern or a literal makes around an access it contains, past which a write is read. */
function isWrapper(parent: Node, child: Node): boolean {
  return (
    isParenthesizedExpression(parent) ||
    isAsExpression(parent) ||
    isSatisfiesExpression(parent) ||
    isNonNullExpression(parent) ||
    isTypeAssertion(parent) ||
    isArrayLiteralExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isSpreadElement(parent) ||
    isSpreadAssignment(parent) ||
    isShorthandPropertyAssignment(parent) ||
    (isPropertyAssignment(parent) && parent.initializer === child)
  );
}

/** What an assignment operator does to its left side: a plain `=` runs its setter, a compound one both. */
function assignmentKind(kind: SyntaxKind, direct: boolean): 'get' | 'set' | 'both' {
  if (kind === SyntaxKind.EqualsToken) return direct ? 'set' : 'both';
  return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment ? 'both' : 'get';
}

/**
 * Which accessors an access runs: the getter where it only reads the member, the setter where a plain
 * `=` assigns it, and both elsewhere (a compound assignment, an update, a pattern or loop head target).
 */
function accessorKind(access: Node): 'get' | 'set' | 'both' {
  let at = access;
  while (isWrapper(at.parent, at)) at = at.parent;
  const { parent } = at;
  if (isBinaryExpression(parent) && parent.left === at) {
    return assignmentKind(parent.operatorToken.kind, at === access);
  }
  if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) {
    const update =
      parent.operator === SyntaxKind.PlusPlusToken ||
      parent.operator === SyntaxKind.MinusMinusToken;
    return update ? 'both' : 'get';
  }
  return (isForInStatement(parent) || isForOfStatement(parent)) && parent.initializer === at
    ? 'both'
    : 'get';
}

/**
 * The accessors an access of a member may run: the getters and setters of its file that name it, or
 * every one of them for a key the code does not show. A getter's body runs where the property is
 * read, and a setter's where it is assigned, though neither is called.
 */
export function accessorsRead(
  access: PropertyAccessExpression | ElementAccessExpression,
): readonly AccessorDeclaration[] {
  const accessors = accessorsOf(access.getSourceFile());
  if (accessors.length === 0) return accessors;
  const key = isPropertyAccessExpression(access) ? keyOf(access.name) : frameMemberName(access);
  const kind = accessorKind(access);
  return accessors.filter((accessor) => {
    const named = keyOf(accessor.name);
    const runs = kind === 'both' || (kind === 'get') === isGetAccessorDeclaration(accessor);
    return runs && (key === undefined || named === undefined || named === key);
  });
}
