import { NodeFlags, type SourceFile, type VariableStatement } from 'typescript/ast';

/** The const flag on a variable statement, excluding using and await using. */
export function isConstant(statement: VariableStatement, sourceFile?: SourceFile): boolean;
export function isConstant(statement: VariableStatement): boolean {
  const { flags } = statement.declarationList;
  // eslint-disable-next-line no-bitwise -- TypeScript says `const` in these flags (`AwaitUsing` sets `Const | Using`).
  return (flags & NodeFlags.Const) !== 0 && (flags & NodeFlags.Using) === 0;
}
