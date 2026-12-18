import {
  type BindingName,
  type ClassDeclaration,
  type FunctionDeclaration,
  type Identifier,
  type ImportClause,
  type ImportEqualsDeclaration,
  isArrowFunction,
  isBlock,
  isCaseBlock,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isConstructorDeclaration,
  isEnumDeclaration,
  isExternalModuleReference,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isMethodDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isNamespaceImport,
  isParameterDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  isStringLiteral,
  isVariableDeclarationList,
  isVariableStatement,
  type ModuleDeclaration,
  type Node,
  NodeFlags,
  type ParameterDeclaration,
  type SourceFile,
  type Statement,
  SyntaxKind,
  type VariableDeclaration,
  isSignatureDeclaration,
} from 'typescript/ast';

import { bindingIdentifiers, hoistedIn, isBlockScoped } from './scope.ts';

/**
 * What declares a name where a module's code reads it: the import it is; the variable a block, a
 * `switch`'s cases, a namespace, a classic `for`'s head, a function or the module declares of it —
 * a `var` anywhere in a function's own code, or in the module's — or a function's parameter; or the
 * namespaces of the name, merged. A `for … of`'s, a `for … in`'s or a `catch`'s variable is given
 * each pass anew, and declares nothing the code follows. What `declare` declares alone, a type's,
 * binds nothing as the code runs. Each scope's declarations are read once, by name: a lookup is no
 * walk of what it holds.
 */

/** The module a local name of an import names, and the export it is of it: `*` for the namespace. */
export interface Imported {
  readonly specifier: string;
  readonly name: string;
}

/**
 * A variable a scope declares: of a statement, of a classic `for`'s head, or a function's parameter,
 * which each call gives what it hands it, or its default where it hands it none.
 */
type Variable = ParameterDeclaration | VariableDeclaration;

/**
 * What declares a name where it is read: a variable, an import, the namespaces of the name — each
 * declaration of one, merged, which hold what their members do — or neither: a function, a class,
 * an enum of the module's own (its own declaration), which holds no import.
 */
interface Declaring {
  readonly variable?: Variable;
  readonly alias?: ImportEqualsDeclaration;
  readonly own?: Node;
  readonly imported?: Imported;
  readonly namespaces?: readonly ModuleDeclaration[];
}

/** The local names `clause` brings at run time, each with what it is of `specifier`'s module. */
function namesOf(clause: ImportClause, specifier: string): (readonly [string, Imported])[] {
  const names: (readonly [string, Imported])[] =
    clause.name === undefined ? [] : [[clause.name.text, { name: 'default', specifier }]];
  const named = clause.namedBindings;
  if (named !== undefined && isNamespaceImport(named)) {
    names.push([named.name.text, { name: '*', specifier }]);
  } else if (named !== undefined) {
    for (const element of named.elements) {
      if (!element.isTypeOnly) {
        names.push([
          element.name.text,
          { name: (element.propertyName ?? element.name).text, specifier },
        ]);
      }
    }
  }
  return names;
}

/**
 * The local names `statement` imports at run time, each with what it is of which module: of an
 * import, and of TypeScript's `import state = require('…')`, the module's namespace.
 */
function importedBy(statement: Statement): (readonly [string, Imported])[] {
  if (isImportEqualsDeclaration(statement)) {
    const reference = statement.moduleReference;
    return !statement.isTypeOnly &&
      isExternalModuleReference(reference) &&
      isStringLiteral(reference.expression)
      ? [[statement.name.text, { name: '*', specifier: reference.expression.text }]]
      : [];
  }
  if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) {
    return [];
  }
  const clause = statement.importClause;
  return clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword
    ? []
    : namesOf(clause, statement.moduleSpecifier.text);
}

/** Each module's imports by their local names, as `importsIn` reads them once. */
const IMPORTS = new WeakMap<SourceFile, ReadonlyMap<string, Imported>>();

