import {
  type BindingElement,
  isAwaitExpression,
  isCallExpression,
  isIdentifier,
  isImportDeclaration,
  isNamedImports,
  isObjectBindingPattern,
  isStringLiteral,
  isVariableStatement,
  type ObjectBindingPattern,
  type SourceFile,
  SyntaxKind,
  type VariableDeclaration,
  type VariableStatement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isConstant } from './statements.ts';

/**
 * Which exports of the application's database's module are the database, as a route's judgement
 * reads the code that reads and writes through it (`database-handle.ts`): the export the compile's
 * `database` option names, and, where that one is declared by taking `reactiveDb`'s answer apart —
 * `export const { db, orm } = await reactiveDb(schema)`, of `@arkorlab/reactive-state/db` — the
 * names the same declaration binds of its `db` and its `orm`, by their own names or others. Nothing
 * else: no rest of that answer, no declaration that also binds anything but those two, each to a
 * name — a default, a pattern within, a key computed or written as text — no `let`, no declaration
 * another statement exports, no other statement that takes the answer apart later, no `reactiveDb`
 * called of the module imported whole or of a module that exports it again, no helper that calls
 * it, no other export of the module. Of `followedDb(follow)`, the option's export alone: the `orm`
 * beside it is a driver's, which its module imports.
 */

/** The framework's module of `reactiveDb`. */
const DB_MODULE = '@arkorlab/reactive-state/db';

/** The export of `DB_MODULE` whose answer holds the database. */
const OPENER = 'reactiveDb';

/** What `reactiveDb` answers: the authority's database, and the application's Drizzle of it. */
const PARTS: ReadonlySet<string> = new Set(['db', 'orm']);

/** The names `sourceFile` imports `reactiveDb` of the framework's `./db` by, as a value. */
function openersOf(sourceFile: SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    const clause =
      isImportDeclaration(statement) &&
      isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === DB_MODULE
        ? statement.importClause
        : undefined;
    const named =
      clause?.phaseModifier === SyntaxKind.TypeKeyword ? undefined : clause?.namedBindings;
    if (named === undefined || !isNamedImports(named)) {
      continue;
    }
    for (const element of named.elements) {
      if (!element.isTypeOnly && (element.propertyName ?? element.name).text === OPENER) {
        names.add(element.name.text);
      }
    }
  }
  return names;
}

/** Whether `statement` is an exported `const`: what no write gives another value. */
function isExportedConstant(statement: VariableStatement, sourceFile: SourceFile): boolean {
  return (
    statement.modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) === true &&
    isConstant(statement, sourceFile)
  );
}

/**
 * Whether `declaration` holds what a call of `reactiveDb`, by a name of `openers`, answers, awaited
 * or not.
 */
function opensDatabase(declaration: VariableDeclaration, openers: ReadonlySet<string>): boolean {
  if (declaration.initializer === undefined) {
    return false;
  }
  const held = unwrapped(declaration.initializer);
  const called = isAwaitExpression(held) ? unwrapped(held.expression) : held;
  return (
    isCallExpression(called) &&
    isIdentifier(called.expression) &&
    openers.has(called.expression.text)
  );
}

/** A name `reactiveDb`'s answer is taken apart into, with the part of it the name holds. */
interface Part {
  /** `db`, the authority's database, or `orm`, the application's Drizzle of it. */
  readonly key: string;
  readonly name: string;
}

/**
 * The name `element` binds of `db` or `orm`, by its own name or another — `db`, `database` of
 * `db: database` — and none where it binds anything else: a rest, a default, a pattern within it, a
 * key computed or written as text, another property.
 */
function partOf(element: BindingElement): Part | undefined {
  const bound = element.name;
  if (
    bound === undefined ||
    element.dotDotDotToken !== undefined ||
    element.initializer !== undefined
  ) {
    return undefined;
  }
  const key = element.propertyName ?? bound;
  return isIdentifier(key) && isIdentifier(bound) && PARTS.has(key.text)
    ? { key: key.text, name: bound.text }
    : undefined;
}

/** The names `pattern` binds of `db` and `orm`, where it binds nothing else (`partOf`). */
function partsOf(pattern: ObjectBindingPattern): readonly Part[] | undefined {
  const parts: Part[] = [];
  for (const element of pattern.elements) {
    const part = partOf(element);
    if (part === undefined) {
      return undefined;
    }
    parts.push(part);
  }
  return parts;
}

/**
 * What the exported `const` of `sourceFile` that takes `reactiveDb`'s answer apart into `name`,
 * and nothing but `db` and `orm`, binds: none where no declaration does.
 */
function openedParts(sourceFile: SourceFile, name: string): readonly Part[] | undefined {
  const openers = openersOf(sourceFile);
  for (const statement of sourceFile.statements) {
    if (!isVariableStatement(statement) || !isExportedConstant(statement, sourceFile)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      const parts =
        isObjectBindingPattern(declaration.name) && opensDatabase(declaration, openers)
          ? partsOf(declaration.name)
          : undefined;
      if (parts?.some((each) => each.name === name) === true) {
        return parts;
      }
    }
  }
  return undefined;
}

/**
 * The exports of `sourceFile`, the database's module, that are the database: `name`, the one the
 * compile's `database` option names, and, where an exported `const` takes `reactiveDb`'s answer
 * apart into `name` and nothing but `db` and `orm`, the others that declaration binds.
 */
export function databaseExports(sourceFile: SourceFile, name: string): ReadonlySet<string> {
  const parts = openedParts(sourceFile, name);
  return new Set(parts === undefined ? [name] : parts.map((each) => each.name));
}

/**
 * Those of them (`databaseExports`) that are the application's Drizzle of the database, the names
 * that declaration binds of `orm`: a call of a method of one — `orm.delete(todos)` — is a statement
 * the authority tracks. None of a database that `reactiveDb` does not open so, whose own methods
 * are the application's code.
 */
export function databaseClients(sourceFile: SourceFile, name: string): ReadonlySet<string> {
  const parts = openedParts(sourceFile, name) ?? [];
  return new Set(parts.filter((each) => each.key === 'orm').map((each) => each.name));
}
