import { type Expression, isConstructorDeclaration } from 'typescript/ast';

import { framedConstructionTargets, type SubclassChain } from './framed-constructors.ts';

/** Explicit subclass construction keeps a possible native body-owner write. */
export function explicitNativeReaderOwner(
  chain: SubclassChain | undefined,
  creation: Expression,
): boolean {
  return (
    chain !== undefined &&
    framedConstructionTargets(creation) !== undefined &&
    chain.classes.some((declared) =>
      declared.members.some((member) => isConstructorDeclaration(member)),
    )
  );
}
