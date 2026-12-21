import {
  type CallExpression,
  type ExportDeclaration,
  type ImportDeclaration,
  isCallExpression,
  isExportDeclaration,
  isExpressionStatement,
  isExternalModuleReference,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isJsxElement,
  isJsxFragment,
  isJsxSelfClosingElement,
  isNamedExports,
  isNamedImports,
  isStringLiteral,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { globalPathOf, isErased, readsCodeGlobal } from './code-globals.ts';
import { literalSpecifier } from './load-specifiers.ts';
import { FRAMEWORK } from './module-names.ts';

/** One import of a module, as its classification reads it. */
export interface Dependency {
  readonly specifier: string;
  /** Whether it brings types alone, which run nothing. */
  readonly typeOnly: boolean;
}

/** A directive a module may open with, which makes it what it is whatever it imports. */
export type Directive = 'use client' | 'use server';

/** Each directive a module may open with (`Directive`). */
const DIRECTIVES: ReadonlySet<string> = new Set<Directive>(['use client', 'use server']);

/** The directive a module opens with, `'use server'` or `'use client'`, if it does. */
export function directiveOf(sourceFile: SourceFile): Directive | undefined {
  for (const statement of sourceFile.statements) {
    if (!isExpressionStatement(statement) || !isStringLiteral(statement.expression)) {
      return undefined;
    }
    const { text } = statement.expression;
    if (DIRECTIVES.has(text)) {
      return text as Directive;
    }
  }
  return undefined;
}

/**
 * An ordinary module imported by inline type specifiers can still run with `verbatimModuleSyntax`.
 * The virtual framework module provides declarations alone, so its type specifiers run no code.
 */
export function typeOnlyDependency(statement: ImportDeclaration | ExportDeclaration): boolean {
  const { moduleSpecifier } = statement;
  if (isImportDeclaration(statement)) {
    const clause = statement.importClause;
    return (
      clause?.phaseModifier === SyntaxKind.TypeKeyword ||
      (clause?.name === undefined && inlineFrameworkTypes(moduleSpecifier, clause?.namedBindings))
    );
  }
  return statement.isTypeOnly || inlineFrameworkTypes(moduleSpecifier, statement.exportClause);
}

function inlineFrameworkTypes(specifier: Node | undefined, clause: Node | undefined): boolean {
  return (
    specifier !== undefined &&
    isStringLiteral(specifier) &&
    specifier.text === FRAMEWORK &&
    clause !== undefined &&
    (isNamedImports(clause) || isNamedExports(clause)) &&
    clause.elements.length > 0 &&
    clause.elements.every((each) => each.isTypeOnly)
  );
}

/** Each module a module imports or exports from, and whether it brings types alone. */
export function dependenciesOf(sourceFile: SourceFile): readonly Dependency[] {
  return [...declaredDependencies(sourceFile), ...runtimeLoads(sourceFile)];
}

/** What a module imports in its declarations: `import`, `export … from`, `import x = require()`. */
function declaredDependencies(sourceFile: SourceFile): readonly Dependency[] {
  return sourceFile.statements.flatMap((statement): readonly Dependency[] => {
    let dependency: Dependency | undefined;
    if (isImportDeclaration(statement) || isExportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier;
      if (specifier !== undefined && isStringLiteral(specifier))
        dependency = { specifier: specifier.text, typeOnly: typeOnlyDependency(statement) };
    } else if (
      isImportEqualsDeclaration(statement) &&
      isExternalModuleReference(statement.moduleReference) &&
      isStringLiteral(statement.moduleReference.expression)
    ) {
      dependency = {
        specifier: statement.moduleReference.expression.text,
        typeOnly: statement.isTypeOnly,
      };
    }
    return dependency === undefined ? [] : [dependency];
  });
}

/** Whether `node` loads a module as it runs: `import(…)`, or CommonJS's `require(…)`. */
function isRuntimeLoad(node: Node): node is CallExpression {
  return (
    isCallExpression(node) &&
    (node.expression.kind === SyntaxKind.ImportKeyword ||
      (isIdentifier(node.expression) && node.expression.text === 'require'))
  );
}

/**
 * What a module loads as it runs, where the specifier is written as a literal (`literalSpecifier`):
 * `import('./x')`, `require('./x')`, past the parentheses and assertions around it. The compile reads
 * it as it reads an import, so that what it loads is in the build's id too. One the code computes is
 * none the compile can name.
 */
function runtimeLoads(sourceFile: SourceFile): readonly Dependency[] {
  const loads: Dependency[] = [];
  const visit = (node: Node): void => {
    if (isRuntimeLoad(node)) {
      const specifier = literalSpecifier(node.arguments[0]);
      const localRequire =
        specifier === FRAMEWORK &&
        isIdentifier(node.expression) &&
        globalPathOf(node.expression)?.[0] !== 'require';
      if (specifier !== undefined && !localRequire) {
        loads.push({ specifier, typeOnly: false });
      }
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return loads;
}

/**
 * Whether a module holds what makes it no module that runs anywhere alike: JSX, which compiles to an
 * import of React's runtime; an import made at run time; CommonJS's `require`; or what makes code of
 * text, `eval` and `Function` (`readsCodeGlobal`) — which, called by a dynamic site's code of what a
 * view sends, would run it on the authority.
 */
export function holdsRunTime(sourceFile: SourceFile): boolean {
  let holds = false;
  const visit = (node: Node): void => {
    if (holds || isErased(node)) {
      return;
    }
    if (
      isJsxElement(node) ||
      isJsxSelfClosingElement(node) ||
      isJsxFragment(node) ||
      isRuntimeLoad(node) ||
      readsCodeGlobal(node)
    ) {
      holds = true;
      return;
    }
    node.forEachChild(visit);
  };
  sourceFile.forEachChild(visit);
  return holds;
}
