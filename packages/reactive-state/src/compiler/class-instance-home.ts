import {
  type ClassLikeDeclaration,
  type ConstructorDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isDecorator,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isHeritageClause,
  isMethodDeclaration,
  isParameterDeclaration,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  type MethodDeclaration,
  type Node,
  type PropertyDeclaration,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

type HomeMember =
  | GetAccessorDeclaration
  | SetAccessorDeclaration
  | MethodDeclaration
  | PropertyDeclaration
  | ConstructorDeclaration;
export interface InstanceHome {
  readonly owner: ClassLikeDeclaration;
  readonly member: HomeMember;
}

/** A function or class that introduces its own this binding, excluding lexical arrows. */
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

/** The nearest function or class that binds this, across any nested lexical arrows. */
export function thisOwner(node: Node): Node | undefined {
  for (
    let child = node, each = node.parent;
    each.kind !== SyntaxKind.SourceFile;
    child = each, each = each.parent
  )
    if (ownsThis(each) && !isHeritageClause(child)) return each;
  return undefined;
}

/** Original class instance homes are shared by lexical super and this, with caller kinds gated separately. */
export function instanceHomeOf(node: Expression): InstanceHome | undefined {
  let child: Node = node;
  while (child.parent.kind !== SyntaxKind.SourceFile) {
    const parent = child.parent;
    const at = isParameterDeclaration(parent) && isDecorator(child) ? parent.parent : parent;
    if (closesInstanceHome(at, child)) return undefined;
    if (!homeMember(at)) {
      child = at;
      continue;
    }
    const owner = at.parent;
    if (isComputedPropertyName(child) || isDecorator(child)) {
      child = owner;
      continue;
    }
    if (!isClassDeclaration(owner) && !isClassExpression(owner)) return undefined;
    return at.modifiers?.some((each) => each.kind === SyntaxKind.StaticKeyword) === true
      ? undefined
      : { owner, member: at };
  }
  return undefined;
}

/** A class heritage clause or decorator runs in the enclosing receiver binding. */
function closesInstanceHome(node: Node, child: Node): boolean {
  if (isClassDeclaration(node) || isClassExpression(node))
    return !isHeritageClause(child) && !isDecorator(child);
  return (
    node.kind === SyntaxKind.ClassStaticBlockDeclaration ||
    isFunctionDeclaration(node) ||
    isFunctionExpression(node)
  );
}

/** Only original class entries establish a lexical instance home. */
function homeMember(node: Node): node is HomeMember {
  return (
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isMethodDeclaration(node) ||
    isPropertyDeclaration(node) ||
    isConstructorDeclaration(node)
  );
}
