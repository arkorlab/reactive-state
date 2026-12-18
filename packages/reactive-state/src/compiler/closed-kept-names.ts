import {
  type ArrowFunction,
  type BindingName,
  type ConstructorDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type GetAccessorDeclaration,
  type Identifier,
  type ImportDeclaration,
  isArrowFunction,
  isBlock,
  isCaseBlock,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isEnumDeclaration,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportClause,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isImportSpecifier,
  isMethodDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isNamedImports,
  isNamespaceImport,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  type MethodDeclaration,
  type Node,
  type SetAccessorDeclaration,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { isPrimitive, PRIMITIVE_GLOBALS } from './closed-immutable.ts';
import { bindingIdentifiers, hoistedIn, isBlockScoped, readsBinding } from './scope.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * What a name read in a function stands for, as the closed rules of what a module keeps between
 * calls read it (`closed-kept.ts`, `closed-part-uses.ts`): what declares it (`declarationOf`), and
 * whether that is a name a function declares — a parameter, a local, one of its blocks' — or a name
 * the module holds once: one its top level declares or imports, the own name of a function or a
 * class written there, `load` of `export const load = function load() { … }`, or a global's, which
 * nothing of the file declares. Of a name the module holds, what its declaration shows: a constant
 * of a primitive, or an enum, of which no use keeps anything; and, of a constant of another name or
 * of a member of one, that name — `db` of `const rows = db.todos` — whose declaration a constant of
 * the name alone shows the same of. A name is followed no further than the declarations of the
 * module's top level: an import's is the other module's, and a global's the host's.
 */

/** What a name the module holds once is declared as, of what the rule reads of its declaration. */
export interface HeldName {
  /** A global's, an import's, or a value of the module's own declaration. */
  readonly kind: 'global' | 'import' | 'value';
  /** Whether no use of it keeps anything: a primitive, an enum. */
  readonly settled: boolean;
  /**
   * Of a constant of a name, or of a member of one, the name as its initializer reads it: `db` of
   * `const rows = db.todos`.
   */
  readonly of?: Identifier | undefined;
}

/** A name a function or a loop declares, by its declaration, and the scope that declares it. */
interface Local {
  readonly local: Identifier;
  readonly scope: Node;
}

/** What a name read stands for: one a function declares, by its declaration, or one held once. */
type Named =
  | Local
  | {
      readonly held: HeldName;
      /**
       * The name it is declared by, where the source file's own scope declares it — of a function's
       * or a class's own name, the one that scope gives what it is written as.
       */
      readonly topLevel?: Identifier | undefined;
      /**
       * Of a name a block of the top level declares, what it is given, read beside it as a local's
       * is: `fn` of `const g = fn` in a loop's body.
       */
      readonly given?: Local | undefined;
    };

/** What declares a name: the identifier, and the scope it is declared in. */
interface Declaration {
  readonly declared: Identifier;
  readonly scope: Node;
}

/** A function that has parameters and a body of its own: any but a class. */
export type FunctionLike =
  | ArrowFunction
  | ConstructorDeclaration
  | FunctionDeclaration
  | FunctionExpression
  | GetAccessorDeclaration
  | MethodDeclaration
  | SetAccessorDeclaration;

/** A value of the module's that is none of the others. */
const VALUE: HeldName = { kind: 'value', settled: false };

/** A value no use of which keeps anything. */
const SETTLED: HeldName = { kind: 'value', settled: true };

/** What each scope declares, by name, read once. */
const DECLARED = new WeakMap<Node, ReadonlyMap<string, Identifier>>();

/** What each name of a module's top level is declared as, read once. */
const HELD = new WeakMap<Identifier, HeldName>();

/** What each name read stands for, read once. */
const NAMED = new WeakMap<Identifier, Named | undefined>();

/** Whether `node` is a function that has parameters and a body of its own. */
function isFunctionLike(node: Node): node is FunctionLike {
  return (
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node)
  );
}

