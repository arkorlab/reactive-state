import {
  type BindingName,
  type Expression,
  type Identifier,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isEnumDeclaration,
  isExternalModuleReference,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isModuleDeclaration,
  isNamespaceImport,
  isStringLiteral,
  isVariableStatement,
  type Node,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { reassignedTarget } from './framed-written-error-uses.ts';
import type { ImportOrigin, Reading, Walked } from './language-values.ts';
import { judge } from './load-time-judged.ts';
import { writtenName, writtenOf, writtenValues } from './load-time-writes.ts';
import { bindingIdentifiers, freeReads, hoistedIn } from './scope.ts';
import { isConstant } from './statements.ts';

/**
 * What a module's names are, as what it runs as it loads is read (`load-time-calls.ts`): what each
 * name it imports is of — an import, an import assignment, a `const`, a `let` or a `var` of
 * `require('…')` — what it declares at its top level, its own functions a call of is followed into,
 * which of its names holds a member of another, and what it writes into each of its constants, of
 * which those are judged (`judge`).
 */

/** The name of the global that loads a module by its specifier, as CommonJS does. */
const REQUIRE = 'require';

/** What a module of the application's that is not apart reaches, as a reason names it. */
export type Reached = 'a builder' | 'the database';

/** How a module's names are read (`namesOf`). */
export interface Names {
  readonly reading: Reading;
  /** Its own functions a call of is followed into, by name (`functionsOf`). */
  readonly functions: ReadonlyMap<string, Walked>;
  /** Each name of its top level that holds a member of another, or is it (`holdersOf`). */
  readonly holders: ReadonlyMap<string, string>;
  /** What each constant of its top level is declared of, by name. */
  readonly initializers: ReadonlyMap<string, Expression>;
  /**
   * What each name of its top level is declared of, as a write into it is read (`isMadeHere`): a
   * constant's initializer, a function's, a class's, an `enum`'s or a namespace's declaration —
   * none of a `let` or a `var`, which may be assigned again.
   */
  readonly sources: ReadonlyMap<string, Node>;
  /**
   * The names it may hold the database by, as a builder's call is handed them: `databaseNames`',
   * and each it imports a value by of the database's module, or of a module that reaches it, which
   * may export the database's names again.
   */
  readonly handles: ReadonlySet<string>;
  /**
   * Each name it imports of a module of the application's that is not apart, but the database's
   * own, with the module's specifier and what it reaches.
   */
  readonly reaches: ReadonlyMap<string, { readonly specifier: string; readonly reached: Reached }>;
  /** Whether it imports one of Drizzle's builders itself. */
  readonly builds: boolean;
}

/** What the modules a file imports are, as its names are read (`namesOf`). */
export interface ImportsOf {
  /** What the module `specifier` names is. */
  readonly origin: (specifier: string) => ImportOrigin;
  /** What it reaches, where it is a module of the application's that is not apart. */
  readonly reached?: (specifier: string) => Reached | undefined;
  /** Whether `specifier` names the database's module. */
  readonly database?: (specifier: string) => boolean;
  /** The names the file holds the database by (`databaseNames`). */
  readonly handles?: ReadonlySet<string>;
}

/** The specifier `value` loads as CommonJS does, `require('@/roles')`, where it is one. */
function requiredBy(value: Expression | undefined): string | undefined {
  const called = value === undefined ? undefined : unwrapped(value);
  if (
    called === undefined ||
    !isCallExpression(called) ||
    !isIdentifier(called.expression) ||
    called.expression.text !== REQUIRE
  ) {
    return undefined;
  }
  const [specifier] = called.arguments;
  return specifier !== undefined && isStringLiteral(specifier) ? specifier.text : undefined;
}

/**
 * Each name `statement` binds to a module it imports values of, with the module's specifier: an
 * import, an import assignment, and a `const`, a `let` or a `var` of `require('…')`, whole or taken
 * apart.
 */
function importedBy(statement: Statement): readonly (readonly [Identifier, string])[] {
  if (
    isImportEqualsDeclaration(statement) &&
    isExternalModuleReference(statement.moduleReference) &&
    isStringLiteral(statement.moduleReference.expression)
  ) {
    return [[statement.name, statement.moduleReference.expression.text]];
  }
  if (isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((each) => {
      const specifier = requiredBy(each.initializer);
      return specifier === undefined
        ? []
        : bindingIdentifiers(each.name).map((name) => [name, specifier] as const);
    });
  }
  if (!isImportDeclaration(statement) || !isStringLiteral(statement.moduleSpecifier)) {
    return [];
  }
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
    return [];
  }
  const specifier = statement.moduleSpecifier.text;
  const named = clause.namedBindings;
  let bound: readonly Identifier[] = [];
  if (named !== undefined) {
    bound = isNamespaceImport(named)
      ? [named.name]
      : named.elements.filter((each) => !each.isTypeOnly).map((each) => each.name);
  }
  return (clause.name === undefined ? bound : [clause.name, ...bound]).map(
    (name) => [name, specifier] as const,
  );
}

