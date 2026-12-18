import path from 'node:path';

import {
  type BinaryExpression,
  type ClassElement,
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isExportAssignment,
  isIdentifier,
  isInterfaceDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isObjectBindingPattern,
  isPropertyAccessExpression,
  isTaggedTemplateExpression,
  isTypeAliasDeclaration,
  isVariableStatement,
  type ModuleDeclaration,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
  type VariableStatement,
} from 'typescript/ast';

import { globalOf, unwrapped } from './bounded.ts';
import { isMember } from './database-handle.ts';
import { chainBase } from './drizzle-chains.ts';
import { bindingIdentifiers, hoistedIn } from './scope.ts';
import { isConstant } from './statements.ts';

/**
 * What a module of the application's holds at its top level that may change once it has loaded:
 * its state, which any code of the isolate it is handed to may write between two renders, for a
 * viewer of its own. A binding another value may be assigned — a `let`, a `var`, wherever the
 * module's scope holds it — or one whose value is an object, which any code may change in place —
 * an object, an array, a regular expression, an instance, what a call answers but a maker's
 * (`StateReading.makes`), another name's — and a class of static state, a namespace, and what the
 * module exports by default of any of those. Not a function, nor a class of no static state, nor a
 * constant of what no code changes — text, a number, a `bigint`, a boolean, `null`, `undefined` —
 * nor an enum, nor an import, which is the state of the module it imports, if any. A JSON
 * document's module holds the object it parses to, which it exports by default.
 */

/** The extension of a JSON document's module, which a bundler loads as the object it parses to. */
const JSON_EXTENSION = '.json';

/** What a module's state is read with, beside its code. */
export interface StateReading {
  /** The names the module holds the application's database by (`databaseNames`). */
  readonly handles: ReadonlySet<string>;
  /**
   * Whether `name`, of the module's top level, is a constant of what a builder of Drizzle's made
   * (`isBuilt`): a table, a column, an enum, a view, a fragment of SQL. No state as it stands, where
   * the constant is of one call or one tag of the builder's, of a chain of its own methods on one,
   * or of a name (`isBuiltShape`), or a name a pattern takes of a member of the whole of a module
   * (`takesBuilt`): what code writes of it is read where the code writes (`writtenAcross`,
   * `Reach.keptIn`), a method of its own that changes it among it (`drizzle-receivers.ts`).
   */
  readonly built?: ((name: string) => boolean) | undefined;
  /**
   * Whether `name`, of the module's top level — `default`, of what it exports by default — is a
   * constant of what a maker answers (`closed-makers.ts`): a component of React's `memo` or
   * `forwardRef`, a function of its `cache`, a font, a variant of `cva`. No state as it stands, as
   * a function is none: what code writes of it is read where the code writes.
   */
  readonly makes?: ((name: string) => boolean) | undefined;
}

/**
 * What of a module's top level may hold state, read of its syntax alone (`stateHoldersOf`): the
 * names it binds, of which the first that is no handle of the database (`exempts`) holds state — but
 * none where its value reads the database by a handle (`database`), or is a constant of a builder's
 * shape that `built` holds of (`built`), or, of a constant's pattern of keys (`taken`), each name
 * `built` holds of; nor is a name `makes` holds of. What a reading asks of it, it asks in that
 * order (`heldBy`).
 */
export interface StateHolder {
  /**
   * The names it binds, in their order: one of a constant of one name, a class, a namespace, or
   * `default` of what the module exports by default; each a pattern binds, or the `var`s a block
   * declares.
   */
  readonly names: readonly string[];
  /** The name its value reads the database by, itself or a table of it (`readsDatabase`). */
  readonly database?: string | undefined;
  /** Of a constant of one name whose value has a builder's shape (`isBuiltShape`), the name. */
  readonly built?: string | undefined;
  /** Whether its names are a constant's pattern of keys, each no state where `built` holds of it. */
  readonly taken?: boolean | undefined;
}

/** Whether `name` holds the database. */
function exempts(reading: StateReading, name: string): boolean {
  return reading.handles.has(name);
}

/**
 * Whether `value`, past a chain of a builder's own methods (`chainBase`), is one call or one tag,
 * of a name or of a member of names — `sqliteTable(…)`, `` sql`count(*)` ``, `core.sqliteTable(…)`,
 * `sqliteView('open_todos').as(…)`, `integer('created_at').notNull()` — or a name, `todos` of
 * `const listed = todos`. None of a chain that reads on of what a call answers, or calls another
 * method of it — `` sql`…`.queryChunks.slice() ``, `pgEnum(…).enumValues.map(…)`,
 * `` sql`…`.toQuery(…) `` — which may answer a list or an object of the language's, the module's
 * own to write.
 */
