import { isVariableDeclarationList, NodeFlags, type VariableDeclaration } from 'typescript/ast';

/** Whether `declaration` declares its name with `const`. */
export function constantOf(declaration: VariableDeclaration): boolean {
  const list = declaration.parent;
  // eslint-disable-next-line no-bitwise -- TypeScript says `const` in these flags alone.
  return isVariableDeclarationList(list) && (list.flags & NodeFlags.Const) !== 0;
}
