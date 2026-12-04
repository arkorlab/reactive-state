import path from 'node:path';

import {
  type BinaryExpression,
  type BindingName,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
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
import { bindingProjection, selected } from './input-selections.ts';
import { bindingIdentifiers, hoistedIn } from './scope.ts';
import { isConstant } from './statements.ts';

/**
 * What a module of the application's holds at its top level that may change once it has loaded:
 * its state, which any code of the isolate it is handed to may write between two renders, for a
 * viewer of its own. A binding another value may be assigned — a `let`, a `var`, wherever the
 * module's scope holds it — or one whose value is an object, which any code may change in place —
 * an object, an array, a regular expression, an instance, what a call answers, another name's —
 * and a class of static state, a namespace, and what the module exports by default of any of
 * those. Not a function, nor a class of no static state, nor a constant of what no code changes —
 * text, a number, a `bigint`, a boolean, `null`, `undefined` — nor an enum, nor an import, which is
 * the state of the module it imports, if any. A JSON document's module holds the object it parses
 * to, which it exports by default.
 */

/** The extension of a JSON document's module, which a bundler loads as the object it parses to. */
const JSON_EXTENSION = '.json';

/** What a module's state is read with, beside its code. */
export interface StateReading {
  /** The names the module holds the application's database by (`databaseNames`). */
  readonly handles: ReadonlySet<string>;
  /**
   * Of the database's own module, the names that hold its schema and its seed (`schemaOf`), which
   * the database alone reads as the module loads: none of another module.
   */
  readonly schema?: ReadonlySet<string> | undefined;
  /**
   * Whether `name`, of the module's top level, is a constant of what a builder of Drizzle's made
   * (`isBuilt`): a table, a column, an enum, a fragment of SQL. No state as it stands, where the
   * constant is of one call or one tag of the builder's (`isOneCall`): what code writes of it is
   * read where the code writes (`writtenAcross`, `Reach.keptIn`), a method of its own that changes
   * it among it (`drizzle-receivers.ts`).
   */
  readonly built?: ((name: string) => boolean) | undefined;
}

/** Whether `name` holds the database, or, of its own module, its schema or its seed. */
function exempts(reading: StateReading, name: string): boolean {
  return reading.handles.has(name) || reading.schema?.has(name) === true;
}

/**
 * Whether `value` is one call or one tag, of a name or of a member of names: `sqliteTable(…)`,
 * `` sql`count(*)` ``, `core.sqliteTable(…)`. None of a chain that calls or reads on of what a call
 * answers — `` sql`…`.queryChunks.slice() ``, `pgEnum(…).enumValues.map(…)` — which may answer a
 * list or an object of the language's, the module's own to write.
 */
function isOneCall(value: Expression): boolean {
  const made = unwrapped(value);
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
 * Whether the constant `name` of the value `made` is what a builder of Drizzle's made, itself
 * (`StateReading.built`, of one call or one tag): no state as it stands.
 */
function isBuilt(name: string, made: Expression, reading: StateReading): boolean {
  return isOneCall(made) && reading.built?.(name) === true;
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
function isSettled(node: Expression): boolean {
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
 * Whether `node` reads the database — a name the module holds it by (`handles`), or a table of it
 * by its name, `db.todos`, `db['todos']` — whose writes are commits the authority tracks: none of a
 * key the code computes, which may be anything the handle holds, nor a member of a table.
 */
function readsDatabase(node: Expression, handles: ReadonlySet<string>): boolean {
  const value = unwrapped(node);
  const held = isMember(value) ? unwrapped(value.expression) : value;
  return isIdentifier(held) && handles.has(held.text);
}

/** Whether a namespace holds types alone — interfaces, aliases, namespaces of them — and no value. */
export function holdsTypes(declaration: ModuleDeclaration): boolean {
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

/** Whether a binding takes a known primitive or function from fresh literal containers. */
function settledSelection(binding: BindingName, name: string, initial: Expression): boolean {
  const projection = bindingProjection(binding, name, []);
  if (projection === undefined || projection.fresh) return false;
  let value = initial;
  for (const step of projection.steps) {
    const container = unwrapped(value);
    if (!isObjectLiteralExpression(container) && !isArrayLiteralExpression(container)) return false;
    // A default may supply mutable state, and a missing field may be inherited.
    const member = selected(container, step.key);
    if (member.unknown || member.value === undefined || step.key === '__proto__') return false;
    if (step.fallback !== undefined && !isSettled(step.fallback)) return false;
    value = member.value;
  }
  return isSettled(value);
}

/**
 * The first name of `statement`'s that holds state, but the database's and, of its own module, its
 * schema's and its seed's (`exempts`).
 */
function variableState(
  statement: VariableStatement,
  sourceFile: SourceFile,
  reading: StateReading,
): string | undefined {
  const constant = isConstant(statement, sourceFile);
  for (const { initializer, name } of statement.declarationList.declarations) {
    const settled =
      constant &&
      isIdentifier(name) &&
      initializer !== undefined &&
      (isSettled(initializer) ||
        readsDatabase(initializer, reading.handles) ||
        isBuilt(name.text, initializer, reading));
    if (settled) continue;
    for (const each of bindingIdentifiers(name)) {
      if (exempts(reading, each.text)) continue;
      if (
        constant &&
        initializer !== undefined &&
        !isIdentifier(name) &&
        settledSelection(name, each.text, initializer)
      )
        continue;
      return each.text;
    }
  }
  return undefined;
}

/** The first name `statement`, of a module's top level, holds state by (see above). */
function stateOf(
  statement: Statement,
  sourceFile: SourceFile,
  reading: StateReading,
): string | undefined {
  if (hasModifier(statement, SyntaxKind.DeclareKeyword)) {
    return undefined;
  }
  if (isVariableStatement(statement)) {
    return variableState(statement, sourceFile, reading);
  }
  if (isClassDeclaration(statement)) {
    const name = statement.name?.text ?? 'default';
    return holdsStatics(statement.members) && !exempts(reading, name) ? name : undefined;
  }
  if (isModuleDeclaration(statement)) {
    const name = statement.name.text;
    return holdsTypes(statement) || exempts(reading, name) ? undefined : name;
  }
  if (isExportAssignment(statement)) {
    // A name the module exports by default holds state where its declaration does.
    const value = unwrapped(statement.expression);
    return isIdentifier(value) ||
      isSettled(value) ||
      readsDatabase(value, reading.handles) ||
      exempts(reading, 'default')
      ? undefined
      : 'default';
  }
  // A block, a loop or a branch: the `var`s it declares are the module's.
  const held = hoistedIn([statement])
    .flatMap((declaration) => bindingIdentifiers(declaration.name))
    .find((each) => !exempts(reading, each.text));
  return held?.text;
}

/**
 * The first name `sourceFile`, a module of the application's, holds state by at its top level (see
 * above) — `box` of `export const box = { viewer: '' }` — but the database, by a name it holds it by
 * (`handles`) or a table of it, and, of the database's own module, its schema and its seed
 * (`schema`): none where it holds none.
 */
export function stateIn(sourceFile: SourceFile, reading: StateReading): string | undefined {
  for (const statement of sourceFile.statements) {
    const held = stateOf(statement, sourceFile, reading);
    if (held !== undefined) {
      return held;
    }
  }
  return undefined;
}

/**
 * The name a module no script is holds state by: `default` of a JSON document's, the object it
 * parses to, which any code that imports it may change in place — none of another, whose value the
 * compile does not read.
 */
export function documentStateIn(file: string): string | undefined {
  return path.extname(file) === JSON_EXTENSION ? 'default' : undefined;
}
