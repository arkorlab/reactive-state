import {
  type Identifier,
  type SourceFile,
  isClassDeclaration,
  isFunctionDeclaration,
  isVariableStatement,
} from 'typescript/ast';

import { exportsOf } from './cross-exports.ts';
import { bindingIdentifiers } from './scope.ts';

/** The name of a variable, class or function declared directly at the module's top level. */
function localName(sourceFile: SourceFile, name: string): Identifier | undefined {
  for (const statement of sourceFile.statements) {
    if (isVariableStatement(statement)) {
      const declared = statement.declarationList.declarations
        .flatMap((each) => bindingIdentifiers(each.name))
        .find((each) => each.text === name);
      if (declared !== undefined) return declared;
    } else if (
      (isClassDeclaration(statement) || isFunctionDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return statement.name;
    }
  }
  return undefined;
}

/** An export list selects its lexical name once, before an unrelated same-spelled local. */
export function declaredName(sourceFile: SourceFile, name: string): Identifier | undefined {
  const exported = sourceFile.statements
    .flatMap((statement) => exportsOf(statement))
    .find((each) => each.name === name);
  if (exported?.imported !== undefined) return undefined;
  return localName(sourceFile, exported?.local ?? name);
}
