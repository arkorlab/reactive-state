import {
  type Identifier,
  type ImportDeclaration,
  type ImportEqualsDeclaration,
  isClassDeclaration,
  isEnumDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isQualifiedName,
  isNamedImports,
  isSourceFile,
  isVariableStatement,
  type ModuleBlock,
  type ModuleDeclaration,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { bindingIdentifiers } from './binding-identifiers.ts';
import { functionOf, namedBy } from './closed-kept-names.ts';
import { aliasMeaning, instantiated } from './namespace-meanings.ts';
import { hoistedIn } from './scope.ts';
import { isAmbient } from './type-syntax.ts';

/*
 * Which global a name the closed rule of what nothing tracks reads stands for (`globalNamed`): none
 * where a declaration around the read gives the name — of the scope it is read in, the lookup of
 * names' (`namedBy`), and of a namespace's bodies, merged as TypeScript merges them — but the
 * global's where only declarations that bind nothing that runs give it.
 */

/** Of each source file, the names a statement of its top level that runs declares (`runningNames`). */
const RUNNING = new WeakMap<SourceFile, ReadonlySet<string>>();

/** Of each source file and namespace's body, the bodies of each namespace it declares, by name. */
const BODIES = new WeakMap<Node, ReadonlyMap<string, readonly ModuleBlock[]>>();

/** Of each namespace's bodies, merged, the names any of them exports (`exportedBy`). */
const EXPORTED = new WeakMap<readonly ModuleBlock[], ReadonlySet<string>>();

/** Of each namespace's body, what it declares that runs, and exports (`namesIn`). */
const NAMES = new WeakMap<ModuleBlock, BodyNames>();

/**
 * Whether `declaration` binds nothing that runs: an ambient one (`isAmbient`), a namespace of types
 * alone, which is erased with them (`instantiated`), or an alias of `import … =` of a type alone
 * (`aliasMeaning`), which TypeScript erases too and a read of a value passes by, to the name around
 * it — the global's, of `import fetch = Types.fetch` of an interface.
 */
function bindsNothing(declaration: Node): boolean {
  return (
    isAmbient(declaration) ||
    (isModuleDeclaration(declaration) && !instantiated(declaration)) ||
    (isImportEqualsDeclaration(declaration) && aliasMeaning(declaration) === 'type')
  );
}

/** The names an import binds a value to: none of an import of types alone. */
function importedValueNames(statement: ImportDeclaration): readonly string[] {
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
    return [];
  }
  const names = clause.name === undefined ? [] : [clause.name.text];
  const bindings = clause.namedBindings;
  if (bindings === undefined) {
    return names;
  }
  return isNamedImports(bindings)
    ? [
        ...names,
        ...bindings.elements.filter((each) => !each.isTypeOnly).map((each) => each.name.text),
      ]
    : [...names, bindings.name.text];
}

/**
 * The names `statement`, of a source file's top level, declares where it runs — each kind the
 * lookup of names records (`topLevelOf`): an import of a value, a variable, a function, a class, an
 * enum or a namespace of a value, and a `var` a block of the top level declares — but none of a
 * declaration that binds nothing (`bindsNothing`).
 */
function runningOf(statement: Statement): readonly string[] {
  if (bindsNothing(statement)) {
    return [];
  }
  if (isImportDeclaration(statement)) {
    return importedValueNames(statement);
  }
  if (isImportEqualsDeclaration(statement)) {
    return [statement.name.text];
  }
  const named =
    isFunctionDeclaration(statement) ||
    isClassDeclaration(statement) ||
    isEnumDeclaration(statement) ||
    isModuleDeclaration(statement);
  if (named) {
    return statement.name !== undefined && isIdentifier(statement.name)
      ? [statement.name.text]
      : [];
  }
  const declarations = isVariableStatement(statement)
    ? statement.declarationList.declarations
    : hoistedIn([statement]);
  return declarations.flatMap((declaration) =>
    bindingIdentifiers(declaration.name).map((each) => each.text),
  );
}

