import {
  isIdentifier,
  isModuleBlock,
  isVariableStatement,
  type ModuleDeclaration,
  type Node,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { bindingIdentifiers } from './scope.ts';

/**
 * Whether a namespace a name holds may be a thenable, as the walk reads one past an `await`
 * (`thenables.ts`): one that exports a member named `then`, or one the walk does not read whole.
 */

/** Whether `statement`, of a namespace, exports a member named `then`. */
function exportsThen(statement: Statement): boolean {
  const { modifiers = [] } = statement as { readonly modifiers?: readonly Node[] };
  if (modifiers.every((each) => each.kind !== SyntaxKind.ExportKeyword)) {
    return false;
  }
  if (isVariableStatement(statement)) {
    return statement.declarationList.declarations.some((each) =>
      bindingIdentifiers(each.name).some((bound) => bound.text === 'then'),
    );
  }
  const { name } = statement as { readonly name?: Node };
  return name !== undefined && isIdentifier(name) && name.text === 'then';
}

/** Whether the namespaces a name holds may be a thenable: of one that exports a `then`. */
export function namespacesMayThen(namespaces: readonly ModuleDeclaration[]): boolean {
  return namespaces.some((each) => {
    const { body } = each;
    // A namespace of a namespace's name, `namespace A.B`, the walk does not read: any.
    return (
      body === undefined ||
      !isModuleBlock(body) ||
      body.statements.some((statement) => exportsThen(statement))
    );
  });
}