function isBuiltShape(value: Expression): boolean {
  const made = chainBase(value);
  if (made === undefined) {
    return false;
  }
  if (isIdentifier(made)) {
    return true;
  }
  let callee: Expression | undefined;
  if (isCallExpression(made)) {
    callee = unwrapped(made.expression);
  } else if (isTaggedTemplateExpression(made)) {
    callee = unwrapped(made.tag);
  }
  while (callee !== undefined && isPropertyAccessExpression(callee)) {
    callee = unwrapped(callee.expression);
  }
  return callee !== undefined && isIdentifier(callee);
}

/**
 * Whether the constant of `holder`, of a value of a builder's shape (`isBuiltShape`), is what a
 * builder of Drizzle's made, itself (`StateReading.built`): no state as it stands.
 */
function isBuilt(holder: StateHolder, reading: StateReading): boolean {
  return holder.built !== undefined && reading.built?.(holder.built) === true;
}

/**
 * Whether `each`, a name the constant's pattern of `holder` binds, is what a builder of Drizzle's
 * made (`StateReading.built`): one a pattern of keys takes of a member of the whole of a module,
 * `todos` of `const { projects, todos } = schema` of `import * as schema from '@/schema'`, which
 * `isBuilt` reads by its key. None of the rest it takes, `...others`, an object made anew, nor of a
 * pattern of a list.
 */
function takesBuilt(holder: StateHolder, each: string, reading: StateReading): boolean {
  return holder.taken === true && reading.built?.(each) === true;
}

/** The values no code changes: of no object, or a function's, which holds no state. */
const SETTLED_KINDS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrowFunction,
  SyntaxKind.BigIntLiteral,
  SyntaxKind.DeleteExpression,
  SyntaxKind.FalseKeyword,
  SyntaxKind.FunctionExpression,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.NullKeyword,
  SyntaxKind.NumericLiteral,
  SyntaxKind.PostfixUnaryExpression,
  SyntaxKind.PrefixUnaryExpression,
  SyntaxKind.StringLiteral,
  SyntaxKind.TemplateExpression,
  SyntaxKind.TrueKeyword,
  SyntaxKind.TypeOfExpression,
  SyntaxKind.VoidExpression,
]);

/** The globals of a value of no object. */
const SETTLED_GLOBALS: ReadonlySet<string> = new Set(['Infinity', 'NaN', 'undefined']);

/** The operators whose answer is either operand: `&&`, `||`, `??`, and those that assign of them. */
const EITHER_OPERAND: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The operators whose answer is their right operand: `,` and `=`. */
const RIGHT_OPERAND: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.CommaToken,
  SyntaxKind.EqualsToken,
]);

/** Whether `node` has the modifier `kind`: `declare`, `static`. */
function hasModifier(
  node: Node & { readonly modifiers?: readonly Node[] },
  kind: SyntaxKind,
): boolean {
  return node.modifiers?.some((modifier) => modifier.kind === kind) === true;
}

/** Whether a class holds state of its own: a static field, a static block, a static accessor. */
function holdsStatics(members: readonly ClassElement[]): boolean {
  return members.some((member) => {
    return (
      member.kind === SyntaxKind.ClassStaticBlockDeclaration ||
      (member.kind !== SyntaxKind.MethodDeclaration &&
        hasModifier(member, SyntaxKind.StaticKeyword))
    );
  });
}

/** Whether what `node` answers is a value no code changes (`SETTLED_KINDS`). */
export function isSettled(node: Expression): boolean {
  const value = unwrapped(node);
  if (SETTLED_KINDS.has(value.kind)) {
    return true;
  }
  if (isIdentifier(value)) {
    return SETTLED_GLOBALS.has(globalOf(value) ?? '');
  }
  if (isClassExpression(value)) {
    return !holdsStatics(value.members);
  }
  if (isConditionalExpression(value)) {
    return isSettled(value.whenTrue) && isSettled(value.whenFalse);
  }
  return isBinaryExpression(value) && isSettledBinary(value);
}

/**
 * The name `node` reads the database by, where the module holds it by that name — itself, or a
 * table of it by its name, `db.todos`, `db['todos']` — which the authority tracks: none of a key the
 * code computes, which may be anything the handle holds, nor a member of a table.
 */
function databaseRead(node: Expression): string | undefined {
  const value = unwrapped(node);
  const held = isMember(value) ? unwrapped(value.expression) : value;
  return isIdentifier(held) ? held.text : undefined;
}

/** Whether the value of `holder` reads the database, by a name the module holds it by (`handles`). */
function readsDatabase(holder: StateHolder, reading: StateReading): boolean {
  return holder.database !== undefined && reading.handles.has(holder.database);
}

/** Whether a namespace holds types alone — interfaces, aliases, namespaces of them — and no value. */
function holdsTypes(declaration: ModuleDeclaration): boolean {
  // `namespace A.B {}`: the innermost body is what the declaration holds.
  let { body } = declaration;
  while (body !== undefined && isModuleDeclaration(body)) {
    ({ body } = body);
  }
  if (body === undefined) {
    return true;
  }
  return (
    isModuleBlock(body) &&
    body.statements.every((statement) => {
      return (
        isInterfaceDeclaration(statement) ||
        isTypeAliasDeclaration(statement) ||
        (isModuleDeclaration(statement) && holdsTypes(statement))
      );
    })
  );
}