/** Each local name the imports of `sourceFile` bring at run time, with what it is of which module. */
export function importsIn(sourceFile: SourceFile): ReadonlyMap<string, Imported> {
  let imports = IMPORTS.get(sourceFile);
  if (imports === undefined) {
    imports = new Map(sourceFile.statements.flatMap((statement) => importedBy(statement)));
    IMPORTS.set(sourceFile, imports);
  }
  return imports;
}

/** Whether `name` is among what `binding` declares. */
function binds(binding: BindingName, name: string): boolean {
  return bindingIdentifiers(binding).some((each) => each.text === name);
}

/** Whether `declare` declares `node` alone: a type's, which binds nothing as the code runs. */
function isAmbient(node: Node): boolean {
  // eslint-disable-next-line no-bitwise -- TypeScript says `declare` in these flags alone.
  return (node.flags & NodeFlags.Ambient) !== 0;
}

/** Whether `node` is a function: what hands each call its own parameters, and keeps its `var`s. */
function isFunction(node: Node): boolean {
  return (
    isFunctionDeclaration(node) ||
    isFunctionExpression(node) ||
    isArrowFunction(node) ||
    isMethodDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node)
  );
}

/**
 * The parameter of `node`, where it is a function, that declares `name`: given what each call hands
 * it, or its default where the call hands it none.
 */
function parameterOf(node: Node, name: string): ParameterDeclaration | undefined {
  if (!isFunction(node) || !isSignatureDeclaration(node)) {
    return undefined;
  }
  return node.parameters.find((parameter) => binds(parameter.name, name));
}

/**
 * Whether `node` hands each pass its own `name`: a `for … of`'s or a `for … in`'s variable, a
 * `catch`'s. A classic `for`'s head is declared once (`declarationsAt`).
 */
function givesEachPass(node: Node, name: string): boolean {
  if (isCatchClause(node)) {
    return node.variableDeclaration !== undefined && binds(node.variableDeclaration.name, name);
  }
  const initializer =
    isForOfStatement(node) || isForInStatement(node) ? node.initializer : undefined;
  return (
    initializer !== undefined &&
    isVariableDeclarationList(initializer) &&
    initializer.declarations.some((declaration) => binds(declaration.name, name))
  );
}

/** The code whose `var`s `at` keeps: a function's body, a class's static block's, a namespace's, the module. */
function varScopeOf(at: Node): Node | undefined {
  if (isSourceFile(at) || isModuleBlock(at)) {
    return at;
  }
  return isFunction(at) || isClassStaticBlockDeclaration(at)
    ? (at as { readonly body?: Node }).body
    : undefined;
}

/** The statements whose declarations `at` scopes: a block's, a `switch`'s cases', a namespace's, the module's. */
function statementsOf(at: Node): readonly Statement[] {
  if (isCaseBlock(at)) {
    return at.clauses.flatMap((clause) => clause.statements);
  }
  return isBlock(at) || isModuleBlock(at) || isSourceFile(at) ? at.statements : [];
}

/** Adds the names `variable` declares to `declared`, but those something before it declares. */
function addVariable(variable: VariableDeclaration, declared: Map<string, Declaring>): void {
  for (const name of bindingIdentifiers(variable.name)) {
    if (!declared.has(name.text)) {
      declared.set(name.text, { variable });
    }
  }
}

/**
 * Adds the namespace `statement` declares to `declared`: after the namespaces of its name before it,
 * or a function, a class, an enum it adds members to, which it merges with.
 */
function addNamespace(statement: ModuleDeclaration, declared: Map<string, Declaring>): void {
  const { name } = statement;
  const known = declared.get(name.text);
  if (isIdentifier(name) && known?.variable === undefined && !isAmbient(statement)) {
    declared.set(name.text, { ...known, namespaces: [...(known?.namespaces ?? []), statement] });
  }
}

/**
 * Adds what `statement` declares to `declared`: its variables, a function, a class, an enum or a
 * namespace — but a function, a class, an enum or a namespace `declare` declares alone, a read of
 * whose name reads what binds it as the code runs.
 */
