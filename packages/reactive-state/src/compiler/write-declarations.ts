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
  isCaseClause,
  isCatchClause,
  isClassDeclaration,
  isClassExpression,
  isClassStaticBlockDeclaration,
  isConstructorDeclaration,
  isDefaultClause,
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
  isVariableDeclaration,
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
import { assignmentsIn, type Given, restOf, takenInto } from './write-assignments.ts';
import { hoistsOverVar, varInitializersIn } from './write-var-initializers.ts';

export type { Given, Keys } from './write-assignments.ts';
export { memberName } from './write-member-names.ts';

/**
 * What declares a name a module's code writes through, where the code reads it, and what the code
 * gives the name after it declares it (`write-origins.ts`): the import it is; the variable a block,
 * a `switch`'s cases, a namespace, a classic `for`'s head, a function or the module declares of it —
 * a `var` anywhere in a function's own code, or in the module's — or a function's parameter, and
 * each value an assignment gives it later, by `=`, a logical assignment (`??=`, `||=`, `&&=`), or a
 * pattern it takes apart into (`({ box: current } = state)`); what a compound assignment or a count
 * leaves it, `current += 1`, `current++`; or any member of what a loop of no declaration runs over,
 * `for (current of boxes)` (`write-assignments.ts`); or the namespaces of the name, merged. A
 * parameter is given what each call hands it, which the code does not show, or else its default,
 * which it does; a `for … of`'s, a `for … in`'s or a `catch`'s variable is given each pass anew, and
 * declares nothing the code follows. What `declare` declares alone, a type's, binds nothing as the
 * code runs. Each scope is read once, its declarations and its assignments by name: a lookup is no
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
export type Variable = ParameterDeclaration | VariableDeclaration;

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
 * Whether `node` hands each pass its own `name`: a `for … of` or `for … in` block-scoped variable, a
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
    isBlockScoped(initializer) &&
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

/** The code that keeps the `var`s `node` declares: the body of the function around it, or the module. */
function varScopeAround(node: Node): Node {
  for (let at = node.parent; ; at = at.parent) {
    const scope = varScopeOf(at);
    if (scope !== undefined) {
      return scope;
    }
  }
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
  if (isVariableStatement(statement) && isBlockScoped(statement.declarationList)) {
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
 * a same-scope `var` of its name whatever the statement order: it is the declaration then, the
 * `var`'s initializers folding into what it is given (`redeclaredTo`, `sharedBindings`).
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
    isForStatement(at) &&
    at.initializer !== undefined &&
    isVariableDeclarationList(at.initializer) &&
    isBlockScoped(at.initializer)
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
export function declaredAt(at: Node, name: string): Declaring | undefined {
  return declarationsAt(at)?.get(name);
}

/** What each name read is declared by (`declaringOf`), as a walk asks it along every path it reads. */
const DECLARING = new WeakMap<Identifier, Declaring | undefined>();

/** Whether each name read is a global's (`readsGlobal`), as a walk asks it along every path it reads. */
const GLOBAL_READS = new WeakMap<Identifier, boolean>();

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
  // Read once: each read of a native node's text decodes the string again, at every scope up.
  const { text } = name;
  let fromParameter = false;
  for (let at: Node = name.parent; ; at = at.parent) {
    const parameter = parameterOf(at, text);
    if (parameter !== undefined) {
      return { variable: parameter };
    }
    if (givesEachPass(at, text)) {
      return undefined;
    }
    const declared = fromParameter ? undefined : declaredAt(at, text);
    if (declared !== undefined) {
      return declared;
    }
    if (namesItself(at, text)) {
      return { own: at };
    }
    if (isSourceFile(at)) return importDeclaration(at, text);
    // The body bindings are unavailable while parameters and their closures are initialized.
    fromParameter = isParameterDeclaration(at);
  }
}

/** The declaration record for a module's runtime import by local name. */
function importDeclaration(file: SourceFile, name: string): Declaring | undefined {
  const imported = importsIn(file).get(name);
  return imported === undefined ? undefined : { imported };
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
  const known = GLOBAL_READS.get(name);
  if (known !== undefined) return known;
  const reads = globalAbove(name);
  GLOBAL_READS.set(name, reads);
  return reads;
}

function globalAbove(name: Identifier): boolean {
  // Read once: each read of a native node's text decodes the string again, at every scope up.
  const { text } = name;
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
export function visibleDeclarationAt(at: Node, name: string): Declaring | undefined {
  let fromParameter = false;
  for (let around = at; ; around = around.parent) {
    if (givesEachPass(around, name)) return undefined;
    const declared = runtimeDeclarationAt(around, name, fromParameter);
    if (declared !== undefined) return declared;
    if (isSourceFile(around)) return importDeclaration(around, name);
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
  const declared = fromParameter ? undefined : declaredAt(at, name);
  if (declared !== undefined && (declared.variable === undefined || !isAmbient(declared.variable)))
    return declared;
  return namesItself(at, name) ? { own: at } : undefined;
}

/**
 * Where `declaration` may be assigned: a parameter's function; a `var`'s function or module; else its
 * statement's scope.
 */
function scopeOf(declaration: BindingDeclaration): Node {
  if (isFunctionDeclaration(declaration) || isClassDeclaration(declaration)) {
    const around = declaration.parent;
    return isCaseClause(around) || isDefaultClause(around) ? around.parent : around;
  }
  if (isParameterDeclaration(declaration)) {
    return declaration.parent;
  }
  const list = declaration.parent;
  if (isVariableDeclarationList(list) && !isBlockScoped(list)) {
    return varScopeAround(list);
  }
  const around = list.parent.parent;
  return isCaseClause(around) || isDefaultClause(around) ? around.parent : around;
}

/**
 * A local declaration without a value starts as undefined. Parameters, ambient names and
 * iteration/catch bindings receive their values from outside the declaration.
 */
export function initiallyUndefinedLocal(name: Identifier): boolean {
  const variable = declaringOf(name)?.variable;
  if (
    variable === undefined ||
    !isVariableDeclaration(variable) ||
    variable.initializer !== undefined ||
    isAmbient(variable) ||
    !isVariableDeclarationList(variable.parent)
  )
    return false;
  const owner = variable.parent.parent;
  if (!isVariableStatement(owner) && !isForStatement(owner)) return false;
  for (const binding of sharedBindings(variable, name.text)) {
    if (isParameterDeclaration(binding) || isFunctionDeclaration(binding)) return false;
  }
  return true;
}

/** The value and binding defaults a declaration gives one selected name, loop heads included. */
export function initializedBy(declaration: Variable, name: string | Identifier): readonly Given[] {
  const target =
    typeof name === 'string'
      ? bindingIdentifiers(declaration.name).find((each) => each.text === name)
      : name;
  if (target === undefined) {
    return [];
  }
  const loop = isVariableDeclarationList(declaration.parent)
    ? declaration.parent.parent
    : undefined;
  if (loop !== undefined && (isForOfStatement(loop) || isForInStatement(loop))) {
    const [taken, ...defaults] = takenInto(target, declaration.name, loop.expression);
    const rest =
      isForOfStatement(loop) && restOf(target, declaration.name) ? { rest: true as const } : {};
    const element =
      taken === undefined ? [] : [{ ...taken, keys: [undefined, ...taken.keys], ...rest }];
    return [...element, ...defaults];
  }
  return takenInto(target, declaration.name, declaration.initializer);
}

/** The var scope whose hoisted `var` initializers share `declaration`'s runtime binding. */
function redeclaredScope(declaration: BindingDeclaration): Node | undefined {
  if (isClassDeclaration(declaration)) {
    return undefined;
  }
  if (isParameterDeclaration(declaration)) {
    return varScopeOf(declaration.parent);
  }
  if (isFunctionDeclaration(declaration)) {
    const scope = scopeOf(declaration);
    return scope === varScopeAround(declaration) ? scope : undefined;
  }
  return isVariableDeclarationList(declaration.parent) && !isBlockScoped(declaration.parent)
    ? scopeOf(declaration)
    : undefined;
}

/** Every declaration node that denotes the same hoisted `var` binding as `declaration`. */
function sharedBindings(declaration: BindingDeclaration, name: string): ReadonlySet<Node> {
  const shared = new Set<Node>([declaration]);
  const scope = redeclaredScope(declaration);
  if (scope === undefined) {
    return shared;
  }
  const variables = varInitializersIn(scope).get(name);
  if (variables !== undefined) {
    for (const variable of variables) {
      shared.add(variable);
    }
  }
  const parameter = isBlock(scope) ? parameterOf(scope.parent, name) : undefined;
  if (parameter !== undefined) {
    shared.add(parameter);
  }
  const own = declaredAt(scope, name)?.own;
  if (own !== undefined && isFunctionDeclaration(own)) {
    shared.add(own);
  }
  return shared;
}

/** Every initializer of the same var binding, including its copied parameter default. */
function redeclaredTo(declaration: BindingDeclaration, name: string): readonly Given[] {
  const scope = redeclaredScope(declaration);
  if (scope === undefined) {
    return [];
  }
  const parameter = isBlock(scope) ? parameterOf(scope.parent, name) : undefined;
  const variables = varInitializersIn(scope).get(name) ?? [];
  const values = variables.flatMap((variable) =>
    variable === declaration ? [] : initializedBy(variable, name),
  );
  const copied =
    parameter === undefined || parameter === declaration ? [] : initializedBy(parameter, name);
  return [...copied, ...values];
}

/** A source-written lexical declaration whose runtime binding can receive another value. */
type BindingDeclaration = Variable | FunctionDeclaration | ClassDeclaration;

/** What each lexical binding receives, read once per selected name. */
const ASSIGNED = new WeakMap<BindingDeclaration, Map<string, readonly Given[]>>();

/**
 * Each value a variable, parameter, function or class binding is given after it is declared, and
 * the keys it is taken by off it: `current = box`, `current ??= box`, `({ box: current } = state)`,
 * what `current += 1` or `current++` leaves it, any member of what `for (current of boxes)` runs
 * over; read once per bound name, including a name selected from a declaration's pattern.
 */
export function assignedTo(declaration: BindingDeclaration, bound?: Identifier): readonly Given[] {
  const name = bound ?? declaration.name;
  if (name === undefined || !isIdentifier(name)) {
    return [];
  }
  const byName = ASSIGNED.get(declaration) ?? new Map<string, readonly Given[]>();
  let given = byName.get(name.text);
  if (given === undefined) {
    const giving = assignmentsIn(scopeOf(declaration)).get(name.text) ?? [];
    const shared = sharedBindings(declaration, name.text);
    given = [
      ...redeclaredTo(declaration, name.text),
      ...giving.flatMap(({ target, given: values }) => {
        const declared = declaringOf(target);
        const binding = declared?.variable ?? declared?.own;
        return binding !== undefined && shared.has(binding) && target.text === name.text
          ? values
          : [];
      }),
    ];
    byName.set(name.text, given);
    ASSIGNED.set(declaration, byName);
  }
  return given;
}