/** The function `node` stands in, the nearest around it; none at a module's top level. */
export function functionOf(node: Node): FunctionLike | undefined {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (isFunctionLike(at)) {
      return at;
    }
  }
  return undefined;
}

/** Whether `list`, a list of declarations, declares constants: `const`, not `let` or `var`. */
function isConstantList(list: Node): boolean {
  return isVariableDeclarationList(list) && /^const\s/u.test(list.getText());
}

/**
 * The name `initializer`, a constant's, is read of, where it is a name or a member of one, by
 * names or by keys: `db` of `db.todos`.
 */
function readOf(initializer: Expression): Identifier | undefined {
  let at = insideOf(initializer);
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    at = insideOf(at.expression);
  }
  return isIdentifier(at) ? at : undefined;
}

/**
 * What a constant `declared` of the module's top level holds, of its `initializer`: of a name alone,
 * what the module's own declaration of it shows, as far as a chain of such constants goes.
 */
function constantHeld(declared: Identifier, initializer: Expression): HeldName {
  if (isPrimitive(initializer)) {
    return SETTLED;
  }
  const of = readOf(initializer);
  const named =
    of !== undefined && isIdentifier(insideOf(initializer))
      ? declaredIn(declared.getSourceFile()).get(of.text)
      : undefined;
  return { ...VALUE, of, settled: named !== undefined && heldAt(named).settled };
}

/** What the declaration of `declared`, a name of the module's top level, shows of it. */
function shownOf(declared: Identifier): HeldName {
  const { parent } = declared;
  if (isEnumDeclaration(parent)) {
    return SETTLED;
  }
  if (isVariableDeclaration(parent) && parent.name === declared) {
    return isConstantList(parent.parent) && parent.initializer !== undefined
      ? constantHeld(declared, parent.initializer)
      : VALUE;
  }
  const imported =
    isImportClause(parent) ||
    isImportSpecifier(parent) ||
    isNamespaceImport(parent) ||
    isImportEqualsDeclaration(parent);
  return imported ? { kind: 'import', settled: false } : VALUE;
}

/**
 * What a name `declared` of the module's top level is declared as (`shownOf`), read once: while it is
 * read, of a constant whose own name its value reads in turn, a value of none of the others.
 */
function heldAt(declared: Identifier): HeldName {
  let held = HELD.get(declared);
  if (held === undefined) {
    HELD.set(declared, VALUE);
    held = shownOf(declared);
    HELD.set(declared, held);
  }
  return held;
}

/** The names `names` bind, into `found`. */
function bindingsInto(names: readonly BindingName[], found: Map<string, Identifier>): void {
  for (const name of names) {
    for (const each of bindingIdentifiers(name)) {
      found.set(each.text, each);
    }
  }
}

