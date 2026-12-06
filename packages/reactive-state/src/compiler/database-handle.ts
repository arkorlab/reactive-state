import path from 'node:path';

import {
  type BindingElement,
  type ElementAccessExpression,
  type ExportSpecifier,
  type Expression,
  type Identifier,
  type ImportDeclaration,
  isCallExpression,
  isElementAccessExpression,
  isExportAssignment,
  isExportDeclaration,
  isExportSpecifier,
  isIdentifier,
  isImportAttribute,
  isImportClause,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isImportSpecifier,
  isNamedExports,
  isNamespaceExport,
  isNamespaceImport,
  isNoSubstitutionTemplateLiteral,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isStringLiteral,
  isVariableStatement,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { bindingIdentifiers, freeReads } from './scope.ts';
import { isConstant } from './statements.ts';
import { memberName } from './write-member-names.ts';

/**
 * The application's database, as a route's judgement reads the code that writes through it: a
 * write through a table of it — `db.todos.delete(id)` — is a commit the authority tracks, which
 * makes the views that read the table anew, and no state a module keeps between calls (`reach.ts`).
 * The handle is known by its module and its export: the module's own declaration of it, an import
 * of it by any name, and a `const` of either, which nothing assigns anew; a module that exports it
 * again is none of it. A table of it a `const` holds — `const todos = db.todos`, of the module's
 * own, or imported of the module that declares it — is written through as one of the handle's is
 * (`tableNames`). And what Next.js renders may use it nowhere (`databaseUseIn`): only the
 * authority's evaluation answers it, so any read of it there — by those names, by its module read
 * whole, or exported again or loaded — is taken for a call of it.
 */

/**
 * The application's database, as the compile names it (`<specifier>#<export>`): the module it is
 * exported of, and the export.
 */
export interface DatabaseExport {
  /** The module's file, resolved as the authority's registry imports it. */
  readonly file: string;
  /** The name it is exported by: `db` of `@/db#db`. */
  readonly name: string;
}

/** How the names a file holds the database by are read of each of its statements. */
interface Reading {
  readonly database: DatabaseExport;
  /** Whether the file is the database's own module. */
  readonly own: boolean;
  /** The file a specifier of the file's names, as the compile resolves the file's imports. */
  readonly resolve: (specifier: string) => string | undefined;
}

/**
 * The names `statement`, an import of values, binds `exported` to: `db`, and `database` of
 * `{ db as database }`.
 */
function importedAs(statement: ImportDeclaration, exported: string): readonly string[] {
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
    return [];
  }
  const named = clause.namedBindings;
  const own = exported === 'default' && clause.name !== undefined ? [clause.name.text] : [];
  if (named === undefined || isNamespaceImport(named)) {
    return own;
  }
  const bound = named.elements.filter(
    (each) => !each.isTypeOnly && (each.propertyName ?? each.name).text === exported,
  );
  return [...own, ...bound.map((each) => each.name.text)];
}

/**
 * The name `statement`, of a module's top level — the database's own, of its export — declares the
 * export `exported` by: `db` of `export const db = …` and of `export const { db } = …`, `handle` of
 * `export { handle as db }`, `db` of `export default db`.
 */
export function ownName(statement: Statement, exported: string): readonly string[] {
  if (isVariableStatement(statement)) {
    const exportedHere =
      statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true;
    const declared = statement.declarationList.declarations.flatMap((each) =>
      bindingIdentifiers(each.name),
    );
    return exportedHere && declared.some((name) => name.text === exported) ? [exported] : [];
  }
  if (isExportAssignment(statement)) {
    const value = unwrapped(statement.expression);
    return exported === 'default' && !statement.isExportEquals && isIdentifier(value)
      ? [value.text]
      : [];
  }
  const clause =
    isExportDeclaration(statement) &&
    !statement.isTypeOnly &&
    statement.moduleSpecifier === undefined
      ? statement.exportClause
      : undefined;
  return clause !== undefined && isNamedExports(clause)
    ? clause.elements
        .filter((each) => !each.isTypeOnly && each.name.text === exported)
        .map((each) => (each.propertyName ?? each.name).text)
    : [];
}

