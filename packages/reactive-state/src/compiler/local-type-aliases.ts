import {
  type ClassDeclaration,
  type ClassExpression,
  type Identifier,
  type ImportDeclaration,
  type InterfaceDeclaration,
  isBlock,
  isCaseBlock,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConditionalTypeNode,
  isDecorator,
  isEnumDeclaration,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isInferTypeNode,
  isInterfaceDeclaration,
  isJSDocSignature,
  isJSDocTemplateTag,
  isMappedTypeNode,
  isModuleBlock,
  isNamespaceImport,
  isParameterDeclaration,
  isSourceFile,
  isTypeAliasDeclaration,
  type Node,
  type Statement,
  type TypeAliasDeclaration,
  type TypeNode,
  type TypeParameterDeclaration,
  isSignatureDeclaration,
} from 'typescript/ast';

import { dottedStatements, namespaceStatements } from './local-type-namespaces.ts';

/** Local type declarations a reference names, with each nearer binding taking precedence. */

export type LocalTypeBinding =
  | TypeAliasDeclaration
  | InterfaceDeclaration
  | TypeParameterDeclaration
  | ClassDeclaration
  | ClassExpression
  | null
  | undefined;

/**
 * The nearest local alias, interface, type parameter or class of `name`: `undefined` for no binding,
 * `null` for an import or enum, whose name cannot be read as an outer alias or a built-in.
 */
export function localTypeBinding(name: Identifier): LocalTypeBinding {
  let within: Node = name;
  let inParameterDecorator = false;
  for (let at: Node = name.parent; ; within = at, at = at.parent) {
    const own = ownTypeBinding(at, within, name.text, inParameterDecorator);
    if (own !== undefined) {
      return own;
    }
    const statements = statementsOf(at);
    const declaration = statements === undefined ? undefined : typeBindingIn(statements, name.text);
    if (declaration !== undefined) {
      return declaration;
    }
    if (isSourceFile(at)) {
      return undefined;
    }
    inParameterDecorator = isParameterDeclaration(at) && isDecorator(within);
  }
}

/** The type binding in one scope, retaining a class merged with an interface of its name. */
function typeBindingIn(statements: readonly Statement[], name: string): LocalTypeBinding {
  const declaration = statements.find((statement) => bindsType(statement, name));
  if (declaration === undefined) {
    return undefined;
  }
  if (isTypeAliasDeclaration(declaration) || isClassDeclaration(declaration)) {
    return declaration;
  }
  if (!isInterfaceDeclaration(declaration)) {
    return null;
  }
  return (
    statements.find(
      (statement): statement is ClassDeclaration =>
        isClassDeclaration(statement) && statement.name?.text === name,
    ) ?? declaration
  );
}

/** The declarations of one lexical scope, with a switch's clauses sharing one scope. */
function statementsOf(node: Node): readonly Statement[] | undefined {
  if (isCaseBlock(node)) {
    return node.clauses.flatMap((clause) => clause.statements);
  }
  if (isModuleBlock(node)) {
    return namespaceStatements(node);
  }
  return isBlock(node) || isSourceFile(node) ? node.statements : dottedStatements(node);
}

/**
 * The class name or type parameter `node` binds. A class expression's name includes its decorator;
 * member type parameters exclude computed names, member decorators and parameter decorators; a
 * mapped type's parameter is the type's own throughout.
 */
function ownTypeBinding(
  node: Node,
  within: Node,
  name: string,
  inParameterDecorator: boolean,
): TypeParameterDeclaration | ClassExpression | undefined {
  if (isClassExpression(node) && node.name?.text === name) {
    return node;
  }
  if (isConditionalTypeNode(node) && node.trueType === within) {
    return inferredTypeBinding(node.extendsType, name);
  }
  if (inParameterDecorator || isComputedPropertyName(within) || isDecorator(within)) {
    return undefined;
  }
  // A mapped type keeps its one parameter in `typeParameter`, not in a list: `{ [Item in K]: Item }`.
  if (isMappedTypeNode(node)) {
    return node.typeParameter.name.text === name ? node.typeParameter : undefined;
  }
  return typeParametersOf(node)?.find((parameter) => parameter.name.text === name);
}

/**
 * The type parameters `node` declares, of each kind that declares any: of a JSDoc signature, those
 * of its `@template` tags.
 */
function typeParametersOf(node: Node): readonly TypeParameterDeclaration[] | undefined {
  if (isJSDocSignature(node)) {
    return node.typeParameters?.flatMap((tag) => tag.typeParameters);
  }
  return isSignatureDeclaration(node) ||
    isClassDeclaration(node) ||
    isClassExpression(node) ||
    isInterfaceDeclaration(node) ||
    isTypeAliasDeclaration(node) ||
    isJSDocTemplateTag(node)
    ? node.typeParameters
    : undefined;
}

/** An inferred parameter of this condition, excluding another condition's extends pattern. */
function inferredTypeBinding(type: TypeNode, name: string): TypeParameterDeclaration | undefined {
  const pending: Node[] = [type];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    if (isInferTypeNode(at) && at.typeParameter.name.text === name) {
      return at.typeParameter;
    }
    if (isConditionalTypeNode(at)) {
      pending.push(at.checkType, at.trueType, at.falseType);
      continue;
    }
    at.forEachChild((child) => {
      pending.push(child);
    });
  }
  return undefined;
}

/** Whether `statement` binds `name` as a type, however its declaration binds it. */
function bindsType(statement: Statement, name: string): boolean {
  if (isImportDeclaration(statement)) {
    return importBinds(statement, name);
  }
  if (isImportEqualsDeclaration(statement)) {
    return statement.name.text === name;
  }
  return (
    (isTypeAliasDeclaration(statement) ||
      isClassDeclaration(statement) ||
      isInterfaceDeclaration(statement) ||
      isEnumDeclaration(statement)) &&
    statement.name?.text === name
  );
}

/** Whether `statement` imports a local type name, by default, by name or as a namespace. */
function importBinds(statement: ImportDeclaration, name: string): boolean {
  const clause = statement.importClause;
  if (clause?.name?.text === name) {
    return true;
  }
  const named = clause?.namedBindings;
  return (
    named !== undefined &&
    (isNamespaceImport(named)
      ? named.name.text === name
      : named.elements.some((element) => element.name.text === name))
  );
}
