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
  type SourceFile,
  type Statement,
  SyntaxKind,
  type VariableStatement,
} from 'typescript/ast';

import { type Imported, readsGlobal } from './read-declarations.ts';
import { bindingIdentifiers, isTypeOnly, readsBinding } from './scope.ts';

/**
 * What a module exports at run time, by its statements of the language's modules alone, as the
 * operations a module may call are read (`closed-operations.ts`): a list of names, of the module's
 * own or of another module's, `export { box } from 'x'`, `export * as boxes from 'x'`; a
 * declaration a modifier exports, by the names it binds; a default, by the name the module
 * declares it by or the value it is given; and the modules it exports whole, `export * from 'x'`.
 * None of a type's, nor of what `declare` declares. What a module exports by CommonJS —
 * `module.exports = …`, `exports.track = …` — is not read: a module that may (`writesCommonJS`) is
 * told apart.
 */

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

/** What `statement`, of a module's top level, exports at run time — but `export * from` (`starredOf`). */
export function exportsOf(statement: Statement): readonly Exported[] {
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
    // `export default class Box`: the default, by the name the module declares it by.
    const local = isVariableStatement(declaration) ? undefined : declaration.name?.text;
    return [{ name: 'default', ...(local !== undefined && { local }) }];
  }
  if (isVariableStatement(declaration)) {
    return declaration.declarationList.declarations.flatMap(({ name }) =>
      bindingIdentifiers(name).map((each) => ({ local: each.text, name: each.text })),
    );
  }
  const { name } = declaration;
  return name !== undefined && isIdentifier(name) ? [{ local: name.text, name: name.text }] : [];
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

/** The globals each export of CommonJS is written through. */
const COMMON_JS: ReadonlySet<string> = new Set(['exports', 'module']);

/** A text that may read `module` or `exports`, as a walk of a file's names is first spared. */
const NAMES_COMMON_JS = /\b(?:exports|module)\b/u;

/**
 * Whether `sourceFile` may export by CommonJS: whether its code, outside its types, reads the
 * global `module` or `exports` anywhere — through which every export of CommonJS is written,
 * `module.exports = …`, `Object.assign(exports, …)`, by an alias too.
 */
export function writesCommonJS(sourceFile: SourceFile): boolean {
  if (!NAMES_COMMON_JS.test(sourceFile.text)) {
    return false;
  }
  let writes = false;
  const visit = (node: Node): void => {
    if (writes || isTypeOnly(node)) {
      return;
    }
    writes =
      isIdentifier(node) && COMMON_JS.has(node.text) && readsBinding(node) && readsGlobal(node);
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return writes;
}