/**
 * The names `statement` binds the database to: an import of it, or, in the database's own module,
 * its declaration.
 */
function boundIn(statement: Statement, reading: Reading): readonly string[] {
  const { database } = reading;
  if (
    isImportDeclaration(statement) &&
    isStringLiteral(statement.moduleSpecifier) &&
    reading.resolve(statement.moduleSpecifier.text) === database.file
  ) {
    return importedAs(statement, database.name);
  }
  return reading.own ? ownName(statement, database.name) : [];
}

/**
 * Adds to `names` each `const` of `sourceFile`'s top level that holds one of them, as written or
 * wrapped — `(db)`, `db as Database`, `db satisfies Database` — in turn: what no write assigns
 * anew, as one could a `let`'s.
 */
function addConstants(sourceFile: SourceFile, names: Set<string>): void {
  const constants = sourceFile.statements.flatMap((statement) => {
    return isVariableStatement(statement) && isConstant(statement, sourceFile)
      ? statement.declarationList.declarations
      : [];
  });
  for (let grown = true; grown;) {
    grown = false;
    for (const { initializer, name } of constants) {
      const held = initializer === undefined ? undefined : unwrapped(initializer);
      if (
        held !== undefined &&
        isIdentifier(name) &&
        !names.has(name.text) &&
        isIdentifier(held) &&
        names.has(held.text)
      ) {
        names.add(name.text);
        grown = true;
      }
    }
  }
}

/**
 * The names `sourceFile` holds the application's database by: its declaration's, where the file is
 * its module; each an import of it binds, under any name, of a specifier `resolve` resolves to its
 * module, as the compile resolves the file's imports; and a `const` of one, in turn.
 */
export function databaseNames(
  sourceFile: SourceFile,
  database: DatabaseExport,
  resolve: (specifier: string) => string | undefined,
): ReadonlySet<string> {
  const reading: Reading = {
    database,
    own: path.resolve(sourceFile.fileName) === path.resolve(database.file),
    resolve,
  };
  const names = new Set(sourceFile.statements.flatMap((statement) => boundIn(statement, reading)));
  addConstants(sourceFile, names);
  return names;
}

/** Whether `node` reads a member by its name, or by text in brackets: `db.todos`, `db['todos']`. */
export function isMember(node: Node): node is ElementAccessExpression | PropertyAccessExpression {
  return (
    isPropertyAccessExpression(node) ||
    (isElementAccessExpression(node) && literalName(node) !== undefined)
  );
}

/** Each file's reads of what its top level binds (`freeReads`), as `readsTopLevel` reads them once. */
const TOP_LEVEL_READS = new WeakMap<SourceFile, ReadonlySet<Identifier>>();

/**
 * Whether `read` reads what its module binds at its top level — an import, a declaration of its
 * own — and not a name a scope around the read declares again (`freeReads`).
 */
export function readsTopLevel(read: Identifier): boolean {
  const sourceFile = read.getSourceFile();
  let reads = TOP_LEVEL_READS.get(sourceFile);
  if (reads === undefined) {
    reads = new Set(freeReads(sourceFile));
    TOP_LEVEL_READS.set(sourceFile, reads);
  }
  return reads.has(read);
}

/**
 * Whether `node` calls a method of a table of what `root` names — `db.todos.delete(id)`,
 * `db['todos'].delete(id)` — writing through it, not into it: an assignment to a member of it, or
 * a `delete` of one, writes the handle itself.
 */
export function callsTable(node: Node, root: Identifier): boolean {
  if (!isCallExpression(node)) {
    return false;
  }
  const method = unwrapped(node.expression);
  const table = isMember(method) ? unwrapped(method.expression) : undefined;
  return table !== undefined && isMember(table) && unwrapped(table.expression) === root;
}

/**
 * Whether `node` calls a method of what `table` names, a table of the database a name of its own
 * holds (`tableNames`) — `todos.delete(id)` of `const todos = db.todos` — writing through it, as
 * `callsTable` reads a call through the handle.
 */
