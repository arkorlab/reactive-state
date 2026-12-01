import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isSpreadElement,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedAssignedValues } from './framed-writes.ts';
import { importedAt } from './write-declarations.ts';

/** An imported callable is opaque here: a handed environment may be changed by that module. */
export function importedEnvironmentHandoff(
  node: Node,
  isEnvironment: (value: Node) => boolean,
): boolean {
  if (!isCallExpression(node)) return false;
  const root = importedRoot(node.expression);
  if (root === undefined || !importedCallable(root)) return false;
  return node.arguments.some((argument) => {
    const value = isSpreadElement(argument) ? argument.expression : argument;
    return isEnvironment(value);
  });
}

/** Original member receivers preserve lexical import identity and same-name shadowing. */
function importedRoot(expression: Expression): ReturnType<typeof identifier> {
  let value = unwrapped(expression);
  while (isPropertyAccessExpression(value) || isElementAccessExpression(value))
    value = unwrapped(value.expression);
  return identifier(value);
}

function identifier(node: Node) {
  return isExpression(node) && isIdentifier(node) ? node : undefined;
}

/** Immutable aliases keep their original imported callable and lexical binding identity. */
function importedCallable(root: NonNullable<ReturnType<typeof identifier>>): boolean {
  const seen = new Set<Node>();
  let value = root;
  while (!seen.has(value)) {
    seen.add(value);
    if (importedAt(value, value.text) !== undefined) return true;
    if (framedAssignedValues(value).length > 0) return false;
    const binding = frameDeclarationOf(value);
    if (
      binding === undefined ||
      !isVariableDeclaration(binding) ||
      binding.initializer === undefined
    )
      return false;
    const statement = binding.parent.parent;
    if (
      !isVariableStatement(statement) ||
      !/^const\s/u.test(statement.declarationList.getText(statement.getSourceFile()))
    )
      return false;
    const next = importedRoot(binding.initializer);
    if (next === undefined) return false;
    value = next;
  }
  return false;
}
