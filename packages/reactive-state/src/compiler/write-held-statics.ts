import {
  type ClassLikeDeclaration,
  type Expression,
  isClassDeclaration,
  isExpressionWithTypeArguments,
  isPropertyDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { heldByAssignedMember } from './write-assign-results.ts';
import { containedContext, originQuery, shiftedContext } from './write-call-returns.ts';
import { assignedTo, memberName } from './write-declarations.ts';
import type { HeldImport } from './write-import-origins.ts';
import { membersGiven, staticMembersGiven } from './write-members.ts';
import { staticName } from './write-statics.ts';

/**
 * What a class's static members and its base constructors hold of another module's, at a member
 * path read off the class (`write-origins.ts`): its static fields, replacements and members given
 * later, and its `extends` bases where no own static member shadows the key.
 */
type Scene = Parameters<typeof containedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];

/** How many paths a follow takes one class by before it follows the class whole, once, instead. */
const FOLLOWED = { paths: 8 } as const;

/** The runtime static members a class declares, excluding `declare` and `abstract` fields. */
function staticMembers(value: ClassLikeDeclaration): readonly Node[] {
  return value.members.filter((member) => {
    const { modifiers } = member as { readonly modifiers?: readonly Node[] };
    const erased =
      isPropertyDeclaration(member) &&
      modifiers?.some((modifier) => {
        return (
          modifier.kind === SyntaxKind.DeclareKeyword ||
          modifier.kind === SyntaxKind.AbstractKeyword
        );
      }) === true;
    return (
      !erased && modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true
    );
  });
}

/** The imported origins a base constructor retains under the given static path. */
export function heldByBases(
  value: ClassLikeDeclaration,
  path: readonly string[],
  seen: Scene,
  held: Hold,
): readonly HeldImport[] {
  return (
    value.heritageClauses?.flatMap((clause) => {
      return clause.token === SyntaxKind.ExtendsKeyword
        ? clause.types.flatMap((base) =>
            isExpressionWithTypeArguments(base) ? held(base.expression, path, seen) : [],
          )
        : [];
    }) ?? []
  );
}

/** The imports a class's static fields retain, and its base's where no own field shadows it. */
export function heldByStatics(
  value: ClassLikeDeclaration,
  path: readonly string[],
  seen: Scene,
  held: Hold,
): readonly HeldImport[] {
  const followed = seen.get(value) ?? new Set<string>();
  const asked = originQuery(path, seen);
  if (followed.has(asked) || followed.has(originQuery([], seen))) {
    return [];
  }
  const by = followed.size < FOLLOWED.paths ? path : [];
  followed.add(originQuery(by, seen));
  seen.set(value, followed);
  const [key, ...rest] = by;
  const statics = staticMembers(value);
  const given = [
    ...(isClassDeclaration(value)
      ? assignedTo(value).map((replacement) => ({ ...replacement, path: [] }))
      : []),
    ...(value.name === undefined ? [] : membersGiven(value.name, seen.copying)),
    ...staticMembersGiven(value, seen.copying),
  ];
  const assigned = given.flatMap((member) => heldByAssignedMember(member, by, seen, held));
  const own = [
    ...assigned,
    ...statics.flatMap((member) => {
      if (!isPropertyDeclaration(member) || member.initializer === undefined) {
        return [];
      }
      const named = memberName(member.name);
      return key === undefined || named === undefined || named === key
        ? held(member.initializer, rest, shiftedContext(containedContext(seen), 1))
        : [];
    }),
  ];
  if (key !== undefined && statics.some((member) => staticName(member) === key)) return own;
  return [...own, ...heldByBases(value, by, containedContext(seen), held)];
}
