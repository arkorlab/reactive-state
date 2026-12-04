import {
  type Expression,
  type Node,
  isCallExpression,
  isNewExpression,
  isConstructorDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isElementAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { frameMemberName } from './framed-bindings.ts';
import type { SubclassChain } from './framed-constructors.ts';
import { memberName } from './write-member-names.ts';

const BODY_METADATA = new Set([
  'bodyUsed',
  'headers',
  'method',
  'ok',
  'redirected',
  'status',
  'statusText',
  'type',
  'url',
]);

/** Explicit subclass construction keeps a possible native body-owner write. */
export function explicitNativeReaderOwner(
  chain: SubclassChain | undefined,
  creation: Expression,
  method?: string | null,
): boolean {
  return (
    chain !== undefined &&
    (isNewExpression(creation) || isCallExpression(creation)) &&
    chain.classes.every((declared) =>
      declared.members.every((member) => ordinaryBodyMember(member, method, chain.classes)),
    ) &&
    chain.classes.some((declared) =>
      declared.members.some((member) => isConstructorDeclaration(member)),
    )
  );
}

/** Instance overrides may replace the native stream or the flag that records its consumption. */
export function ordinaryBodyMember(
  member: Node,
  method: string | null | undefined,
  classes: SubclassChain['classes'],
): boolean {
  if (
    !isPropertyDeclaration(member) &&
    !isMethodDeclaration(member) &&
    !isGetAccessorDeclaration(member) &&
    !isSetAccessorDeclaration(member)
  )
    return true;
  if (member.modifiers?.some((modifier) => modifier.kind === SyntaxKind.StaticKeyword) === true)
    return true;
  if (method === null || isPrivateIdentifier(member.name)) return true;
  const key = memberName(member.name);
  if (key === undefined) return false;
  if (method === undefined) return key !== 'body' && key !== 'bodyUsed';
  if (key !== method) return true;
  const pending: Node[] = [member];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (
      (node.kind === SyntaxKind.ThisKeyword || node.kind === SyntaxKind.SuperKeyword) &&
      !metadataRead(node, classes)
    )
      return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Reading an inherited Request or Response metadata property leaves the body's stream alone. */
function metadataRead(receiver: Node, classes: SubclassChain['classes']): boolean {
  const access = receiver.parent;
  if (
    (!isPropertyAccessExpression(access) && !isElementAccessExpression(access)) ||
    access.expression !== receiver
  )
    return false;
  const key = frameMemberName(access);
  if (key === undefined || !BODY_METADATA.has(key)) return false;
  return classes.every((declared) => {
    return declared.members.every((member) => {
      if (
        !isPropertyDeclaration(member) &&
        !isMethodDeclaration(member) &&
        !isGetAccessorDeclaration(member) &&
        !isSetAccessorDeclaration(member)
      )
        return true;
      if (isPrivateIdentifier(member.name)) return true;
      const name = memberName(member.name);
      return name !== undefined && name !== key;
    });
  });
}