/** The name a function, a class, an `enum` or a namespace `statement` declares, where it is one. */
function declaredName(statement: Statement): string | undefined {
  return (isFunctionDeclaration(statement) ||
    isClassDeclaration(statement) ||
    isEnumDeclaration(statement) ||
    isModuleDeclaration(statement)) &&
    statement.name !== undefined &&
    isIdentifier(statement.name)
    ? statement.name.text
    : undefined;
}

/** The names `sourceFile` declares at its top level, and the `var`s of its blocks there. */
function declaredOf(sourceFile: SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const name of bindingIdentifiers(declaration.name)) {
          names.add(name.text);
        }
      }
    }
    const name = declaredName(statement);
    if (name !== undefined) {
      names.add(name);
    }
  }
  for (const declaration of hoistedIn(sourceFile.statements)) {
    for (const name of bindingIdentifiers(declaration.name)) {
      names.add(name.text);
    }
  }
  return names;
}

/**
 * The names of the top level the module assigns again, anywhere, by the name itself: `build` of
 * `build = …`, `build ??= …`, `({ build } = overrides)` and `for (build of all)` — none of
 * `build.label = …`, which writes a member of what it holds.
 */
function reassignedOf(free: ReadonlySet<Identifier>): ReadonlySet<string> {
  const names = new Set<string>();
  for (const name of free) {
    if (reassignedTarget(name)) {
      names.add(name.text);
    }
  }
  return names;
}

/**
 * The module's own functions a call of is followed into, by name: a function declaration of its
 * top level that it does not assign again (`reassignedOf`) — what such a name holds, the code does
 * not tell — and a `const` there of a function written in place. `free`, the file's reads of a name
 * no scope declares again.
 */
function functionsOf(
  sourceFile: SourceFile,
  free: ReadonlySet<Identifier>,
): ReadonlyMap<string, Walked> {
  const functions = new Map<string, Walked>();
  const reassigned = reassignedOf(free);
  for (const statement of sourceFile.statements) {
    if (
      isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      statement.body !== undefined &&
      !reassigned.has(statement.name.text)
    ) {
      functions.set(statement.name.text, statement);
    }
    if (!isVariableStatement(statement) || !isConstant(statement, sourceFile)) {
      continue;
    }
    for (const { initializer, name } of statement.declarationList.declarations) {
      const held = initializer === undefined ? undefined : unwrapped(initializer);
      if (
        held !== undefined &&
        isIdentifier(name) &&
        (isArrowFunction(held) || isFunctionExpression(held))
      ) {
        functions.set(name.text, held);
      }
    }
  }
  return functions;
}

/**
 * Adds to `holders` the name of the top level each name `declaration` binds holds a member of, or
 * is.
 */
function heldBy(
  name: BindingName,
  initializer: Expression | undefined,
  { holders, reading }: { readonly holders: Map<string, string>; readonly reading: Reading },
): void {
  const held = initializer === undefined ? undefined : writtenName(unwrapped(initializer));
  if (held === undefined || !reading.free.has(held)) {
    return;
  }
  for (const bound of bindingIdentifiers(name)) {
    holders.set(bound.text, held.text);
  }
}

/**
 * The name of the top level each name there holds a member of, or is — `TABLE` of
 * `const inner = TABLE.inner`, of `const alias = TABLE` and of `const { inner } = TABLE` — and what
 * each constant there is declared of.
 */
