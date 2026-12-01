import {
  type ClassDeclaration,
  type EnumDeclaration,
  type ExportDeclaration,
  type Expression,
  type FunctionDeclaration,
  type ImportEqualsDeclaration,
  isClassDeclaration,
  isEnumDeclaration,
  isExportAssignment,
  isExportDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isImportEqualsDeclaration,
  isModuleDeclaration,
  isNamedExports,
  isNamespaceExport,
  isStringLiteral,
  isVariableStatement,
  type ModuleDeclaration,
  type Node,
  type Statement,
  SyntaxKind,
  type SourceFile,
  type VariableStatement,
} from 'typescript/ast';

import { commonJSExportsIn } from './commonjs-export-targets.ts';
import { bindingIdentifiers } from './scope.ts';
import type { Imported, Keys } from './write-declarations.ts';

/** What one export of a module names: its own, a name of the module's, or another module's export. */
export interface Exported {
  /** The name it is exported by. */
  readonly name: string;
  /** The name of the module's it exports: a declaration's, an import's. */
  readonly local?: string;
  /** What it exports of another module: `export { box } from`, `export * as boxes from`. */
  readonly imported?: Imported;
  /** What it exports as the module's default: `export default <value>`. */
  readonly value?: Expression;
  /** A CommonJS member assignment selects these keys before its right-side value. */
  readonly path?: Keys;
  /** A native data descriptor's value, or a dictionary of such descriptors. */
  readonly descriptor?: 'value' | 'map';
  /** An unresolved spread container retains every visible imported source. */
  readonly whole?: true;
}

/** The module `statement` names as text, where it is an export of another module's: `… from 'x'`. */
function fromOf(statement: ExportDeclaration): string | undefined {
  const specifier = statement.moduleSpecifier;
  return specifier !== undefined && isStringLiteral(specifier) ? specifier.text : undefined;
}

/** What a list of exports names: `export { box }`, `export { box as viewerBox } from 'x'`. */
function listed(statement: ExportDeclaration): readonly Exported[] {
  const from = fromOf(statement);
  const clause = statement.exportClause;
  if (clause !== undefined && isNamespaceExport(clause)) {
    return from === undefined
      ? []
      : [{ imported: { name: '*', specifier: from }, name: clause.name.text }];
  }
  if (clause === undefined || !isNamedExports(clause)) {
    return [];
  }
  return clause.elements.flatMap((element): Exported[] => {
    if (element.isTypeOnly) {
      return [];
    }
    const local = (element.propertyName ?? element.name).text;
    const name = element.name.text;
    return [
      from === undefined ? { local, name } : { imported: { name: local, specifier: from }, name },
    ];
  });
}

/** `statement`, where it is a declaration a modifier may export. */
function declarationOf(
  statement: Statement,
):
  | ClassDeclaration
  | EnumDeclaration
  | FunctionDeclaration
  | ImportEqualsDeclaration
  | ModuleDeclaration
  | VariableStatement
  | undefined {
  return isVariableStatement(statement) ||
    isFunctionDeclaration(statement) ||
    isClassDeclaration(statement) ||
    isEnumDeclaration(statement) ||
    isModuleDeclaration(statement) ||
    (isImportEqualsDeclaration(statement) && !statement.isTypeOnly)
    ? statement
    : undefined;
}

/**
 * What `statement`, of a module's top level, exports at run time — but `export * from`, which
 * `starredOf` reads.
 */
function syntaxExportsOf(statement: Statement): readonly Exported[] {
  if (isExportDeclaration(statement)) {
    return statement.isTypeOnly ? [] : listed(statement);
  }
  if (isExportAssignment(statement)) {
    return [
      { name: statement.isExportEquals ? 'export=' : 'default', value: statement.expression },
    ];
  }
  const declaration = declarationOf(statement);
  const kinds = new Set(declaration?.modifiers?.map((modifier) => modifier.kind));
  if (
    declaration === undefined ||
    !kinds.has(SyntaxKind.ExportKeyword) ||
    kinds.has(SyntaxKind.DeclareKeyword)
  ) {
    return [];
  }
  if (kinds.has(SyntaxKind.DefaultKeyword)) {
    // `export default class ViewerBox`: the default, by the name the module declares it by.
    const local = isVariableStatement(declaration) ? undefined : declaration.name?.text;
    return [{ name: 'default', ...(local !== undefined && { local }) }];
  }
  if (isVariableStatement(declaration)) {
    return declaration.declarationList.declarations.flatMap(({ name }) =>
      bindingIdentifiers(name).map((each) => ({ local: each.text, name: each.text })),
    );
  }
  // By the name the module declares it by: a namespace of the name, or one a function, a class or
  // an enum of it merges with, holds what its members hold (`heldAtTop`).
  const { name } = declaration;
  return name !== undefined && isIdentifier(name) ? [{ local: name.text, name: name.text }] : [];
}

/** ES/TypeScript exports and source-visible unshadowed CommonJS assignments. */
export function exportsOf(statement: Statement): readonly Exported[] {
  return [
    ...syntaxExportsOf(statement),
    ...commonJSExportsIn(statement).map((exported) => ({ name: 'export=', ...exported })),
  ];
}

/** Data descriptor selections retain ordinary value origins without executing accessors. */
export function selectedExportPath(
  exported: Exported,
  selected: readonly string[],
): readonly string[] {
  if (exported.whole === true) return [];
  if (exported.descriptor === 'value') return ['value', ...selected];
  const [key, ...rest] = selected;
  return key !== undefined && exported.descriptor === 'map' ? [key, 'value', ...rest] : selected;
}

/** The modules `sourceFile` exports everything of: `export * from 'x'`. */
export function starredOf(sourceFile: SourceFile): readonly string[] {
  return sourceFile.statements.flatMap((statement) => {
    const from =
      isExportDeclaration(statement) &&
      statement.exportClause === undefined &&
      !statement.isTypeOnly
        ? fromOf(statement)
        : undefined;
    return from === undefined ? [] : [from];
  });
}

/** Whether a module exports one value as CommonJS's whole export, rather than an ES namespace. */
export function exportsEquals(sourceFile: SourceFile): boolean {
  return sourceFile.statements.some((statement) =>
    exportsOf(statement).some((each) => each.name === 'export='),
  );
}

/** What `sourceFile` exports as `name` where it writes it as a value: `export default new ViewerBox()`. */
export function exportedValue(sourceFile: SourceFile, name: string): Node | undefined {
  const value = sourceFile.statements
    .flatMap((statement) => exportsOf(statement))
    .find((each) => each.name === name)?.value;
  return (
    value ??
    (name === 'default'
      ? sourceFile.statements.find((statement) => {
          return (
            (isClassDeclaration(statement) || isFunctionDeclaration(statement)) &&
            statement.modifiers?.some((each) => each.kind === SyntaxKind.DefaultKeyword)
          );
        })
      : undefined)
  );
}