export function callsHeldTable(node: Node, table: Identifier): boolean {
  if (!isCallExpression(node)) {
    return false;
  }
  const method = unwrapped(node.expression);
  return isMember(method) && unwrapped(method.expression) === table;
}

/**
 * Whether `value` is a table of the database, a member of it by its name — `db.todos`, as written or
 * wrapped — of a name the file holds the handle by (`handles`).
 */
function isTableOf(value: Expression, handles: ReadonlySet<string>): boolean {
  const held = unwrapped(value);
  const root = isMember(held) ? unwrapped(held.expression) : undefined;
  return root !== undefined && isIdentifier(root) && handles.has(root.text);
}

/**
 * The names of `sourceFile`'s top level that hold a table of the database, of a name the file holds
 * the handle by (`handles`): each `const` of a member of it by its name, `todos` of `const todos =
 * db.todos`, which no write assigns anew.
 */
function heldTables(sourceFile: SourceFile, handles: ReadonlySet<string>): Set<string> {
  const constants = sourceFile.statements.flatMap((statement) => {
    return isVariableStatement(statement) && isConstant(statement, sourceFile)
      ? statement.declarationList.declarations
      : [];
  });
  const tables = new Set<string>();
  for (const { initializer, name } of constants) {
    if (initializer === undefined) continue;
    const held = unwrapped(initializer);
    if (isIdentifier(name) && isTableOf(held, handles)) {
      tables.add(name.text);
    } else if (isObjectBindingPattern(name) && isIdentifier(held) && handles.has(held.text)) {
      for (const element of name.elements) {
        const table = destructuredTable(element);
        if (table !== undefined) tables.add(table);
      }
    }
  }
  return tables;
}

/** A single named table taken from the handle, including a renamed binding. */
function destructuredTable(element: BindingElement): string | undefined {
  const { name, propertyName } = element;
  if (
    name === undefined ||
    element.dotDotDotToken !== undefined ||
    element.initializer !== undefined ||
    !isIdentifier(name)
  )
    return undefined;
  return propertyName === undefined || memberName(propertyName) !== undefined
    ? name.text
    : undefined;
}

/** What `tableNames` reads a file and the modules it imports by. */
export interface TableReading {
  /** The names a file holds the handle by (`databaseNames`). */
  readonly handlesOf: (sourceFile: SourceFile) => ReadonlySet<string>;
  /** The parse of the module of the application's a specifier of `from`'s names; none of another. */
  readonly moduleOf: (specifier: string, from: string) => SourceFile | undefined;
}

/** Whether `sourceFile` exports one of the tables its top level holds (`heldTables`) as `exported`. */
function exportsTable(sourceFile: SourceFile, exported: string, reading: TableReading): boolean {
  const tables = heldTables(sourceFile, reading.handlesOf(sourceFile));
  addConstants(sourceFile, tables);
  return sourceFile.statements.some((statement) =>
    ownName(statement, exported).some((local) => tables.has(local)),
  );
}

/**
 * Each name `statement`, an import of values, binds, with the export it is of: `todos` of
 * `{ todos }`, `t` of `{ todos as t }`, and the default's — none of a namespace, nor of a type.
 */
function importedPairs(statement: ImportDeclaration): readonly (readonly [string, string])[] {
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
    return [];
  }
  const named = clause.namedBindings;
  const pairs: (readonly [string, string])[] =
    clause.name === undefined ? [] : [[clause.name.text, 'default']];
  if (named !== undefined && !isNamespaceImport(named)) {
    for (const each of named.elements) {
      if (!each.isTypeOnly) {
        pairs.push([each.name.text, (each.propertyName ?? each.name).text]);
      }
    }
  }
  return pairs;
}

/**
 * The names `statement`, an import of `from`'s, binds a table of the database by, of the module it
 * imports, which declares and exports it so (`exportsTable`).
 */
function importedTables(
  statement: Statement,
  from: string,
  reading: TableReading,
): readonly string[] {
  const imported =
    isImportDeclaration(statement) && isStringLiteral(statement.moduleSpecifier)
      ? reading.moduleOf(statement.moduleSpecifier.text, from)
      : undefined;
  if (imported === undefined || !isImportDeclaration(statement)) {
    return [];
  }
  return importedPairs(statement).flatMap(([local, exported]) =>
    exportsTable(imported, exported, reading) ? [local] : [],
  );
}

