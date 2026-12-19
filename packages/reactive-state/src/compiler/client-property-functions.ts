import {
  type ArrowFunction,
  type FunctionDeclaration,
  type FunctionExpression,
  type Identifier,
  isArrowFunction,
  isBindingElement,
  isClassDeclaration,
  isClassExpression,
  isImportDeclaration,
  isNamedImports,
  isStringLiteral,
  isVariableStatement,
  isPropertyAccessExpression,
  isElementAccessExpression,
  type ImportDeclaration,
  type Statement,
  type VariableStatement,
  isEnumDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isParameterDeclaration,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { isJsx } from './jsx.ts';
import type { Modules } from './modules.ts';
import { propertyImport } from './property-import.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { isConstant } from './statements.ts';
import { writeOf } from './write-targets.ts';

export type Callable = ArrowFunction | FunctionDeclaration | FunctionExpression;

function callable(node: Node | undefined): node is Callable {
  return (
    node !== undefined &&
    (isFunctionDeclaration(node) || isFunctionExpression(node) || isArrowFunction(node))
  );
}

function declares(id: Identifier): boolean {
  const parent = id.parent;
  return (
    (isVariableDeclaration(parent) ||
      isBindingElement(parent) ||
      isParameterDeclaration(parent) ||
      callable(parent) ||
      isClassDeclaration(parent) ||
      isClassExpression(parent) ||
      isEnumDeclaration(parent)) &&
    !isArrowFunction(parent) &&
    parent.name === id
  );
}

const LIMIT = 32_768;

interface Index {
  readonly jsx: boolean;
  readonly opaque: boolean;
  readonly declarations: ReadonlyMap<string, readonly Identifier[]>;
  readonly reads: ReadonlyMap<string, readonly Identifier[]>;
}

const indices = new WeakMap<Node, Index>();

function append(map: Map<string, Identifier[]>, id: Identifier): void {
  const key = id.text;
  const prior = map.get(key);
  if (prior === undefined) map.set(key, [id]);
  else prior.push(id);
}

const PROTOTYPE_KEYS = new Set(['__proto__', 'getPrototypeOf', 'prototype', 'setPrototypeOf']);

function intrinsicLookup(node: Node): boolean {
  if (isPropertyAccessExpression(node)) return PROTOTYPE_KEYS.has(node.name.text);
  return (
    isElementAccessExpression(node) &&
    isStringLiteral(node.argumentExpression) &&
    PROTOTYPE_KEYS.has(node.argumentExpression.text)
  );
}

function indexName(
  id: Identifier,
  declarations: Map<string, Identifier[]>,
  reads: Map<string, Identifier[]>,
): boolean {
  if (declares(id)) append(declarations, id);
  else if (readsBinding(id)) {
    append(reads, id);
    return id.text === 'arguments' || id.text === 'eval';
  }
  return false;
}

/** Includes event/effect closures. A shadow keeps the binding whole instead of conflating uses. */
export function usesIn(owner: Node): Index {
  const known = indices.get(owner);
  if (known !== undefined) return known;
  const declarations = new Map<string, Identifier[]>();
  const reads = new Map<string, Identifier[]>();
  const todo = [owner];
  let count = 0;
  let jsx = false;
  let opaque = false;
  while (todo.length > 0 && count < LIMIT) {
    count += 1;
    const node = todo.pop();
    if (node === undefined || isTypeOnly(node)) continue;
    if (isIdentifier(node)) {
      const implicit = indexName(node, declarations, reads);
      opaque ||= implicit;
    } else {
      node.forEachChild((child) => {
        todo.push(child);
      });
      opaque ||= node.kind === SyntaxKind.WithStatement || intrinsicLookup(node);
      jsx ||= isJsx(node);
    }
  }
  const result = { declarations, jsx, opaque: opaque || todo.length > 0, reads };
  indices.set(owner, result);
  return result;
}

function stable(fn: Callable): boolean {
  if (
    fn.body === undefined ||
    fn.modifiers?.some((item) => item.kind === SyntaxKind.Decorator) === true
  )
    return false;
  const uses = usesIn(fn.getSourceFile());
  if (uses.opaque) return false;
  if (!isFunctionDeclaration(fn) || fn.name === undefined) return true;
  return uses.reads.get(fn.name.text)?.some((id) => writeOf(id) !== undefined) !== true;
}

function constantFunction(statement: VariableStatement, name: string): Callable | undefined {
  if (!isConstant(statement)) return undefined;
  for (const variable of statement.declarationList.declarations) {
    if (isIdentifier(variable.name) && variable.name.text === name) {
      return callable(variable.initializer) && stable(variable.initializer)
        ? variable.initializer
        : undefined;
    }
  }
  return undefined;
}

function declaredExport(statement: Statement, name: string): Callable | undefined {
  if (!isFunctionDeclaration(statement) && !isVariableStatement(statement)) return undefined;
  if (statement.modifiers?.some((mod) => mod.kind === SyntaxKind.ExportKeyword) !== true)
    return undefined;
  if (isFunctionDeclaration(statement)) {
    const isDefault = statement.modifiers.some((mod) => mod.kind === SyntaxKind.DefaultKeyword);
    if ((isDefault ? name === 'default' : name === statement.name?.text) && stable(statement))
      return statement;
    return undefined;
  }
  return constantFunction(statement, name);
}

export function exportedFunction(
  modules: Modules,
  file: string,
  name: string,
): Callable | undefined {
  const { sourceFile } = modules.parse(file, false);
  for (const statement of sourceFile.statements) {
    const found = declaredExport(statement, name);
    if (found !== undefined) return found;
  }
  return undefined;
}

export function ownerOf(node: Node): Callable | undefined {
  for (let at = node.parent; at.kind !== SyntaxKind.SourceFile; at = at.parent) {
    if (callable(at)) return at;
  }
  return undefined;
}

function importedAs(statement: ImportDeclaration, local: string): string | undefined {
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier !== undefined) return undefined;
  const bindings = clause.namedBindings;
  const entry =
    bindings !== undefined && isNamedImports(bindings)
      ? bindings.elements.find((element) => element.name.text === local && !element.isTypeOnly)
      : undefined;
  const exported = entry === undefined ? undefined : (entry.propertyName ?? entry.name).text;
  return clause.name?.text === local ? 'default' : exported;
}

function shadowed(name: Identifier): boolean {
  for (let at = name.parent; at.kind !== SyntaxKind.SourceFile; at = at.parent) {
    if (callable(at) && usesIn(at).declarations.has(name.text)) return true;
  }
  return false;
}

/** Only source-resolved function bindings; unknown exports and locally shadowed imports stop here. */
export function functionAt(modules: Modules, name: Identifier): Callable | undefined {
  if (shadowed(name)) return undefined;
  const source = name.getSourceFile();
  if (usesIn(source).opaque) return undefined;
  const local = name.text;
  for (const statement of source.statements) {
    if (isFunctionDeclaration(statement) && statement.name?.text === local) {
      return stable(statement) ? statement : undefined;
    }
    if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) continue;
    const target = importedAs(statement, local);
    if (target === undefined) continue;
    const file = propertyImport(modules, source.fileName, statement.moduleSpecifier.text);
    return file === undefined ? undefined : exportedFunction(modules, file, target);
  }
  return undefined;
}