/**
 * The names a statement of `sourceFile`'s top level declares where it runs (`runningOf`): a
 * variable's, a function's, a class's, an enum's or a namespace's of a value, each of which a
 * namespace that binds nothing merges with and takes nothing from.
 */
function runningNames(sourceFile: SourceFile): ReadonlySet<string> {
  let names = RUNNING.get(sourceFile);
  if (names === undefined) {
    names = new Set(sourceFile.statements.flatMap((statement) => runningOf(statement)));
    RUNNING.set(sourceFile, names);
  }
  return names;
}

/** Whether `statement`, of a namespace's body, is exported: a member of the namespace. */
function isExported(statement: Statement): boolean {
  const { modifiers } = statement as { readonly modifiers?: readonly Node[] };
  return modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true;
}

/**
 * The bodies of each namespace that `statements` declare, by its name, read once of their container
 * (`BODIES`): each declaration of a name whose body is written, which TypeScript merges.
 */
function bodiesIn(
  container: Node,
  statements: readonly Statement[],
): ReadonlyMap<string, readonly ModuleBlock[]> {
  let bodies = BODIES.get(container);
  if (bodies === undefined) {
    const found = new Map<string, ModuleBlock[]>();
    for (const statement of statements) {
      if (
        isModuleDeclaration(statement) &&
        isIdentifier(statement.name) &&
        statement.body !== undefined &&
        isModuleBlock(statement.body)
      ) {
        const name = statement.name.text;
        const named = found.get(name);
        if (named === undefined) {
          found.set(name, [statement.body]);
        } else {
          named.push(statement.body);
        }
      }
    }
    bodies = found;
    BODIES.set(container, bodies);
  }
  return bodies;
}

/**
 * The bodies of the namespace `declaration` is one of, which TypeScript merges: each declaration of
 * its name beside it whose body is written, itself among them (`bodiesIn`). Of a namespace a dotted
 * name declares within another, `namespace A.B { … }`, its own body alone.
 */
function bodiesOf(declaration: ModuleDeclaration): readonly ModuleBlock[] {
  const container = declaration.parent;
  if (isSourceFile(container) || isModuleBlock(container)) {
    return bodiesIn(container, container.statements).get(declaration.name.text) ?? [];
  }
  const { body } = declaration;
  return body !== undefined && isModuleBlock(body) ? [body] : [];
}

/** What a namespace's body declares that runs, read once (`namesIn`). */
interface BodyNames {
  /** Every name a statement of it declares that runs (`runningOf`). */
  readonly all: ReadonlySet<string>;
  /** Of those, the names it exports: the members other bodies of the namespace read. */
  readonly exported: ReadonlySet<string>;
}

/** What `body`, a namespace's, declares that runs, and exports, read once. */
function namesIn(body: ModuleBlock): BodyNames {
  let names = NAMES.get(body);
  if (names === undefined) {
    const all = new Set<string>();
    const exported = new Set<string>();
    for (const statement of body.statements) {
      for (const name of runningOf(statement)) {
        all.add(name);
        if (isExported(statement)) {
          exported.add(name);
        }
      }
    }
    names = { all, exported };
    NAMES.set(body, names);
  }
  return names;
}

/**
 * The names any of `bodies`, a namespace's merged, exports, read once of them (`EXPORTED`): the
 * members a body of it reads of the others.
 */
function exportedBy(bodies: readonly ModuleBlock[]): ReadonlySet<string> {
  const [only] = bodies;
  if (only !== undefined && bodies.length === 1) {
    return namesIn(only).exported;
  }
  let exported = EXPORTED.get(bodies);
  if (exported === undefined) {
    const names = new Set<string>();
    for (const body of bodies) {
      for (const name of namesIn(body).exported) {
        names.add(name);
      }
    }
    exported = names;
    EXPORTED.set(bodies, exported);
  }
  return exported;
}

/**
 * Whether a namespace around `read` gives its name, as TypeScript reads a namespace merged of
 * several bodies: a declaration of the body it stands in that runs, a `var` among them, which the
 * lookup of names reads of no body (`runningOf`), or a member another body of it exports —
 * `fetch('/status')` of one body beside `export function fetch` of another.
 */