function holdersOf(
  sourceFile: SourceFile,
  reading: Reading,
): Pick<Names, 'holders' | 'initializers' | 'sources'> {
  const holders = new Map<string, string>();
  const initializers = new Map<string, Expression>();
  const sources = new Map<string, Node>();
  for (const statement of sourceFile.statements) {
    const name = declaredName(statement);
    if (name !== undefined) {
      sources.set(name, statement);
    }
    if (!isVariableStatement(statement)) {
      continue;
    }
    const constant = isConstant(statement, sourceFile);
    for (const declaration of statement.declarationList.declarations) {
      heldBy(declaration.name, declaration.initializer, { holders, reading });
      const { initializer } = declaration;
      if (initializer === undefined || !isIdentifier(declaration.name)) {
        continue;
      }
      // A `let` or a `var` may be assigned again: only a `const` tells what the name holds.
      if (constant) {
        sources.set(declaration.name.text, initializer);
        initializers.set(declaration.name.text, initializer);
      }
    }
  }
  return { holders, initializers, sources };
}

/** The name of the top level `name` holds at the last, down `holders` (`holdersOf`). */
function lastOf(name: string, holders: ReadonlyMap<string, string>): string {
  const seen = new Set<string>();
  let last = name;
  for (let held = holders.get(last); held !== undefined && !seen.has(held);) {
    seen.add(last);
    last = held;
    held = holders.get(last);
  }
  return last;
}

/**
 * What the module writes, anywhere, into each name of its top level — `TABLE.set('a', 1)`,
 * `queries.published = make`, `Object.assign(handles, more)` — and into the one it holds a member
 * of at the last (`holdersOf`), which those that hold it read again as they are judged.
 */
function writesOf(
  sourceFile: SourceFile,
  reading: Reading,
  holders: ReadonlyMap<string, string>,
): ReadonlyMap<string, readonly Expression[]> {
  const writes = new Map<string, Expression[]>();
  const lasts = new Map<string, string>();
  const imported = (name: Identifier): boolean =>
    reading.free.has(name) && reading.imports.has(name.text);
  const pending: Node[] = [sourceFile];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const target = writtenOf(node, imported);
    const name = target === undefined ? undefined : writtenName(target);
    if (target !== undefined && name !== undefined && reading.free.has(name)) {
      const values = writtenValues(node, target);
      let last = lasts.get(name.text);
      if (last === undefined) {
        last = lastOf(name.text, holders);
        lasts.set(name.text, last);
      }
      const into = new Set([last, name.text]);
      for (const held of into) {
        const known = writes.get(held) ?? [];
        known.push(...values);
        writes.set(held, known);
      }
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return writes;
}

/**
 * How `sourceFile`'s names are read (`Names`), `originOfImport` telling what the module of each of
 * its imports is, and `reachedBy` what one that is not apart reaches, where a reason is to say it;
 * its constants judged (`judge`).
 */
export function namesOf(sourceFile: SourceFile, of: ImportsOf): Names {
  const imports = new Map<string, ImportOrigin>();
  const reaches = new Map<string, { readonly specifier: string; readonly reached: Reached }>();
  const handles = new Set(of.handles);
  for (const statement of sourceFile.statements) {
    for (const [bound, specifier] of importedBy(statement)) {
      const origin = of.origin(specifier);
      imports.set(bound.text, origin);
      const reached = origin === 'application' ? of.reached?.(specifier) : undefined;
      if (reached !== undefined) {
        reaches.set(bound.text, { reached, specifier });
      }
      // Of a module that reaches the database, any value may be its name, exported again.
      if (reached === 'the database') {
        handles.add(bound.text);
      }
      if (of.database?.(specifier) === true) {
        handles.add(bound.text);
      }
    }
  }
  const free: ReadonlySet<Identifier> = new Set(freeReads(sourceFile));
  const functions = functionsOf(sourceFile, free);
  const reading: Reading = {
    answers: new Map(),
    declared: declaredOf(sourceFile),
    following: new Set(),
    frames: [],
    free,
    functions,
    imports,
    judged: new Map(),
    locals: new Map(),
    made: new Map(),
    owned: new Map(),
  };
  const held = holdersOf(sourceFile, reading);
  judge(sourceFile, reading, writesOf(sourceFile, reading, held.holders));
  return {
    ...held,
    builds: [...imports.values()].includes('builder'),
    functions,
    handles,
    reaches,
    reading,
  };
}
