import {
  type Identifier,
  type IndexedAccessTypeNode,
  isConstructorTypeNode,
  isFunctionTypeNode,
  isIdentifier,
  isIndexedAccessTypeNode,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isLiteralTypeNode,
  isParenthesizedTypeNode,
  isPropertySignatureDeclaration,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeParameterDeclaration,
  isTypeQueryNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  SyntaxKind,
  type TypeElement,
  type TypeNode,
  type TypeReferenceNode,
} from 'typescript/ast';

import { localTypeBinding } from './local-type-aliases.ts';
import { declaringOf } from './write-declarations.ts';
import { memberName } from './write-member-names.ts';

/**
 * Whether a type the code writes may admit none — `undefined`, `null`, or what is no function — as
 * the values `then` is handed are read by it (`uncallable-values.ts`): no function's type, an
 * object's literal type, an interface or a class the module declares, `typeof` of a function of its
 * own, `NonNullable<…>` — of a union, any of its own; of an intersection, each; of an alias the
 * module declares and of a type parameter's constraint, as they do; of a member's type,
 * `Options['transform']` of an object type the module declares, as the member is. In doubt, yes:
 * `any`, `unknown`, `undefined`, a literal, past `FOLLOWED.types` aliases, and a type the module
 * declares not, an import's, a global's — the compile reads no module's types for another.
 */

/** How many aliases of a type, and members of one, a type is followed through. */
const FOLLOWED = { types: 8 } as const;

/** Whether `type` may admit none, past `depth` aliases in doubt (see above). */
function admits(written: TypeNode, depth: number): boolean {
  let type = written;
  while (isParenthesizedTypeNode(type)) {
    type = type.type;
  }
  if (isUnionTypeNode(type)) {
    return type.types.some((each) => admits(each, depth));
  }
  if (isIntersectionTypeNode(type)) {
    return type.types.every((each) => admits(each, depth));
  }
  if (isFunctionTypeNode(type) || isConstructorTypeNode(type) || isTypeLiteralNode(type)) {
    return false;
  }
  if (isTypeReferenceNode(type)) {
    return referenceAdmits(type, depth);
  }
  if (isIndexedAccessTypeNode(type)) {
    return indexedAdmits(type, depth);
  }
  // `typeof copy`: of the module's own function or class, no none.
  return (
    !isTypeQueryNode(type) ||
    !isIdentifier(type.exprName) ||
    declaringOf(type.exprName)?.own === undefined
  );
}

/**
 * Of a type a name refers to, whether it may admit none: of a global, but `NonNullable<…>`, which
 * takes none out, and of an import, in doubt; of an alias the module declares, or a type parameter's
 * constraint, as they may; of an interface or a class, no.
 */
function referenceAdmits(type: TypeReferenceNode, depth: number): boolean {
  if (!isIdentifier(type.typeName)) {
    return true;
  }
  const bound = localTypeBinding(type.typeName);
  if (bound === undefined) {
    return type.typeName.text !== 'NonNullable';
  }
  if (bound === null) {
    return true;
  }
  if (isTypeAliasDeclaration(bound)) {
    return depth <= 0 || admits(bound.type, depth - 1);
  }
  if (isTypeParameterDeclaration(bound)) {
    return bound.constraint === undefined || depth <= 0 || admits(bound.constraint, depth - 1);
  }
  return false;
}

/**
 * The members of the object type `name` names that the module declares: of an interface of no base,
 * of an alias of an object's literal type; none of another.
 */
function membersNamed(name: Identifier): readonly TypeElement[] | undefined {
  const bound = localTypeBinding(name);
  if (bound === undefined || bound === null) {
    return undefined;
  }
  if (isInterfaceDeclaration(bound)) {
    return bound.heritageClauses === undefined ? bound.members : undefined;
  }
  return isTypeAliasDeclaration(bound) && isTypeLiteralNode(bound.type)
    ? bound.type.members
    : undefined;
}

/**
 * Of a member's type, `Options['transform']`, whether it may admit none: of an object type the
 * module declares and a key written there, as the member is (`memberAdmitsNone`); in doubt, yes.
 */
function indexedAdmits(type: IndexedAccessTypeNode, depth: number): boolean {
  const { indexType, objectType } = type;
  const key =
    isLiteralTypeNode(indexType) && isStringLiteral(indexType.literal)
      ? indexType.literal.text
      : undefined;
  const members =
    isTypeReferenceNode(objectType) && isIdentifier(objectType.typeName)
      ? membersNamed(objectType.typeName)
      : undefined;
  return (
    key === undefined ||
    members === undefined ||
    depth <= 0 ||
    membersAdmit(members, key, depth - 1)
  );
}

/** Whether the member `named` of `members` may be none: missing, optional, or of such a type. */
function membersAdmit(members: readonly TypeElement[], named: string, depth: number): boolean {
  const member = members.find(
    (each) => isPropertySignatureDeclaration(each) && memberName(each.name) === named,
  );
  if (member === undefined || !isPropertySignatureDeclaration(member)) {
    return true;
  }
  // A member written of no type, `{ transform? }`, is of any.
  const written = member.type as TypeNode | undefined;
  return (
    member.postfixToken?.kind === SyntaxKind.QuestionToken ||
    written === undefined ||
    admits(written, depth)
  );
}

/** Whether `type` may admit none (see above). */
export function admitsNone(type: TypeNode): boolean {
  return admits(type, FOLLOWED.types);
}

/** Whether the member `named` of an object's literal type's `members` may be none (see above). */
export function memberAdmitsNone(members: readonly TypeElement[], named: string): boolean {
  return membersAdmit(members, named, FOLLOWED.types);
}
