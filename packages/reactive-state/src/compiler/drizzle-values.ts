import {
  type CallExpression,
  type Expression,
  type Identifier,
  type ImportClause,
  isBindingElement,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isImportDeclaration,
  isNamespaceImport,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isStringLiteral,
  isTaggedTemplateExpression,
  isVariableStatement,
  type Node,
  type ObjectBindingPattern,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { takenApartOf } from './block-declarations.ts';
import { literalName, unwrapped } from './bounded.ts';
import { isBuilder } from './builders.ts';
import { readsTopLevel } from './database-handle.ts';
import { constantInitializer } from './nearest-declarations.ts';
import { isConstant } from './statements.ts';
import { memberName } from './write-member-names.ts';

/**
 * What of the application's code is Drizzle's, as what a call hands to code that may write it is
 * read (`write-handed-values.ts`, `write-handed-climb.ts`), which takes every value handed to code
 * the compile does not read — a library's function — for written.
 *
 * - A call of a builder's function, or one through the application's Drizzle of the database,
 *   builds a query the database runs, and writes nothing it is handed (`isDrizzleCall`):
 *   `eq(projects.id, id)`, `inArray(todos.status, OPEN)`, `orm.select(FIELDS).from(projects)`,
 *   `` sql`…${OPEN}` ``, and a method of a constant of one, `query.orderBy(...ORDER)`. So neither
 *   does a function of the application's that hands what it is handed to such calls alone, and
 *   what such a call answers holds nothing of what it was given that a later call may write — but
 *   a `new` of a builder's class, and `sql.fromList`, which keep the list they are handed, by
 *   whatever name the code holds the class, the function or the builder, and of a call that
 *   borrows the function, `sql.fromList.call(undefined, chunks)` (`keepsHanded`).
 * - What a builder made — a table, a column, an enum, a fragment of SQL — is no state a module
 *   keeps (`isBuilt`, `drizzle-built.ts`, by whatever name: a table's maker's table, one read off
 *   the whole of a module, one exported again): code the compile does not read is handed it
 *   without writing it, `tx.insert(todos)` of a transaction's own client, `client.delete(todos)`
 *   of a client a function is handed. Code the compile reads that writes what it is handed writes
 *   it still. Nor is it a state its module holds to the judgement of a shared child and of a
 *   shell (`module-state.ts`). What a set operator answers is none: the first query it was
 *   handed, written into (`COMBINING`, there).
 * - A function that answers what it is handed keeps, itself — a table's own record of its columns
 *   — keeps the table where the answer is held past where it is read: `drizzle-lent.ts`.
 * - A method of what a builder made may change it, and where a module holds the value, a call of
 *   one as a request runs is a write of it: `drizzle-receivers.ts`.
 *
 * As `drizzle-orm` 0.45.4 ships its builders (`builders.ts`), their functions and the methods of
 * what they answer write none of what they are handed, but: a table's declaration, which names the
 * column builders it is handed as its module loads; `applyMixins`, a helper of Drizzle's own
 * classes that no application calls; `SQL`'s `append`, which pushes into the list its `SQL`
 * was made of — so a builder's class made anew and `sql.fromList` are read as keeping what they
 * are handed, to be written (`keepsHanded`); the set operators as functions, `union(left, right)`,
 * which push into `left` and answer it; and, of what they answer, `getTableColumns` and
 * `getViewSelectedFields`, which answer the record a table or a view keeps, not a copy. A builder
 * is no library here, whose import alone would make a route the request's, so what its calls do of
 * what they are handed is read here. Read them again whenever the dependency is upgraded.
 */

/** Each name a file imports, with the module's specifier and the export it is of (`*`: the whole). */
interface Imported {
  readonly specifier: string;
  readonly exported: string;
}

/** The names each file imports a value by, read once. */
const IMPORTS = new WeakMap<SourceFile, ReadonlyMap<string, Imported>>();

/** The names `clause`, an import's of the module `specifier`, binds a value by, into `names`. */
function noteImported(clause: ImportClause, specifier: string, names: Map<string, Imported>): void {
  if (clause.name !== undefined) {
    names.set(clause.name.text, { exported: 'default', specifier });
  }
  const named = clause.namedBindings;
  if (named === undefined) {
    return;
  }
  if (isNamespaceImport(named)) {
    names.set(named.name.text, { exported: '*', specifier });
    return;
  }
  for (const each of named.elements) {
    if (!each.isTypeOnly) {
      names.set(each.name.text, { exported: (each.propertyName ?? each.name).text, specifier });
    }
  }
}

/** The names `sourceFile` imports a value by, each with its module and the export it is of. */
export function importsOf(sourceFile: SourceFile): ReadonlyMap<string, Imported> {
  const known = IMPORTS.get(sourceFile);
  if (known !== undefined) {
    return known;
  }
  const names = new Map<string, Imported>();
  for (const statement of sourceFile.statements) {
    if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const clause = statement.importClause;
    if (clause !== undefined && clause.phaseModifier !== SyntaxKind.TypeKeyword) {
      noteImported(clause, statement.moduleSpecifier.text, names);
    }
  }
  IMPORTS.set(sourceFile, names);
  return names;
}

/** How many constants, or imports, a name is followed through to what it was made of, at most. */
export const FOLLOWED = { most: 8 } as const;

/**
 * The name `node` is reached from, down its members, calls and tags, where it is a name. None
 * through a `new`: a builder's class made anew keeps what it is handed (`keepsHanded`).
 */
export function rootName(node: Expression): Identifier | undefined {
  let at = unwrapped(node);
  for (;;) {
    if (isPropertyAccessExpression(at) || isElementAccessExpression(at) || isCallExpression(at)) {
      at = unwrapped(at.expression);
    } else if (isTaggedTemplateExpression(at)) {
      at = unwrapped(at.tag);
    } else {
      return isIdentifier(at) ? at : undefined;
    }
  }
}

/**
 * Whether `name`, a read of what its module binds at its top level, is an import of a builder's —
 * of one of the builders `of` takes, where it is given.
 */
export function isBuilderName(
  name: Identifier,
  of: (specifier: string) => boolean = isBuilder,
): boolean {
  return readsTopLevel(name) && of(importsOf(name.getSourceFile()).get(name.text)?.specifier ?? '');
}

/** A member a callee is, by its name, and what it is a member of. */
interface Member {
  readonly name: string;
  readonly of: Expression;
}

/** The members of a function that call it, or bind it, of a receiver they are handed. */
const BORROWING: ReadonlySet<string> = new Set(['apply', 'bind', 'call']);

/**
 * The function `at` borrows, where it is the callee of a borrowed call or what a `bind` answers:
 * `sql.fromList` of `sql.fromList.call`, of `sql.fromList.apply` and of `sql.fromList.bind(sql)`.
 */
export function borrowedOf(at: Expression): Expression | undefined {
  const member = isCallExpression(at) ? unwrapped(at.expression) : at;
  if (!isPropertyAccessExpression(member) || !BORROWING.has(member.name.text)) {
    return undefined;
  }
  // What a call answers is the function only of a `bind`.
  return isCallExpression(at) && member.name.text !== 'bind'
    ? undefined
    : unwrapped(member.expression);
}

/**
 * The member `callee` is, by its name or by text in brackets, through the constants that only name
 * it, the patterns that take it apart, and a call that borrows it: `fromList` of `sql.fromList`, of
 * `const make = sql.fromList`, of `const { fromList } = sql`, of `sql.fromList.call(…)` and of
 * `sql.fromList.bind(sql)`.
 */
export function memberOf(callee: Expression): Member | undefined {
  let at = unwrapped(callee);
  for (let step = 0; step < FOLLOWED.most; step += 1) {
    const borrowed = borrowedOf(at);
    if (borrowed !== undefined) {
      at = borrowed;
    } else if (isPropertyAccessExpression(at)) {
      return { name: at.name.text, of: at.expression };
    } else if (isElementAccessExpression(at)) {
      const name = literalName(at);
      return name === undefined ? undefined : { name, of: at.expression };
    } else {
      const next = isIdentifier(at) ? namedBy(at) : undefined;
      if (next === undefined || 'name' in next) {
        return next;
      }
      at = next.at;
    }
  }
  return undefined;
}

/**
 * What the name `name` stands for as a callee is read: the member a pattern takes it apart by, or
 * what the constant it is was made of, to read on from (`at`); none of a name declared otherwise.
 */
function namedBy(name: Identifier): Member | { readonly at: Expression } | undefined {
  const taken = takenApartOf(name);
  if (taken !== undefined) {
    return { name: taken.key, of: taken.of };
  }
  const made = constantInitializer(name);
  return made === undefined ? undefined : { at: unwrapped(made) };
}

/**
 * Whether `node` is reached from an import of a builder's, through the constants that hold one:
 * `SQL`, `Fragment` of `const Fragment = SQL`, `tagged.fromList` of `const tagged = sql` — of one
 * of the builders `of` takes, where it is given: `TOKEN.notNull()` of `const TOKEN = text()`.
 */
export function reachesBuilder(
  node: Expression,
  of: (specifier: string) => boolean = isBuilder,
): boolean {
  let root = rootName(node);
  for (let step = 0; root !== undefined && step < FOLLOWED.most; step += 1) {
    if (isBuilderName(root, of)) {
      return true;
    }
    const made = constantInitializer(root);
    root = made === undefined ? undefined : rootName(made);
  }
  return false;
}

/**
 * The functions of a builder's that keep the list they are handed, which a method of what they
 * answer writes into: `sql.fromList(chunks)` answers `new SQL(chunks)`, and `append` pushes there.
 */
const KEEPING: ReadonlySet<string> = new Set(['fromList']);

/** Whether `node`, a call, calls one of the functions that keep what they are handed (`KEEPING`), by any name. */
function callsKeeping(node: CallExpression): Member | undefined {
  const member = memberOf(node.expression);
  return member !== undefined && KEEPING.has(member.name) ? member : undefined;
}

/**
 * The names each file holds the application's Drizzle of the database by (`clientNames`), and the
 * formals that hold it (`drizzle-client-formals.ts`): `DatabaseNames`.
 */
export interface ClientNames {
  readonly clientsOf: (sourceFile: SourceFile) => ReadonlySet<string>;
  readonly formals: { readonly holds: (name: Identifier) => boolean };
}

/**
 * Whether `name` holds the application's Drizzle of the database (`clients`): a name its module
 * binds of it, or a formal that holds it, of a function a scope around the read declares.
 */
function holdsClient(name: Identifier, clients: ClientNames): boolean {
  return readsTopLevel(name)
    ? clients.clientsOf(name.getSourceFile()).has(name.text)
    : clients.formals.holds(name);
}

/**
 * Whether `node`, a call or a tag, is Drizzle's: reached from a name its module imports of a
 * builder, or from one that holds the application's Drizzle of the database (`clients`) — a name
 * the module binds of it, or a formal that holds it, `tx` of `orm.transaction(async (tx) => …)` —
 * or from a constant of such a call, `query` of `const query = orm.select().from(projects)`,
 * through as many as `FOLLOWED.most`. None of a `new`, nor of a function that keeps what it is
 * handed (`keepsHanded`); none of what a query settles to, `(await query).push(row)`: the rows are
 * the application's.
 */
export function isDrizzleCall(node: Node, clients: ClientNames): boolean {
  if (!isCallExpression(node) && !isTaggedTemplateExpression(node)) {
    return false;
  }
  let root = rootName(isTaggedTemplateExpression(node) ? node.tag : node.expression);
  for (let step = 0; root !== undefined && step < FOLLOWED.most; step += 1) {
    if (isBuilderName(root) || holdsClient(root, clients)) {
      // A function that keeps what it is handed is none of them, however it is reached.
      return !isCallExpression(node) || callsKeeping(node) === undefined;
    }
    const made = constantInitializer(root);
    root = made === undefined ? undefined : rootName(made);
  }
  return false;
}

/** What `name`, of `sourceFile`'s top level, is a constant of, where it is one. */
export function constantOf(sourceFile: SourceFile, name: string): Expression | undefined {
  for (const statement of sourceFile.statements) {
    if (!isVariableStatement(statement) || !isConstant(statement, sourceFile)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (isIdentifier(declaration.name) && declaration.name.text === name) {
        return declaration.initializer;
      }
    }
  }
  return undefined;
}

/** The key the pattern `pattern` binds the name `name` of, as text, where it binds it of one and not of the rest. */
function keyBound(pattern: ObjectBindingPattern, name: string): string | undefined {
  for (const element of pattern.elements) {
    const bound = isBindingElement(element) ? element.name : undefined;
    const binds =
      bound !== undefined && isIdentifier(bound) && element.dotDotDotToken === undefined;
    if (binds && bound.text === name) {
      return element.propertyName === undefined ? name : memberName(element.propertyName);
    }
  }
  return undefined;
}

/**
 * What `name`, of `sourceFile`'s top level, is taken apart of, where a constant's pattern binds it
 * of a member by its key: `drizzle` and `getTableColumns` of
 * `const { getTableColumns: columnsOf } = drizzle`.
 */
export function takenOf(
  sourceFile: SourceFile,
  name: string,
): { readonly key: string; readonly value: Expression } | undefined {
  for (const statement of sourceFile.statements) {
    if (!isVariableStatement(statement) || !isConstant(statement, sourceFile)) {
      continue;
    }
    for (const { initializer, name: pattern } of statement.declarationList.declarations) {
      const key = isObjectBindingPattern(pattern) ? keyBound(pattern, name) : undefined;
      if (key !== undefined && initializer !== undefined) {
        return { key, value: initializer };
      }
    }
  }
  return undefined;
}
