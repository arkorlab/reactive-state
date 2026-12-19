import {
  type CallExpression,
  type ExportDeclaration,
  type ExportSpecifier,
  type ImportDeclaration,
  type ImportSpecifier,
  isExportDeclaration,
  isExternalModuleReference,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isNamedExports,
  isNamespaceImport,
  isStringLiteral,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { browserOnlyIn } from './browser-only.ts';
import { callsRequire, isImport, literalSpecifier } from './load-specifiers.ts';

/**
 * What a module of the application's imports, re-exports or loads at run time, read off its
 * syntax, with the names it brings of each — TypeScript's `import x = require('y')` and a literal
 * `import('y')` among them, and a literal CommonJS `require('y')` apart (`requiredOf`): what `Reach`
 * reads the facts of a module by, and the modules it reaches.
 */

/** One module a file imports, re-exports or loads, as the facts of it are read. */
export interface Imported {
  readonly specifier: string;
  /** The names it brings, as the module exports them; `*` for all of them. */
  readonly names: readonly string[];
  /**
   * How the file brings it, where it does not import it: `again`, an `export … from` that exports
   * it again; `loaded`, a literal `import()` as the file runs.
   */
  readonly form?: 'again' | 'loaded';
  /**
   * Of an import whose clause names types alone, inline — `import { type ClassValue } from 'clsx'`,
   * which brings no name and loads the module all the same — those types, as the source names them.
   */
  readonly types?: readonly string[];
}

/** An element of an import's clause as the source writes it, but its `type`: `A`, `A as B`. */
function writtenOf(element: ExportSpecifier | ImportSpecifier): string {
  const { name, propertyName } = element;
  return propertyName === undefined ? name.text : `${propertyName.text} as ${name.text}`;
}

/**
 * The names an import brings at run time: `default`, each it names, or `*`; none of types alone —
 * and, where its clause names types alone, inline, those types (`Imported.types`).
 */
function importedNames(statement: ImportDeclaration): Omit<Imported, 'specifier'> | undefined {
  const clause = statement.importClause;
  if (clause?.phaseModifier === SyntaxKind.TypeKeyword) {
    return undefined;
  }
  const named = clause?.namedBindings;
  const names = clause?.name === undefined ? [] : ['default'];
  if (named === undefined) {
    return { names };
  }
  if (isNamespaceImport(named)) {
    return { names: [...names, '*'] };
  }
  const values = named.elements.filter((element) => !element.isTypeOnly);
  const brought = [
    ...names,
    ...values.map((element) => (element.propertyName ?? element.name).text),
  ];
  return brought.length === 0 && named.elements.length > 0
    ? { names: brought, types: named.elements.map((element) => writtenOf(element)) }
    : { names: brought };
}

/**
 * The names a re-export brings at run time: each it names, or `*`; none of types alone — and,
 * where its clause names types alone, inline, `export { type ClassValue } from 'clsx'`, which
 * loads the module all the same, those types (`Imported.types`).
 */
function exportedNames(statement: ExportDeclaration): Omit<Imported, 'specifier'> | undefined {
  if (statement.isTypeOnly) {
    return undefined;
  }
  const clause = statement.exportClause;
  if (clause === undefined || !isNamedExports(clause)) {
    return { form: 'again', names: ['*'] };
  }
  const values = clause.elements.filter((element) => !element.isTypeOnly);
  const names = values.map((element) => (element.propertyName ?? element.name).text);
  return names.length === 0 && clause.elements.length > 0
    ? { form: 'again', names, types: clause.elements.map((element) => writtenOf(element)) }
    : { form: 'again', names };
}

/**
 * The module `statement` imports or re-exports at run time, with the names it brings of it — of
 * TypeScript's `import state = require('x')`, the module whole — none of types alone.
 */
export function importOf(statement: Statement): Imported | undefined {
  if (isImportEqualsDeclaration(statement)) {
    const reference = statement.moduleReference;
    return !statement.isTypeOnly &&
      isExternalModuleReference(reference) &&
      isStringLiteral(reference.expression)
      ? { names: ['*'], specifier: reference.expression.text }
      : undefined;
  }
  const specifier =
    (isImportDeclaration(statement) || isExportDeclaration(statement)) &&
    statement.moduleSpecifier !== undefined &&
    isStringLiteral(statement.moduleSpecifier)
      ? statement.moduleSpecifier.text
      : undefined;
  let brought: Omit<Imported, 'specifier'> | undefined;
  if (isImportDeclaration(statement)) {
    brought = importedNames(statement);
  } else if (isExportDeclaration(statement)) {
    brought = exportedNames(statement);
  }
  return specifier === undefined || brought === undefined ? undefined : { ...brought, specifier };
}

/** The modules a file imports or re-exports at run time, with the names it brings of each. */
export function staticImportsOf(sourceFile: SourceFile): readonly Imported[] {
  return sourceFile.statements.flatMap((statement) => {
    const imported = importOf(statement);
    return imported === undefined ? [] : [imported];
  });
}

/** Every runtime static edge and literal dynamic import. */
export function importsOf(sourceFile: SourceFile): readonly Imported[] {
  return [...staticImportsOf(sourceFile), ...loadsOf(sourceFile)];
}

/**
 * The specifiers `sourceFile` loads modules by as it runs, written as literals (`literalSpecifier`:
 * past the parentheses and assertions around them), of each call `loads` is, outside the code of the
 * browser alone unless the caller includes it.
 */
function specifiersLoaded(
  sourceFile: SourceFile,
  loads: (node: Node) => node is CallExpression,
  includeBrowser = false,
): readonly string[] {
  const found: string[] = [];
  const skips = includeBrowser ? undefined : browserOnlyIn(sourceFile);
  const visit = (node: Node): void => {
    if (skips?.(node) === true) return;
    const specifier = loads(node) ? literalSpecifier(node.arguments[0]) : undefined;
    if (specifier !== undefined) {
      found.push(specifier);
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return found;
}

/** A client module can load another module even in code the server never runs. */
export function clientLoadsOf(sourceFile: SourceFile): readonly string[] {
  return specifiersLoaded(
    sourceFile,
    (node): node is CallExpression => isImport(node) || callsRequire(node),
    true,
  );
}

/** What a file loads as it runs, by a specifier written as a literal: `import('x')`. */
export function loadsOf(sourceFile: SourceFile): readonly Imported[] {
  const loaded = specifiersLoaded(sourceFile, isImport);
  return loaded.map((specifier) => ({ form: 'loaded', names: ['*'], specifier }));
}

/**
 * What a file loads by CommonJS's `require` as it runs, by a specifier written as a literal:
 * `require('x')` (`callsRequire`).
 */
export function requiredOf(sourceFile: SourceFile): readonly string[] {
  return specifiersLoaded(sourceFile, callsRequire);
}
