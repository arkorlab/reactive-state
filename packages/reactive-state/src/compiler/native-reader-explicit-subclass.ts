import {
  type Expression,
  isCallExpression,
  isConstructorDeclaration,
  isNewExpression,
} from 'typescript/ast';

import type { SubclassChain } from './framed-constructors.ts';

/** Explicit subclass construction keeps a possible native body-owner write. */
export function explicitNativeReaderOwner(
  chain: SubclassChain | undefined,
  creation: Expression,
): boolean {
  return (
    chain !== undefined &&
    (isNewExpression(creation) || isCallExpression(creation)) &&
    chain.classes.some((declared) =>
      declared.members.some((member) => isConstructorDeclaration(member)),
    )
  );
}