function namespaceGives(read: Identifier): boolean {
  const name = read.text;
  for (let at: Node = read.parent; !isSourceFile(at); at = at.parent) {
    const namespace = at.parent;
    const gives =
      isModuleBlock(at) &&
      isModuleDeclaration(namespace) &&
      isIdentifier(namespace.name) &&
      (namesIn(at).all.has(name) || exportedBy(bodiesOf(namespace)).has(name));
    if (gives) {
      return true;
    }
  }
  return false;
}

/** Whether `node` stands within `around`. */
function isWithin(node: Node, around: Node | undefined): boolean {
  return around !== undefined && node.pos >= around.pos && node.end <= around.end;
}

/**
 * Whether a function in a parameter of which `read` stands — its name, or its default, not a
 * decorator, nor a method's computed name, which run in the scope around — declares its name by a
 * parameter: `value` of `function make(value, other = value) { var value = []; }`, which the lookup
 * of names reads past, as a `var` of the body declares the name again and no parameter sees the
 * body's (`namedBy`).
 */
function parameterGives(read: Identifier): boolean {
  for (let fn = functionOf(read); fn !== undefined; fn = functionOf(fn)) {
    const { parameters } = fn;
    const isInParameter = parameters.some(
      (parameter) => isWithin(read, parameter.name) || isWithin(read, parameter.initializer),
    );
    const declares = parameters.some((parameter) =>
      bindingIdentifiers(parameter.name).some((each) => each.text === read.text),
    );
    if (isInParameter && declares) {
      return true;
    }
  }
  return false;
}

/**
 * The alias of `import … =` that `node` stands in, where it stands in one: its own name, or a name of
 * what it refers to, which an alias of a value reads as the module runs and one of a type alone does
 * not, erased with it (`bindsNothing`).
 */
function aliasAround(node: Node): ImportEqualsDeclaration | undefined {
  for (let at = node.parent; !isSourceFile(at) && !isModuleBlock(at); at = at.parent) {
    if (isImportEqualsDeclaration(at)) {
      return at;
    }
  }
  return undefined;
}

/**
 * The global `node` reads, by its name: none where it is no name, or no binding's — the name a
 * namespace declares among them, and a member's that a qualified name reads, `Value` of
 * `Source.Value`, which binds nothing where it holds types alone — or where a
 * declaration around it gives the name — a parameter, a block's or a function's own, the top
 * level's, an import of a value (`namedBy`). A name another scope of the file declares is the
 * global's where it is read outside that scope: `fetch` of `() => fetch('/b')` beside
 * `(fetch) => fetch('/a')`. So is a name the top level gives by declarations that bind nothing
 * that runs alone (`bindsNothing`) — `declare global { … }`, `declare const`, `declare namespace`,
 * a namespace of types alone: `global` of `global.appState` beside an augmentation of it — but not
 * one a declaration that runs gives as well, a function a namespace of its name merges with
 * (`runningNames`); nor one a namespace around it gives (`namespaceGives`); nor, in a parameter's
 * name or default, one a parameter of the function declares that a `var` of its body declares again
 * (`parameterGives`).
 */
export function globalNamed(node: Node): string | undefined {
  if (!isIdentifier(node) || (isModuleDeclaration(node.parent) && node.parent.name === node)) {
    return undefined;
  }
  const alias = aliasAround(node);
  const member = isQualifiedName(node.parent) && node.parent.right === node;
  if (member || (alias !== undefined && (alias.name === node || bindsNothing(alias)))) {
    return undefined;
  }
  const named = namedBy(node);
  if (named === undefined || !('held' in named)) {
    return undefined;
  }
  const { held, topLevel } = named;
  const ambient =
    topLevel !== undefined &&
    bindsNothing(topLevel.parent) &&
    !runningNames(node.getSourceFile()).has(node.text);
  const isGlobal = (ambient || held.kind === 'global') && !namespaceGives(node);
  return isGlobal && !parameterGives(node) ? node.text : undefined;
}
