import {
  type Expression,
  type Node,
  isCallExpression,
  isNewExpression,
  isConstructorDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import type { SubclassChain } from './framed-constructors.ts';
import { memberName } from './write-member-names.ts';

/** Explicit subclass construction keeps a possible native body-owner write. */
export function explicitNativeReaderOwner(
  chain: SubclassChain | undefined,
  creation: Expression,
  method?: string,
): boolean {
  return (
    chain !== undefined &&
    (isNewExpression(creation) || isCallExpression(creation)) &&
    chain.classes.every((declared) =>
      declared.members.every((member) => ordinaryBodyMember(member, method)),
    ) &&
    chain.classes.some((declared) =>
      declared.members.some((member) => isConstructorDeclaration(member)),
    )
  );
}

/** Instance overrides may replace the native stream or the flag that records its consumption. */
export function ordinaryBodyMember(member: Node, method?: string): boolean {
  if (
    !isPropertyDeclaration(member) &&
    !isMethodDeclaration(member) &&
    !isGetAccessorDeclaration(member) &&
    !isSetAccessorDeclaration(member)
  )
    return true;
  if (member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true)
    return true;
  const key = memberName(member.name);
  return (
    key !== undefined &&
    (method === undefined ? key !== 'body' && key !== 'bodyUsed' : key !== method)
  );
}
