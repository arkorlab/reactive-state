import { realpathSync } from 'node:fs';

import {
  type Expression,
  type FunctionDeclaration,
  isBinaryExpression,
  isElementAccessExpression,
  isEmptyStatement,
  isExpressionStatement,
  isExternalModuleReference,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isInterfaceDeclaration,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPropertyAccessExpression,
  isReturnStatement,
  isStringLiteral,
  isTypeAliasDeclaration,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import type { Modules } from './modules.ts';
import { isScript } from './typescript.ts';

/** Whether `value` is a primitive written directly, with no deferred callable value or coercion. */
function primitive(value: Expression): boolean {
  const at = unwrapped(value);
  return (
    isStringLiteral(at) ||
    isNoSubstitutionTemplateLiteral(at) ||
    isNumericLiteral(at) ||
    at.kind === SyntaxKind.TrueKeyword ||
    at.kind === SyntaxKind.FalseKeyword ||
    at.kind === SyntaxKind.NullKeyword
  );
}

/** A plain named member assignment, whose receiver and key execute no application expression. */
function assignedMember(value: Expression): boolean {
  let at = unwrapped(value);
  let member = false;
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    if (isElementAccessExpression(at) && !primitive(at.argumentExpression)) return false;
    member = true;
    at = unwrapped(at.expression);
  }
  return member && isIdentifier(at);
}

/** A synchronous primitive initialization, an empty statement or an empty return. */
function initializes(statement: Statement): boolean {
  if (isEmptyStatement(statement)) return true;
  if (isReturnStatement(statement)) return statement.expression === undefined;
  if (!isExpressionStatement(statement)) return false;
  const value = unwrapped(statement.expression);
  return (
    isBinaryExpression(value) &&
    value.operatorToken.kind === SyntaxKind.EqualsToken &&
    assignedMember(value.left) &&
    primitive(value.right)
  );
}

/** A direct startup register function whose work cannot install or hand out a later callback. */
function registerOf(statement: Statement): FunctionDeclaration | undefined {
  if (
    !isFunctionDeclaration(statement) ||
    statement.name?.text !== 'register' ||
    statement.body === undefined ||
    statement.asteriskToken !== undefined ||
    statement.parameters.length > 0
  ) {
    return undefined;
  }
  const modifiers = new Set(statement.modifiers?.map((each) => each.kind));
  return modifiers.has(SyntaxKind.ExportKeyword) &&
    !modifiers.has(SyntaxKind.DefaultKeyword) &&
    !modifiers.has(SyntaxKind.DeclareKeyword) &&
    statement.body.statements.every((each) => initializes(each))
    ? statement
    : undefined;
}

/** The literal module an import loads, distinct from an internal qualified namespace alias. */
function importedModule(statement: Statement): string | undefined {
  let specifier: Expression | undefined;
  if (isImportDeclaration(statement)) {
    specifier = statement.moduleSpecifier;
  } else if (
    isImportEqualsDeclaration(statement) &&
    isExternalModuleReference(statement.moduleReference)
  ) {
    specifier = statement.moduleReference.expression;
  }
  return specifier !== undefined && isStringLiteral(specifier) ? specifier.text : undefined;
}

/**
 * Imports, erased declarations and one direct register initializer alone. Request hooks, source
 * helpers, calls, constructors and deferred callbacks retain the conservative whole-module scan.
 */
function startupOnly(sourceFile: SourceFile): boolean {
  let register: FunctionDeclaration | undefined;
  for (const statement of sourceFile.statements) {
    if (
      isImportDeclaration(statement) ||
      importedModule(statement) !== undefined ||
      isInterfaceDeclaration(statement) ||
      isTypeAliasDeclaration(statement)
    ) {
      continue;
    }
    const found = registerOf(statement);
    if (found === undefined || register !== undefined) return false;
    register = found;
  }
  return register !== undefined;
}

/**
 * Instrumentation writer roots. Proven primitive register initializers finish before requests;
 * all their runtime imports remain roots, including side-effect imports that install callbacks.
 * Unknown or mixed lifecycle code remains a whole-module root, as do request error hooks.
 */
export function instrumentationRoots(
  file: string | undefined,
  modules: Modules,
): readonly string[] {
  if (file === undefined) return [];
  const source = realpathSync(file);
  const { sourceFile } = modules.parse(source, false);
  if (!startupOnly(sourceFile)) return [source];
  return sourceFile.statements.flatMap((statement) => {
    if (
      (isImportDeclaration(statement) &&
        statement.importClause?.phaseModifier === SyntaxKind.TypeKeyword) ||
      (isImportEqualsDeclaration(statement) && statement.isTypeOnly)
    ) {
      return [];
    }
    const specifier = importedModule(statement);
    if (specifier === undefined) return [];
    const target = modules.targetOf(specifier, source).file;
    return target !== undefined && isScript(target) ? [target] : [];
  });
}