/** What a block's statements declare, into `found`: its `let`s, `const`s, functions, classes, enums. */
function blockDeclared(statements: readonly Statement[], found: Map<string, Identifier>): void {
  for (const statement of statements) {
    if (isVariableStatement(statement) && isBlockScoped(statement.declarationList)) {
      bindingsInto(
        statement.declarationList.declarations.map((each) => each.name),
        found,
      );
    } else if (
      (isFunctionDeclaration(statement) ||
        isClassDeclaration(statement) ||
        isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      found.set(statement.name.text, statement.name);
    }
  }
}

/** What a function declares: its own name written in place, its parameters, its `var`s. */
function functionDeclared(fn: FunctionLike, found: Map<string, Identifier>): void {
  if (isFunctionExpression(fn) && fn.name !== undefined) {
    found.set(fn.name.text, fn.name);
  }
  bindingsInto(
    fn.parameters.map((each) => each.name),
    found,
  );
  const body = fn.body === undefined ? [] : hoistedIn([fn.body]);
  bindingsInto(
    body.map((each) => each.name),
    found,
  );
}

/** What `scope`, a function, a block, a loop's head, a `catch` or a class written in place, declares. */
function scopeDeclared(scope: Node): ReadonlyMap<string, Identifier> {
  const found = new Map<string, Identifier>();
  if (isFunctionLike(scope)) {
    functionDeclared(scope, found);
  } else if (isBlock(scope) || isModuleBlock(scope)) {
    blockDeclared(scope.statements, found);
  } else if (isCaseBlock(scope)) {
    blockDeclared(
      scope.clauses.flatMap((clause) => clause.statements),
      found,
    );
  } else if (isForStatement(scope) || isForOfStatement(scope) || isForInStatement(scope)) {
    const list = scope.initializer;
    if (list !== undefined && isVariableDeclarationList(list) && isBlockScoped(list)) {
      bindingsInto(
        list.declarations.map((each) => each.name),
        found,
      );
    }
  } else if (isCatchClause(scope) && scope.variableDeclaration !== undefined) {
    bindingsInto([scope.variableDeclaration.name], found);
  } else if (isClassExpression(scope) && scope.name !== undefined) {
    found.set(scope.name.text, scope.name);
  }
  return found;
}

/** The value names an import binds, into `found`: none of a type's alone. */
function importedNames(statement: ImportDeclaration, found: Map<string, Identifier>): void {
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
    return;
  }
  if (clause.name !== undefined) {
    found.set(clause.name.text, clause.name);
  }
  const bindings = clause.namedBindings;
  if (bindings !== undefined && isNamedImports(bindings)) {
    for (const element of bindings.elements) {
      if (!element.isTypeOnly) {
        found.set(element.name.text, element.name);
      }
    }
  } else if (bindings !== undefined) {
    found.set(bindings.name.text, bindings.name);
  }
}

/** What `sourceFile`'s top level declares and imports, by name. */
function topDeclared(sourceFile: SourceFile): ReadonlyMap<string, Identifier> {
  const found = new Map<string, Identifier>();
  for (const statement of sourceFile.statements) {
    if (isImportDeclaration(statement)) {
      importedNames(statement, found);
    } else if (isImportEqualsDeclaration(statement) && !statement.isTypeOnly) {
      found.set(statement.name.text, statement.name);
    } else if (isVariableStatement(statement)) {
      bindingsInto(
        statement.declarationList.declarations.map((each) => each.name),
        found,
      );
    } else if (
      (isFunctionDeclaration(statement) ||
        isClassDeclaration(statement) ||
        isEnumDeclaration(statement) ||
        isModuleDeclaration(statement)) &&
      statement.name !== undefined &&
      isIdentifier(statement.name)
    ) {
      found.set(statement.name.text, statement.name);
    } else {
      bindingsInto(
        hoistedIn([statement]).map((each) => each.name),
        found,
      );
    }
  }
  return found;
}

/** Whether `node` declares names for the code within it: a function, a block, a loop, a `catch`. */
function opensScope(node: Node): boolean {
  return (
    isSourceFile(node) ||
    isFunctionLike(node) ||
    isBlock(node) ||
    isModuleBlock(node) ||
    isCaseBlock(node) ||
    isForStatement(node) ||
    isForOfStatement(node) ||
    isForInStatement(node) ||
    isCatchClause(node) ||
    isClassExpression(node)
  );
}

/** What `scope` declares, read once: the top level's, of a source file. */
function declaredIn(scope: Node): ReadonlyMap<string, Identifier> {
  let found = DECLARED.get(scope);
  if (found === undefined) {
    found = isSourceFile(scope) ? topDeclared(scope) : scopeDeclared(scope);
    DECLARED.set(scope, found);
  }
  return found;
}

/** What `sourceFile`'s top level declares and imports, by name: the last, of a name given twice. */
export function topLevelOf(sourceFile: SourceFile): ReadonlyMap<string, Identifier> {
  return declaredIn(sourceFile);
}

/** Whether `scope` is a function, or stands within one. */
function inFunction(scope: Node): boolean {
  return isFunctionLike(scope) || (!isSourceFile(scope) && functionOf(scope) !== undefined);
}