/**
 * The names `sourceFile` holds a table of the application's database by, whose methods it writes
 * through as it does through the handle's (`callsHeldTable`): each `const` of its top level that
 * holds one (`heldTables`), and each name it imports one by of a module of the application's that
 * declares and exports it so — `todos` of `import { todos } from '@/boards'`, of `export const
 * todos = db.todos` there — but none of a namespace, nor of a module that exports one again.
 */
export function tableNames(sourceFile: SourceFile, reading: TableReading): ReadonlySet<string> {
  const names = heldTables(sourceFile, reading.handlesOf(sourceFile));
  for (const statement of sourceFile.statements) {
    for (const each of importedTables(statement, sourceFile.fileName, reading)) {
      names.add(each);
    }
  }
  addConstants(sourceFile, names);
  return names;
}

/**
 * Whether `node` calls a method of what `receiver` is, by its name or by text in brackets: `delete`
 * of `db.todos` in `db.todos.delete(id)`.
 */
export function callsMethodOf(node: Node, receiver: Expression): boolean {
  if (!isCallExpression(node)) {
    return false;
  }
  const method = unwrapped(node.expression);
  return isMember(method) && unwrapped(method.expression) === unwrapped(receiver);
}

/** What a file's use of the application's database is read with. */
export interface Holding {
  readonly database: DatabaseExport;
  /** The names the file holds the handle by (`databaseNames`). */
  readonly handles: ReadonlySet<string>;
  /** The file a specifier of the file's names, as the compile resolves the file's imports. */
  readonly resolve: (specifier: string) => string | undefined;
}

/** Whether `specifier`, written as it is, names the database's module, as `holding` resolves it. */
function namesModule(specifier: Node | undefined, holding: Holding): boolean {
  return (
    specifier !== undefined &&
    (isStringLiteral(specifier) || isNoSubstitutionTemplateLiteral(specifier)) &&
    holding.resolve(specifier.text) === holding.database.file
  );
}

/**
 * The names `sourceFile` imports the database's module by whole: `store` of `import * as store
 * from '@/db'`, whose member of the database's export is the handle.
 */
function namespacesOf(sourceFile: SourceFile, holding: Holding): ReadonlySet<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    const clause =
      isImportDeclaration(statement) && namesModule(statement.moduleSpecifier, holding)
        ? statement.importClause
        : undefined;
    const named =
      clause?.phaseModifier === SyntaxKind.TypeKeyword ? undefined : clause?.namedBindings;
    if (named !== undefined && isNamespaceImport(named)) {
      names.add(named.name.text);
    }
  }
  return names;
}

/**
 * The members read past `node`, by a name or by text in brackets, past what wraps it alike
 * (`useOf`): `todos` and `findMany` of `db` in `db.todos.findMany(query)`.
 */
function membersPast(node: Node): readonly string[] {
  const names: string[] = [];
  let { at, parent } = useOf(node);
  while (
    (isPropertyAccessExpression(parent) || isElementAccessExpression(parent)) &&
    parent.expression === at
  ) {
    const name = isPropertyAccessExpression(parent) ? parent.name.text : literalName(parent);
    if (name === undefined) {
      break;
    }
    names.push(name);
    ({ at, parent } = useOf(parent));
  }
  return names;
}

/**
 * Whether `read`, within `specifier`, names an exported alias, a re-export's binding, or a type
 * alone — not a value of `sourceFile`'s own that `specifier` reads (`export { db }`, `export { db
 * as store }`).
 */
function isListedExport(read: Identifier, specifier: ExportSpecifier): boolean {
  const declaration = specifier.parent.parent;
  return (
    specifier.isTypeOnly ||
    !isExportDeclaration(declaration) ||
    declaration.isTypeOnly ||
    declaration.moduleSpecifier !== undefined ||
    (specifier.propertyName ?? specifier.name) !== read
  );
}