/** Whether what `node` answers is settled: of the operands it may answer, or of none. */
function isSettledBinary(node: BinaryExpression): boolean {
  const operator = node.operatorToken.kind;
  if (EITHER_OPERAND.has(operator)) {
    return isSettled(node.left) && isSettled(node.right);
  }
  // Any other operator answers text, a number, a `bigint` or a boolean, whatever its operands.
  return !RIGHT_OPERAND.has(operator) || isSettled(node.right);
}

/**
 * What each of `statement`'s declarations may hold state by, in their order: none of a constant of
 * one name whose value is settled (`isSettled`), whatever a reading says.
 */
function variableHolders(
  statement: VariableStatement,
  sourceFile: SourceFile,
): readonly StateHolder[] {
  const constant = isConstant(statement, sourceFile);
  return statement.declarationList.declarations.flatMap(
    ({ initializer, name }): readonly StateHolder[] => {
      if (constant && initializer !== undefined && isIdentifier(name)) {
        if (isSettled(initializer)) {
          return [];
        }
        const built = isBuiltShape(initializer) ? name.text : undefined;
        return [{ built, database: databaseRead(initializer), names: [name.text] }];
      }
      const names = bindingIdentifiers(name).map((each) => each.text);
      return names.length === 0 ? [] : [{ names, taken: constant && isObjectBindingPattern(name) }];
    },
  );
}

/** What `statement`, of a module's top level, may hold state by (see above). */
function holdersOf(statement: Statement, sourceFile: SourceFile): readonly StateHolder[] {
  if (hasModifier(statement, SyntaxKind.DeclareKeyword)) {
    return [];
  }
  if (isVariableStatement(statement)) {
    return variableHolders(statement, sourceFile);
  }
  if (isClassDeclaration(statement)) {
    return holdsStatics(statement.members) ? [{ names: [statement.name?.text ?? 'default'] }] : [];
  }
  if (isModuleDeclaration(statement)) {
    return holdsTypes(statement) ? [] : [{ names: [statement.name.text] }];
  }
  if (isExportAssignment(statement)) {
    // A name the module exports by default holds state where its declaration does.
    const value = unwrapped(statement.expression);
    return isIdentifier(value) || isSettled(value)
      ? []
      : [{ database: databaseRead(value), names: ['default'] }];
  }
  // A block, a loop or a branch: the `var`s it declares are the module's.
  const names = hoistedIn([statement]).flatMap((declaration) =>
    bindingIdentifiers(declaration.name).map((each) => each.text),
  );
  return names.length === 0 ? [] : [{ names }];
}

/**
 * The first name of `holder`'s that holds state as `reading` reads it, but the database's
 * (`exempts`): asked of the reading in this order, and only as far as it must be.
 */
function heldBy(holder: StateHolder, reading: StateReading): string | undefined {
  if (readsDatabase(holder, reading) || isBuilt(holder, reading)) {
    return undefined;
  }
  return holder.names.find((each) => {
    const isNone = exempts(reading, each) || takesBuilt(holder, each, reading);
    return !isNone && reading.makes?.(each) !== true;
  });
}

/**
 * What of `sourceFile`'s top level may hold state, in statement order (`StateHolder`), read of its
 * syntax alone: what `stateAmong` asks a reading of.
 */
export function stateHoldersOf(sourceFile: SourceFile): readonly StateHolder[] {
  return sourceFile.statements.flatMap((statement) => holdersOf(statement, sourceFile));
}

/**
 * The first name a module holds state by at its top level, of what it may hold state by
 * (`stateHoldersOf`), as `reading` reads it: asked of each holder in their order, and of none past
 * the first that holds state.
 */
export function stateAmong(
  holders: readonly StateHolder[],
  reading: StateReading,
): string | undefined {
  for (const holder of holders) {
    const held = heldBy(holder, reading);
    if (held !== undefined) {
      return held;
    }
  }
  return undefined;
}

/**
 * The first name `sourceFile`, a module of the application's, holds state by at its top level (see
 * above) — `box` of `export const box = { viewer: '' }` — but the database, by a name it holds it by
 * (`handles`) or a table of it: none where it holds none.
 */
export function stateIn(sourceFile: SourceFile, reading: StateReading): string | undefined {
  return stateAmong(stateHoldersOf(sourceFile), reading);
}

/**
 * The name a module no script is holds state by: `default` of a JSON document's, the object it
 * parses to, which any code that imports it may change in place — none of another, whose value the
 * compile does not read.
 */
export function documentStateIn(file: string): string | undefined {
  return path.extname(file) === JSON_EXTENSION ? 'default' : undefined;
}
