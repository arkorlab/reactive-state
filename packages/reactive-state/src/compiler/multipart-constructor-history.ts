import {
  type Identifier,
  type Node,
  type VariableDeclaration,
  isBlock,
  isExpression,
  isForStatement,
  isIdentifier,
  isSourceFile,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isVoidExpression,
  SyntaxKind,
} from 'typescript/ast';

import { useOf } from './code-globals.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { readsBinding } from './scope.ts';

/** A chain of unexposed local constant aliases cannot mutate its native constructor. */
export function quietFormDataRead(name: Identifier): boolean {
  if (isVoidExpression(useOf(name).parent)) return true;
  const first = localAlias(name);
  if (first === undefined) return false;
  const aliases = [first];
  const seen = new Set<VariableDeclaration>();
  for (let current = aliases.pop(); current !== undefined; current = aliases.pop()) {
    if (seen.has(current)) continue;
    seen.add(current);
    if (!quietAliasUses(current, aliases)) return false;
  }
  return true;
}

/** Every use is a void read or a further unexposed whole local constant alias. */
function quietAliasUses(current: VariableDeclaration, aliases: VariableDeclaration[]): boolean {
  const pending: Node[] = [current.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      isIdentifier(node) &&
      node !== current.name &&
      frameDeclarationOf(node) === current &&
      readsBinding(node) &&
      !isVoidExpression(useOf(node).parent)
    ) {
      const alias = localAlias(node);
      if (alias === undefined) return false;
      aliases.push(alias);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** A whole local constant binding retains its source without exposing it. */
function localAlias(name: Identifier): VariableDeclaration | undefined {
  const { at, parent } = useOf(name);
  if (
    !isVariableDeclaration(parent) ||
    !isExpression(at) ||
    parent.initializer !== at ||
    !isIdentifier(parent.name) ||
    !isVariableDeclarationList(parent.parent) ||
    !/^const\b/u.test(parent.parent.getText(parent.getSourceFile()))
  )
    return undefined;
  const statement = parent.parent.parent;
  if (isForStatement(statement)) return parent;
  if (!isVariableStatement(statement)) return undefined;
  if (isBlock(statement.parent)) return parent;
  const exported = statement.modifiers?.some(
    (modifier) => modifier.kind === SyntaxKind.ExportKeyword,
  );
  return exported !== true && isSourceFile(statement.parent) ? parent : undefined;
}
