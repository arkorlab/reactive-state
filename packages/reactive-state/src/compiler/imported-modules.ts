import {
  type CallExpression,
  type ExportDeclaration,
  type Expression,
  type ImportDeclaration,
  isCallExpression,
  isExportDeclaration,
  isExternalModuleReference,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isNamedExports,
  isNamespaceImport,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { globalPathOf } from './code-globals.ts';
import { literalSpecifier } from './load-specifiers.ts';
import { callsRequire, effectiveLoadSpecifier } from './write-module-loads.ts';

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
}

/** The names an import brings at run time: `default`, each it names, or `*`; none of types alone. */
function importedNames(statement: ImportDeclaration): readonly string[] | undefined {
  const clause = statement.importClause;
  if (clause?.phaseModifier === SyntaxKind.TypeKeyword) {
    return undefined;
  }
  const named = clause?.namedBindings;
  const names = clause?.name === undefined ? [] : ['default'];
  if (named === undefined) {
    return names;
  }
  if (isNamespaceImport(named)) {
    return [...names, '*'];
  }
  const values = named.elements.filter((element) => !element.isTypeOnly);
  return [...names, ...values.map((element) => (element.propertyName ?? element.name).text)];
}

/** The names a re-export brings at run time: each it names, or `*`; none of types alone. */
function exportedNames(statement: ExportDeclaration): readonly string[] | undefined {
  if (statement.isTypeOnly) {
    return undefined;
  }
  const clause = statement.exportClause;
  return clause !== undefined && isNamedExports(clause)
    ? clause.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => (element.propertyName ?? element.name).text)
    : ['*'];
}

/**
 * The module `statement` imports or re-exports at run time, with the names it brings of it — of
 * TypeScript's `import state = require('x')`, the module whole — none of types alone.
 */
function importOf(statement: Statement): Imported | undefined {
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
  let names: readonly string[] | undefined;
  if (isImportDeclaration(statement)) {
    names = importedNames(statement);
  } else if (isExportDeclaration(statement)) {
    names = exportedNames(statement);
  }
  return specifier === undefined || names === undefined ? undefined : { names, specifier };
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
 * Whether a file loads a module it names as it runs (`import(name)`), which the compile cannot
 * classify: as it may be the platform's, or anything else's, an input nothing tracks.
 */
export function loadsUnnamed(sourceFile: SourceFile, skips?: (node: Node) => boolean): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found || skips?.(node) === true) {
      return;
    }
    if (isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      found =
        specifier === undefined ||
        !(isStringLiteral(specifier) || isNoSubstitutionTemplateLiteral(specifier));
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return found;
}

/** Which of a file's code is read for what it loads: `within` alone, and outside what `apart` says. */
interface LoadedOf {
  readonly within?: readonly Node[] | undefined;
  readonly apart?: ((node: Node) => boolean) | undefined;
}

/**
 * The specifiers `sourceFile` loads modules by as it runs, written as literals (`literalSpecifier`:
 * past the parentheses and assertions around them), of each call `loads` is — in `of.within`, where
 * given, alone, and outside what `of.apart` says runs elsewhere.
 */
function specifiersLoaded(
  sourceFile: SourceFile,
  loads: (call: CallExpression) => boolean,
  selected: (call: CallExpression) => Expression | undefined = (call) => call.arguments[0],
  of: LoadedOf = {},
): readonly string[] {
  const { apart, within } = of;
  const found: string[] = [];
  const skips = browserOnlyIn(sourceFile);
  const visit = (node: Node): void => {
    if (skips(node) || apart?.(node) === true) return;
    if (isCallExpression(node) && loads(node)) {
      const specifier = literalSpecifier(selected(node));
      if (specifier !== undefined) {
        found.push(specifier);
      }
    }
    node.forEachChild(visit);
  };
  if (within === undefined) {
    sourceFile.forEachChild(visit);
  } else {
    for (const node of within) {
      visit(node);
    }
  }
  return found;
}

/** What a file loads as it runs, by a specifier written as a literal: `import('x')`. */
export function loadsOf(sourceFile: SourceFile): readonly Imported[] {
  const loaded = specifiersLoaded(
    sourceFile,
    (call) => call.expression.kind === SyntaxKind.ImportKeyword,
  );
  return loaded.map((specifier) => ({ names: ['*'], specifier }));
}

/**
 * What a file loads by CommonJS's `require` as it runs, by a specifier written as a literal —
 * `require('x')` — where no code of the file's declares `require` where it is called
 * (`callsRequire`): the scan of the writes another module makes reads it alike. Of `within`, where
 * given, what those nodes of the file load alone; and nothing of the code `apart` says runs
 * elsewhere than as the file's does.
 */
export function requiredOf(
  sourceFile: SourceFile,
  within?: readonly Node[],
  apart?: (node: Node) => boolean,
): readonly string[] {
  return specifiersLoaded(
    sourceFile,
    (call) => {
      const direct: boolean = callsRequire(call);
      return direct || globalPathOf(unwrapped(call.expression))?.join('.') === 'require';
    },
    effectiveLoadSpecifier,
    { apart, within },
  );
}
