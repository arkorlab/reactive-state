import {
  isExportDeclaration,
  isExpressionWithTypeArguments,
  isExternalModuleReference,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isInterfaceDeclaration,
  isTypeAliasDeclaration,
  isTypeParameterDeclaration,
  type Node,
} from 'typescript/ast';

import { isTypeNode } from './type-nodes.ts';
import { isAmbient } from './type-syntax.ts';

/** Whether `node` names a type, which is erased from what runs and reads nothing. */
export function isTypePosition(node: Node): boolean {
  return (
    (isTypeNode(node) && !isExpressionWithTypeArguments(node)) ||
    isTypeAliasDeclaration(node) ||
    isInterfaceDeclaration(node) ||
    isTypeParameterDeclaration(node)
  );
}

/**
 * The first of what `at` finds among `nodes` that runs — outside the types, the imports and the
 * exports of names — and outside what `skips` says runs elsewhere: the functions they hold, where
 * what runs as a part renders is read, not what a handler runs later.
 */
export function firstIn<Found = string>(
  nodes: readonly Node[],
  at: (node: Node) => Found | undefined,
  skips: (node: Node) => boolean,
): Found | undefined {
  let found: Found | undefined;
  const visit = (node: Node): void => {
    if (
      found !== undefined ||
      isAmbient(node) ||
      isTypePosition(node) ||
      isAmbient(node) ||
      isImportDeclaration(node) ||
      (isImportEqualsDeclaration(node) &&
        (node.isTypeOnly || isExternalModuleReference(node.moduleReference))) ||
      isExportDeclaration(node) ||
      skips(node)
    ) {
      return;
    }
    found = at(node);
    node.forEachChild(visit);
  };
  for (const node of nodes) {
    visit(node);
  }
  return found;
}