/**
 * Whether `scope` is a function or a class written in place once, as the module loads, that
 * `declared` is the own name of: `load` of `export const load = function load() { … }`, not one a
 * function around it makes anew, nor a parameter of the name.
 */
function isOwnName(declared: Identifier, scope: Node): boolean {
  return (
    (isFunctionExpression(scope) || isClassExpression(scope)) &&
    scope.name === declared &&
    !inFunction(scope.parent)
  );
}

/** The name of the module's top level that `value`, an expression, is given to, where one is. */
function givenName(value: Node): Identifier | undefined {
  const { parent } = useOf(value);
  if (!isVariableDeclaration(parent) || !isIdentifier(parent.name)) {
    return undefined;
  }
  const declared = declaredIn(value.getSourceFile()).get(parent.name.text);
  return declared?.parent === parent ? declared : undefined;
}

/**
 * What a name that `scope` declares by `declared` stands for, read within it (`Named`): of a
 * function's or a loop's, what it is given, as of a loop's each, what the list it goes over holds,
 * `for (const fn of FNS)`; of a block's at the top level — a block, a loop's body, a `switch`, a
 * `catch`, a static block — the name itself, held once as the module's own, and what it is given
 * beside it, `const g = fn`.
 */
function standsFor(declared: Identifier, scope: Node): Named {
  if (isSourceFile(scope)) {
    return { held: heldAt(declared), topLevel: declared };
  }
  if (isOwnName(declared, scope)) {
    return { held: VALUE, topLevel: givenName(scope) };
  }
  if (inFunction(scope) || isForOfStatement(scope)) {
    return { local: declared, scope };
  }
  return { given: { local: declared, scope }, held: heldAt(declared) };
}

/** Whether `name`, read in a parameter of the function `scope`, is none of `declared`: a `var` of its body. */
function standsBefore(name: Identifier, declared: Identifier, scope: Node): boolean {
  const body = isFunctionLike(scope) ? scope.body : undefined;
  return body !== undefined && name.pos < body.pos && declared.pos >= body.pos;
}

/**
 * What declares `name`, a name read, given a value or declared, where it stands: the identifier of
 * the nearest scope around it that declares its text, and that scope; none of a global's, nor of a
 * name no scope reads so, a `var` of a namespace's block.
 */
export function declarationOf(name: Identifier): Declaration | undefined {
  const { text } = name;
  for (let scope: Node = name.parent; ; scope = scope.parent) {
    const declared = opensScope(scope) ? declaredIn(scope).get(text) : undefined;
    if (declared !== undefined && !standsBefore(name, declared, scope)) {
      return { declared, scope };
    }
    if (isSourceFile(scope)) {
      return undefined;
    }
  }
}

/**
 * What `read`, a name read, stands for (`Named`), by the nearest scope around it that declares its
 * text: none of what reads no binding, nor of a function's own `arguments`.
 */
function namedOf(read: Identifier): Named | undefined {
  const { text } = read;
  if (text === 'arguments' || !readsBinding(read)) {
    return undefined;
  }
  const found = declarationOf(read);
  return found === undefined
    ? { held: { kind: 'global', settled: PRIMITIVE_GLOBALS.has(text) } }
    : standsFor(found.declared, found.scope);
}

/** What `read`, a name read, stands for (`Named`), read once: none of what reads no binding. */
export function namedBy(read: Identifier): Named | undefined {
  if (!NAMED.has(read)) {
    NAMED.set(read, namedOf(read));
  }
  return NAMED.get(read);
}

/**
 * The name the module's top level declares or imports `read`, a name it holds once, by, where the
 * nearest declaration of `read` is the source file's own (`namedOf`), or the own name of what the
 * top level gives a name: none of a global's, nor of one a block of the top level declares again.
 */
export function topDeclarationOf(read: Identifier): Identifier | undefined {
  const named = namedBy(read);
  return named !== undefined && 'held' in named ? named.topLevel : undefined;
}
