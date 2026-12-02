import {
  type CallExpression,
  type Expression,
  type ImportDeclaration,
  isCallExpression,
  isClassDeclaration,
  isExportAssignment,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isModuleDeclaration,
  isNamespaceImport,
  isPropertyAccessExpression,
  isSourceFile,
  isStringLiteral,
  isVariableDeclaration,
  isVariableStatement,
  type NamedImportBindings,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { ownName } from './database-handle.ts';
import { importsOf, requiredOf } from './imported-modules.ts';
import { exportedNames } from './native-prototype-globals.ts';
import { bindingIdentifiers, freeReads } from './scope.ts';
import { isConstant } from './statements.ts';

/**
 * What the application's database's own module declares for the database alone — its schema and
 * its seed — which nothing writes but through the database, and so is no state of the module's
 * (`stateIn`): a table declared apart of the framework's `table`, `const projects = table({…})`, and
 * a name the module reads only within the arguments of the call that declares the database,
 * `database({ projects }, { seed })`, and exports not, which nothing reads once the module has
 * loaded. And the modules it imports for those alone — a seed, a schema, of a module of their own —
 * which what reaches the database's module reaches no further: what else it imports, or exports
 * again, a module a function of its calls among them, what reaches it reaches as any module's.
 */

/** The framework's module of `table` and `database`. */
const SERVER = '@arkorlab/reactive-state/server';

/** The framework's function that declares a table. */
const TABLE = 'table';

/** The framework's function that declares the database. */
const DATABASE = 'database';

/** What the database's own module declares for the database alone. */
export interface Schema {
  /** The names the module holds its schema and its seed by. */
  readonly names: ReadonlySet<string>;
  /** The modules it imports for those alone, by their files. */
  readonly files: ReadonlySet<string>;
}

/** What `schemaOf` reads the database's own module by. */
export interface SchemaReading {
  /** The name the module exports the database by: `db` of `@/db#db`. */
  readonly exported: string;
  /** The file of the application's a specifier of the module's names; none of a package's. */
  readonly targetOf: (specifier: string) => string | undefined;
}

/** Whether `statement` carries `export`, which hands what it declares to any module. */
function isExported(statement: Node & { readonly modifiers?: readonly Node[] }): boolean {
  return statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true;
}

/** The names `statement` declares with `export`: a variable's, a class's, a namespace's. */
function exportedBy(statement: Statement): readonly string[] {
  if (!isExported(statement)) {
    return [];
  }
  if (isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap(({ name }) =>
      bindingIdentifiers(name).map((each) => each.text),
    );
  }
  const name =
    isClassDeclaration(statement) || isModuleDeclaration(statement) ? statement.name : undefined;
  return name !== undefined && isIdentifier(name) ? [name.text] : [];
}

/**
 * What `statement` declares `exported`, of `locals` the module's names of it, by: the values of the
 * variables of those names, or what the module exports by default.
 */
function valuesOf(
  statement: Statement,
  exported: string,
  locals: ReadonlySet<string>,
): readonly Expression[] {
  if (isExportAssignment(statement)) {
    return exported === 'default' && !statement.isExportEquals ? [statement.expression] : [];
  }
  if (!isVariableStatement(statement)) {
    return [];
  }
  return statement.declarationList.declarations.flatMap(({ initializer, name }) => {
    return initializer !== undefined && isIdentifier(name) && locals.has(name.text)
      ? [initializer]
      : [];
  });
}

/**
 * The call of the framework's `database` `sourceFile`, the database's own module, declares its
 * export `exported` by: of `export const db = database(…)`, of `const handle = database(…)` it
 * exports as `db`, of `export default database(…)` — none where it declares it otherwise, by a call
 * of another function among them, which may keep what it is handed (`withViewer(database(…), …)`).
 */
function declarationOf(
  sourceFile: SourceFile,
  exported: string,
): { readonly call: CallExpression; readonly name: string } | undefined {
  const locals = new Set(sourceFile.statements.flatMap((each) => ownName(each, exported)));
  const callees = calleesOf(sourceFile, DATABASE);
  for (const statement of sourceFile.statements) {
    for (const value of valuesOf(statement, exported, locals)) {
      const declared = unwrapped(value);
      if (isCallExpression(declared)) {
        if (!calls(declared, callees, DATABASE)) return undefined;
        const { parent } = value;
        const name =
          isVariableDeclaration(parent) && isIdentifier(parent.name) ? parent.name.text : exported;
        return { call: declared, name };
      }
    }
  }
  return undefined;
}

/** Whether `node` is one of `nodes`, or stands within one. */
function isWithin(node: Node, nodes: ReadonlySet<Node>): boolean {
  for (let at: Node = node; !isSourceFile(at); at = at.parent) {
    if (nodes.has(at)) {
      return true;
    }
  }
  return false;
}

/**
 * Each name `sourceFile` reads beside its imports, with whether every read of it stands within
 * `nodes` — none a scope around it declares again (`freeReads`).
 */
function readsWithin(
  sourceFile: SourceFile,
  nodes: ReadonlySet<Node>,
): ReadonlyMap<string, boolean> {
  const within = new Map<string, boolean>();
  const reads = sourceFile.statements.flatMap((statement) =>
    isImportDeclaration(statement) || isExportDeclaration(statement) ? [] : freeReads(statement),
  );
  for (const read of reads) {
    within.set(read.text, (within.get(read.text) ?? true) && isWithin(read, nodes));
  }
  return within;
}

/** The names `statement`, an import, binds at run time: the default's, each it names, a namespace's. */
function importedLocals(statement: ImportDeclaration): readonly string[] {
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
    return [];
  }
  const named = clause.namedBindings;
  const own = clause.name === undefined ? [] : [clause.name.text];
  if (named === undefined) {
    return own;
  }
  if (isNamespaceImport(named)) {
    return [...own, named.name.text];
  }
  const values = named.elements.filter((each) => !each.isTypeOnly);
  return [...own, ...values.map((each) => each.name.text)];
}