/** Whether `read` names what an import or an export lists, not a value it reads. */
function isListed(read: Identifier): boolean {
  const { parent } = read;
  if (isExportSpecifier(parent)) {
    return isListedExport(read, parent);
  }
  return (
    isImportSpecifier(parent) ||
    isImportClause(parent) ||
    isNamespaceImport(parent) ||
    isNamespaceExport(parent) ||
    isImportAttribute(parent) ||
    isImportEqualsDeclaration(parent)
  );
}

/**
 * Whether `read`, in the database's own module, is the module's export of it: `export { db }`,
 * `export default db` — no use of it.
 */
function isOwnExport(read: Identifier): boolean {
  const { parent } = useOf(read);
  return isExportSpecifier(read.parent) || isExportAssignment(parent);
}

/**
 * The use `read`, a read of a name `sourceFile` holds the database or its module by, makes of it,
 * as the code writes it: the handle and the members read of it — `db.todos.findMany` of a call,
 * `db.todos` of a table held by another name, `db` of the handle handed on — and of the module, the
 * member of the database's export, `db.todos` of `store.db.todos`; none of another member of the
 * module, `store.schema`.
 */
function useAt(
  read: Identifier,
  holding: Holding,
  namespaces: ReadonlySet<string>,
): string | undefined {
  const members = membersPast(read);
  if (holding.handles.has(read.text)) {
    return [read.text, ...members].join('.');
  }
  if (!namespaces.has(read.text)) {
    return undefined;
  }
  const [exported, ...past] = members;
  return exported === undefined || exported === holding.database.name
    ? [holding.database.name, ...past].join('.')
    : undefined;
}

/**
 * Whether `sourceFile` exports the database's module again, or its handle — `export * from '@/db'`,
 * `export { db } from '@/db'` — or loads the module as it runs, `import('@/db')`: what hands the
 * handle to code that reads it by a name no file of the application's imports it by.
 */
function handsModuleOn(sourceFile: SourceFile, holding: Holding): boolean {
  const reexports = sourceFile.statements.some((statement) => {
    if (
      !isExportDeclaration(statement) ||
      statement.isTypeOnly ||
      !namesModule(statement.moduleSpecifier, holding)
    ) {
      return false;
    }
    const clause = statement.exportClause;
    return (
      clause === undefined ||
      !isNamedExports(clause) ||
      clause.elements.some(
        (each) =>
          !each.isTypeOnly && (each.propertyName ?? each.name).text === holding.database.name,
      )
    );
  });
  let loads = false;
  const visit = (node: Node): void => {
    if (!loads) {
      loads =
        isCallExpression(node) &&
        node.expression.kind === SyntaxKind.ImportKeyword &&
        namesModule(node.arguments[0], holding);
      node.forEachChild(visit);
    }
  };
  if (!reexports) {
    sourceFile.forEachChild(visit);
  }
  return reexports || loads;
}

/**
 * The first use `sourceFile` makes of the application's database, as the code writes it (`useAt`):
 * a read of a name it holds the handle by (`databaseNames`) — a call through it, a table or the
 * handle held by another name or handed on, `const todos = db.todos`, `load(db)` — or of its
 * module, imported whole, by the database's export; or the module, or the handle, exported again
 * or loaded (`handsModuleOn`). Only an evaluation of the authority answers the handle — a
 * component's server part, a server operation, a guard — and what Next.js renders throws of a call
 * of it, wherever the code makes it: a read the compile does not follow to a call is taken for one.
 * None of a name a scope around the read declares again (`freeReads`), nor, in the database's own
 * module, of its export of it.
 */
export function databaseUseIn(sourceFile: SourceFile, holding: Holding): string | undefined {
  const own = path.resolve(sourceFile.fileName) === path.resolve(holding.database.file);
  const namespaces = namespacesOf(sourceFile, holding);
  for (const read of freeReads(sourceFile)) {
    const use = isListed(read) ? undefined : useAt(read, holding, namespaces);
    if (use !== undefined && !(own && isOwnExport(read))) {
      return use;
    }
  }
  return handsModuleOn(sourceFile, holding) ? holding.database.name : undefined;
}
