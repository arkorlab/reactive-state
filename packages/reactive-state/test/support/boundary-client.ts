import {
  type ExportDeclaration,
  type FunctionDeclaration,
  type ImportDeclaration,
  isExportDeclaration,
  isFunctionDeclaration,
  isImportDeclaration,
  isNamedExports,
  isNamedImports,
  isNamespaceImport,
  isStringLiteral,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';
import type { API } from 'typescript/sync';

import { isDirective, nameOf, parsedOutput, RUNTIME, unknownConstruct } from './boundary-syntax.ts';
import { type ModuleScope, readUnit, type ReadUnit, STATE_HOOKS } from './boundary-unit.ts';

/**
 * A component's client module (`<id>.client.tsx`, `print-boundary.ts`), read as its function
 * components: what each does (`boundary-unit.ts`), and the names the module exports each by. Its
 * statements may be imports, directives, function declarations and an export list; another throws.
 */

/** The framework's functions a client may call, and its types it may name. */
const RUNTIME_VALUES = new Set(['localOf', 'slotOf', 'stateOf', 'useReactiveState', 'useSites']);
const RUNTIME_TYPES = new Set(['ClientPartProps', 'StateInput']);

/** What a client module holds: its units, and each name it exports one by. */
export interface ReadClient {
  readonly units: readonly (ReadUnit & { readonly exported: 'default' | 'named' | undefined })[];
  /** Each unit the module exports, by the name it is exported by: `default` of the default. */
  readonly exports: ReadonlyMap<string, string>;
}

/** What the module imports that the units are read with. */
interface Imports {
  readonly runtime: Map<string, string>;
  readonly stateHooks: Set<string>;
  readonly reactNamespaces: Set<string>;
}

/** What an import of the framework's browser half binds: its functions and types, by name. */
function runtimeImport(statement: ImportDeclaration, file: string, imports: Imports): void {
  const bindings = statement.importClause?.namedBindings;
  if (
    bindings === undefined ||
    statement.importClause?.name !== undefined ||
    !isNamedImports(bindings)
  ) {
    unknownConstruct(file, statement, 'an import of the framework');
  }
  for (const element of bindings.elements) {
    const imported = nameOf(element.propertyName) ?? element.name.text;
    const known = element.isTypeOnly ? RUNTIME_TYPES : RUNTIME_VALUES;
    if (!known.has(imported)) unknownConstruct(file, element, 'an import of the framework');
    if (!element.isTypeOnly) imports.runtime.set(element.name.text, imported);
  }
}

/** What an import of React binds of its state hooks, or of the whole module. */
function reactImport(statement: ImportDeclaration, imports: Imports): void {
  const clause = statement.importClause;
  if (clause?.name !== undefined) imports.reactNamespaces.add(clause.name.text);
  const bindings = clause?.namedBindings;
  if (bindings !== undefined && isNamespaceImport(bindings)) {
    imports.reactNamespaces.add(bindings.name.text);
  } else if (bindings !== undefined) {
    for (const element of bindings.elements) {
      const imported = nameOf(element.propertyName) ?? element.name.text;
      if (STATE_HOOKS.has(imported)) imports.stateHooks.add(element.name.text);
    }
  }
}

/** What an import of another module binds: none of the framework's names. */
function otherImport(statement: ImportDeclaration, file: string): void {
  const bindings = statement.importClause?.namedBindings;
  if (bindings === undefined || !isNamedImports(bindings)) return;
  for (const element of bindings.elements) {
    if (RUNTIME_VALUES.has(element.name.text)) {
      unknownConstruct(file, element, 'a name of the framework imported of another module');
    }
  }
}

/** What `statement` imports of what the units are read with. */
function readImport(statement: ImportDeclaration, file: string, imports: Imports): void {
  const specifier = isStringLiteral(statement.moduleSpecifier)
    ? statement.moduleSpecifier.text
    : '';
  if (specifier === RUNTIME) runtimeImport(statement, file, imports);
  else if (specifier === 'react') reactImport(statement, imports);
  else otherImport(statement, file);
}

/** Each name `statement` exports a unit by: `export { Local as default, Control }`. */
function readExports(statement: ExportDeclaration, file: string, exports: Map<string, string>) {
  const clause = statement.exportClause;
  if (clause === undefined || statement.moduleSpecifier !== undefined || !isNamedExports(clause)) {
    unknownConstruct(file, statement, 'an export');
  }
  for (const element of clause.elements) {
    exports.set(nameOf(element.name) ?? '', nameOf(element.propertyName ?? element.name) ?? '');
  }
}

/** Whether `declaration` is the module's default export. */
function isDefault(declaration: FunctionDeclaration): boolean {
  const kinds = new Set(declaration.modifiers?.map((modifier) => modifier.kind));
  return kinds.has(SyntaxKind.ExportKeyword) && kinds.has(SyntaxKind.DefaultKeyword);
}

/** How each unit is exported, of the names it is exported by: as the default where it is. */
function exportedOf(
  exports: ReadonlyMap<string, string>,
): ReadonlyMap<string, 'default' | 'named'> {
  const exported = new Map<string, 'default' | 'named'>();
  for (const [name, local] of exports) {
    if (exported.get(local) !== 'default') {
      exported.set(local, name === 'default' ? 'default' : 'named');
    }
  }
  return exported;
}

/** The units of `sourceFile`, the client module at `file`. */
function clientOf(file: string, sourceFile: SourceFile): ReadClient {
  const imports: Imports = {
    reactNamespaces: new Set(),
    runtime: new Map(),
    stateHooks: new Set(),
  };
  const declarations: FunctionDeclaration[] = [];
  const exports = new Map<string, string>();
  for (const statement of sourceFile.statements) {
    if (isImportDeclaration(statement)) readImport(statement, file, imports);
    else if (isExportDeclaration(statement)) readExports(statement, file, exports);
    else if (isFunctionDeclaration(statement) && statement.name !== undefined) {
      declarations.push(statement);
      if (isDefault(statement)) exports.set('default', statement.name.text);
    } else if (!isDirective(statement)) {
      unknownConstruct(file, statement, 'a statement of a client');
    }
  }
  const units = new Set(declarations.map((declaration) => declaration.name?.text ?? ''));
  const scope: ModuleScope = { file, sourceFile, units, ...imports };
  const exported = exportedOf(exports);
  return {
    exports,
    units: declarations.map((declaration) => {
      const unit = readUnit(declaration, scope);
      return { ...unit, exported: exported.get(unit.name) };
    }),
  };
}

/** The client module at `file`, of `text`, read. */
export function readClient(api: API, file: string, text: string): ReadClient {
  return parsedOutput(api, file, text, (sourceFile) => clientOf(file, sourceFile));
}