/** The names a function of the framework's is called by, and its module imported whole by: `rs.table`. */
interface Callees {
  readonly names: ReadonlySet<string>;
  readonly namespaces: ReadonlySet<string>;
}

/** What `statement` binds of the framework's module, where it imports it at run time. */
function frameworkBindings(statement: Statement): NamedImportBindings | undefined {
  const clause =
    isImportDeclaration(statement) &&
    isStringLiteral(statement.moduleSpecifier) &&
    statement.moduleSpecifier.text === SERVER
      ? statement.importClause
      : undefined;
  return clause?.phaseModifier === SyntaxKind.TypeKeyword ? undefined : clause?.namedBindings;
}

/**
 * The names `sourceFile` calls the framework's function `exported` by — `table`, `t` of
 * `{ table as t }` — and those it imports the framework's module whole by, whose `exported` it calls.
 */
function calleesOf(sourceFile: SourceFile, exported: string): Callees {
  const names = new Set<string>();
  const namespaces = new Set<string>();
  for (const statement of sourceFile.statements) {
    const named = frameworkBindings(statement);
    if (named !== undefined && isNamespaceImport(named)) {
      namespaces.add(named.name.text);
    }
    const elements = named === undefined || isNamespaceImport(named) ? [] : named.elements;
    for (const each of elements) {
      if (!each.isTypeOnly && (each.propertyName ?? each.name).text === exported) {
        names.add(each.name.text);
      }
    }
  }
  return { names, namespaces };
}

/** Whether `value` calls the framework's function `exported`, by a name of `callees`. */
function calls(value: Expression, callees: Callees, exported: string): boolean {
  const callee = isCallExpression(value) ? unwrapped(value.expression) : undefined;
  if (callee !== undefined && isIdentifier(callee)) {
    return callees.names.has(callee.text);
  }
  return (
    callee !== undefined &&
    isPropertyAccessExpression(callee) &&
    callee.name.text === exported &&
    isIdentifier(callee.expression) &&
    callees.namespaces.has(callee.expression.text)
  );
}

/** The names of `sourceFile`'s top level that hold a table the framework's `table` declares. */
function tablesDeclaredIn(sourceFile: SourceFile): Set<string> {
  const callees = calleesOf(sourceFile, TABLE);
  const constants = sourceFile.statements.flatMap((statement) => {
    return isVariableStatement(statement) && isConstant(statement, sourceFile)
      ? statement.declarationList.declarations
      : [];
  });
  return new Set(
    constants.flatMap(({ initializer, name }) => {
      return initializer !== undefined &&
        isIdentifier(name) &&
        calls(unwrapped(initializer), callees, TABLE)
        ? [name.text]
        : [];
    }),
  );
}

/**
 * The files of `imports`, imports of `sourceFile`'s, that nothing else of it imports, exports again
 * or loads: what the module reaches through them alone.
 */
function filesAlone(
  sourceFile: SourceFile,
  imports: readonly ImportDeclaration[],
  targetOf: SchemaReading['targetOf'],
): ReadonlySet<string> {
  const specifiers = imports.flatMap((each) =>
    isStringLiteral(each.moduleSpecifier) ? [each.moduleSpecifier.text] : [],
  );
  // What else the module imports, exports again or loads: each import of `imports` read once.
  const rest = [...importsOf(sourceFile).map((each) => each.specifier), ...requiredOf(sourceFile)];
  for (const specifier of specifiers) {
    const at = rest.indexOf(specifier);
    if (at !== -1) {
      rest.splice(at, 1);
    }
  }
  const others = new Set(rest.map((specifier) => targetOf(specifier)));
  return new Set(
    specifiers.flatMap((specifier) => {
      const file = targetOf(specifier);
      return file === undefined || others.has(file) ? [] : [file];
    }),
  );
}

/**
 * What `sourceFile`, the database's own module, declares for the database alone (see above): the
 * names it holds its schema and its seed by, and the modules it imports for those alone.
 */
export function schemaOf(sourceFile: SourceFile, reading: SchemaReading): Schema {
  const declared = declarationOf(sourceFile, reading.exported);
  if (declared === undefined) return { files: new Set(), names: new Set() };
  const within = readsWithin(sourceFile, new Set(declared.call.arguments));
  const exported = new Set(exportedNames(sourceFile));
  const declaredExports = sourceFile.statements.flatMap((statement) => exportedBy(statement));
  for (const name of declaredExports) exported.add(name);
  const alone = (name: string): boolean => within.get(name) === true && !exported.has(name);
  const imports = sourceFile.statements.filter((statement): statement is ImportDeclaration => {
    const locals = isImportDeclaration(statement) ? importedLocals(statement) : [];
    return locals.length > 0 && locals.every((each) => alone(each));
  });
  const names = tablesDeclaredIn(sourceFile);
  for (const name of within.keys()) {
    if (alone(name)) {
      names.add(name);
    }
  }
  names.add(declared.name);
  return { files: filesAlone(sourceFile, imports, reading.targetOf), names };
}
