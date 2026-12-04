import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { prototypeInitializer } from './exported-prototypes.ts';
import { assignArguments, assignSource } from './write-assign-members.ts';
import { definesOwnData, membersGiven, prototypesGiven } from './write-members.ts';
import { reflectedSetReceiver } from './write-reflect-members.ts';

/** A copy's input receiver excludes only its own incoming member records, without caching that view. */
export function copyOriginContext(
  operation: Node | undefined,
  value: Expression,
): (Map<Node, Set<string>> & { readonly copying: Node }) | undefined {
  if (operation === undefined || !isCallExpression(operation)) return undefined;
  const target = assignArguments(operation)?.[0] ?? reflectedSetReceiver(operation);
  if (target === undefined || unwrapped(target) !== unwrapped(value) || accessorReceiver(target))
    return undefined;
  return Object.assign(new Map<Node, Set<string>>(), { copying: operation });
}

/** Possible source-written accessor or prototype work retains the existing broad receiver candidate. */
function accessorReceiver(target: Expression): boolean {
  const literal = assignSource(target);
  if (
    !isObjectLiteralExpression(literal) ||
    prototypeInitializer(literal) !== undefined ||
    literal.properties.some(
      (member) => isGetAccessorDeclaration(member) || isSetAccessorDeclaration(member),
    )
  )
    return true;
  let root = unwrapped(target);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root))
    root = unwrapped(root.expression);
  if (!isIdentifier(root)) return true;
  return (
    prototypesGiven(root).length > 0 ||
    membersGiven(root).some(
      ({ defined, definedAt }) =>
        defined === true && (definedAt === undefined || !definesOwnData(definedAt)),
    )
  );
}