function addDeclared(statement: Statement, declared: Map<string, Declaring>): void {
  if (isVariableStatement(statement)) {
    for (const variable of statement.declarationList.declarations) {
      addVariable(variable, declared);
    }
  } else if (isModuleDeclaration(statement)) {
    addNamespace(statement, declared);
  } else if (
    isImportEqualsDeclaration(statement) &&
    !statement.isTypeOnly &&
    !isExternalModuleReference(statement.moduleReference) &&
    !declared.has(statement.name.text)
  ) {
    declared.set(statement.name.text, { alias: statement });
  } else if (
    (isFunctionDeclaration(statement) ||
      isClassDeclaration(statement) ||
      isEnumDeclaration(statement)) &&
    statement.name !== undefined &&
    !isAmbient(statement)
  ) {
    addOwnDeclaration(statement, statement.name, declared);
  }
}

/**
 * Records a non-ambient function, class, or enum declaration in `declared`. A function hoists over
 * a same-scope `var` of its name whatever the statement order: it is the declaration then.
 */
function addOwnDeclaration(
  statement: ClassDeclaration | FunctionDeclaration | Statement,
  name: Identifier,
  declared: Map<string, Declaring>,
): void {
  const known = declared.get(name.text);
  const implemented =
    isFunctionDeclaration(statement) &&
    statement.body !== undefined &&
    known?.own !== undefined &&
    isFunctionDeclaration(known.own) &&
    known.own.body === undefined;
  const overVar = hoistsOverVar(statement, known);
  if (known === undefined || implemented || overVar) {
    declared.set(name.text, overVar ? { own: statement } : { ...known, own: statement });
  }
}

/** What each scope declares by name, as `declarationsAt` reads it once. */
const DECLARED = new WeakMap<Node, ReadonlyMap<string, Declaring>>();

/**
 * What `at` declares by name for what is read within it, the first declaration of a name first:
 * what the statements it scopes declare (`statementsOf`), what a classic `for`'s head declares, and
 * the `var`s anywhere in a function's own code or in the module's (`hoistedIn`); read once. None of
 * what scopes nothing.
 */
function declarationsAt(at: Node): ReadonlyMap<string, Declaring> | undefined {
  const head =
    isForStatement(at) && at.initializer !== undefined && isVariableDeclarationList(at.initializer)
      ? at.initializer.declarations
      : [];
  const scope = varScopeOf(at);
  const statements = statementsOf(at);
  if (scope === undefined && head.length === 0 && statements.length === 0) {
    return undefined;
  }
  let declared = DECLARED.get(at);
  if (declared === undefined) {
    const found = new Map<string, Declaring>();
    for (const statement of statements) {
      addDeclared(statement, found);
    }
    const hoisted = scope === undefined ? [] : hoistedIn([scope]);
    for (const variable of head) {
      addVariable(variable, found);
    }
    for (const variable of hoisted) {
      addVariable(variable, found);
    }
    declared = found;
    DECLARED.set(at, declared);
  }
  return declared;
}

/** The variable `at` declares `name` by, or a function, a class, an enum of its own (its own declaration). */
function declaredAt(at: Node, name: string): Declaring | undefined {
  return declarationsAt(at)?.get(name);
}

/** What each name read is declared by (`declaringOf`), as a walk asks it along every path it reads. */
const DECLARING = new WeakMap<Identifier, Declaring | undefined>();

/**
 * What declares `name` where it is read: the variable a scope around it declares of it — a
 * function's parameter among them, of which the code shows its default and what the function
 * assigns it, not what a call hands it — the import it is, the namespaces of the name, or what the
 * module's code declares otherwise (its own declaration); none of what each pass is handed anew, nor of a global.
 */
export function declaringOf(name: Identifier): Declaring | undefined {
  if (DECLARING.has(name)) return DECLARING.get(name);
  const declaring = nearestDeclaring(name);
  DECLARING.set(name, declaring);
  return declaring;
}

