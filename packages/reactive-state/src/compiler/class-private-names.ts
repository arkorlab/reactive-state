import {
  type ClassLikeDeclaration,
  isClassDeclaration,
  isClassExpression,
  isGetAccessorDeclaration,
  isHeritageClause,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  type Node,
  type PrivateIdentifier,
} from 'typescript/ast';

interface PrivateSelector {
  readonly key: string;
  readonly owner: ClassLikeDeclaration;
}

const PRIVATE_NAMES = new WeakMap<ClassLikeDeclaration, ReadonlyMap<string, PrivateSelector>>();

/** Private declarations from the entire class are visible throughout its members. */
function declaredPrivateNames(owner: ClassLikeDeclaration): ReadonlyMap<string, PrivateSelector> {
  const known = PRIVATE_NAMES.get(owner);
  if (known !== undefined) return known;
  const names = new Map<string, PrivateSelector>();
  for (const member of owner.members) {
    if (
      !isPropertyDeclaration(member) &&
      !isMethodDeclaration(member) &&
      !isGetAccessorDeclaration(member) &&
      !isSetAccessorDeclaration(member)
    )
      continue;
    const { name } = member;
    if (isPrivateIdentifier(name))
      names.set(name.text, { key: `${name.text}@${owner.pos}`, owner });
  }
  PRIVATE_NAMES.set(owner, names);
  return names;
}

/** Resolve an inner class's private reference in its lexical environment, including heritage. */
export function privateSelector(name: PrivateIdentifier): PrivateSelector | undefined {
  let child: Node = name;
  for (let owner = name.parent; !isSourceFile(owner); child = owner, owner = owner.parent) {
    if ((!isClassDeclaration(owner) && !isClassExpression(owner)) || isHeritageClause(child))
      continue;
    const declared = declaredPrivateNames(owner).get(name.text);
    if (declared !== undefined) return declared;
  }
  return undefined;
}