/** `declaringOf`'s walk out through the scopes around a name. */
function nearestDeclaring(name: Identifier): Declaring | undefined {
  const text = name.text;
  for (let at: Node = name.parent; ; at = at.parent) {
    const parameter = parameterOf(at, text);
    if (parameter !== undefined) {
      return { variable: parameter };
    }
    if (namesItself(at, text)) {
      return { own: at };
    }
    if (givesEachPass(at, text)) {
      return undefined;
    }
    const declared = declaredAt(at, text);
    if (declared !== undefined) {
      return declared;
    }
    if (isSourceFile(at)) {
      const imported = importsIn(at).get(text);
      return imported === undefined ? undefined : { imported };
    }
  }
}

/**
 * Whether `at` is a function or a class written as a value whose own name is `name`: what code
 * within it reads by the name.
 */
function namesItself(at: Node, name: string): boolean {
  return (isFunctionExpression(at) || isClassExpression(at)) && at.name?.text === name;
}

/**
 * Whether a declaration `at` scopes binds `name` as the code runs: none of a variable `declare`
 * declares alone, which names a global's type.
 */
function bindsAt(at: Node, name: string): boolean {
  const declared = declaredAt(at, name);
  return (
    declared !== undefined && (declared.variable === undefined || !isAmbient(declared.variable))
  );
}

/**
 * Whether `name` reads a global where it is read: nothing around it declares it — no scope, no
 * parameter, no function or class of its own name it is written in, no import; `declare` declares a
 * global's type alone — as CommonJS's `require` is read where no code of the module's declares it.
 */
export function readsGlobal(name: Identifier): boolean {
  const text = name.text;
  let fromParameter = false;
  for (let at: Node = name.parent; ; at = at.parent) {
    if (
      parameterOf(at, text) !== undefined ||
      givesEachPass(at, text) ||
      namesItself(at, text) ||
      (!fromParameter && bindsAt(at, text))
    ) {
      return false;
    }
    if (isSourceFile(at)) {
      return !importsIn(at).has(text);
    }
    fromParameter = isParameterDeclaration(at);
  }
}

/** The runtime import visible as `name` at `at`, none behind another lexical binding. */
export function importedAt(at: Node, name: string): Imported | undefined {
  return visibleDeclarationAt(at, name)?.imported;
}

/** The runtime declaration visible by name, respecting parameter initialization environments. */
function visibleDeclarationAt(at: Node, name: string): Declaring | undefined {
  let fromParameter = false;
  for (let around = at; ; around = around.parent) {
    if (givesEachPass(around, name)) return undefined;
    const declared = runtimeDeclarationAt(around, name, fromParameter);
    if (declared !== undefined) return declared;
    if (isSourceFile(around)) {
      const imported = importsIn(around).get(name);
      return imported === undefined ? undefined : { imported };
    }
    // Parameter initializers and their closures cannot see the function body's hoisted variables.
    fromParameter = isParameterDeclaration(around);
  }
}

/** One scope's value declaration, excluding erased declarations and unavailable body bindings. */
function runtimeDeclarationAt(
  at: Node,
  name: string,
  fromParameter: boolean,
): Declaring | undefined {
  const parameter = parameterOf(at, name);
  if (parameter !== undefined) return { variable: parameter };
  if (namesItself(at, name)) return { own: at };
  if (fromParameter) return undefined;
  const declared = declaredAt(at, name);
  return declared?.variable !== undefined && isAmbient(declared.variable) ? undefined : declared;
}

/** Whether `statement` is a `FunctionDeclaration` hoisting over an earlier same-scope `var`. */
function hoistsOverVar(
  statement: Node,
  known: { readonly own?: Node; readonly variable?: Node } | undefined,
): statement is FunctionDeclaration {
  if (known?.own !== undefined || !isFunctionDeclaration(statement)) return false;
  const variable = known?.variable;
  if (variable === undefined) return false;
  const list = variable.parent;
  return isVariableDeclarationList(list) && !isBlockScoped(list);
}
