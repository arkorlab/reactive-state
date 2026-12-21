import {
  type ExportDeclaration,
  type Identifier,
  type ImportClause,
  isExportDeclaration,
  isExternalModuleReference,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isNamedExports,
  isNamespaceImport,
  isStringLiteral,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { unnamedLoadIn } from './load-specifiers.ts';
import type { Modules } from './modules.ts';

/**
 * Every module the application runs, of the files the compile gives as its roots (`filesRun`)
 * before any judgement reads one; and every call the application's modules make of a function
 * another module exports (`ExportCalls`), so that a judgement reads the same of them whichever it
 * reads first.
 */

/** What a module of the application's reads of another: an export, by its name or as a whole. */
interface Use {
  /** The export it reads: `default` of a default import, `*` of the module whole. */
  readonly name: string;
  /** The name it binds the export by, which its code reads; none of an export it exports again. */
  readonly local?: Identifier | undefined;
  /** Of `*`, whether it reads every export but the default, as `export *` exports them again. */
  readonly named?: true;
}

/** What the application's modules read of each other, read once of every one of them. */
interface Uses {
  /** Whether a module loads one by a name it computes, `import(name)`, which may be any. */
  readonly unnamed: boolean;
  /** By the file each is of, what the modules read of it. */
  readonly of: ReadonlyMap<string, readonly Use[]>;
}

/** The specifier `statement` names a module by, written as a literal. */
function specifierOf(statement: Statement): string | undefined {
  if (isImportEqualsDeclaration(statement)) {
    const reference = statement.moduleReference;
    return !statement.isTypeOnly &&
      isExternalModuleReference(reference) &&
      isStringLiteral(reference.expression)
      ? reference.expression.text
      : undefined;
  }
  const specifier =
    isImportDeclaration(statement) || isExportDeclaration(statement)
      ? statement.moduleSpecifier
      : undefined;
  return specifier !== undefined && isStringLiteral(specifier) ? specifier.text : undefined;
}

/**
 * What `statement`, an export of another module's, exports again of it: each name; every name but
 * the default, of `export *`; or all of it, of `export * as rows`.
 */
function exportedAgain(statement: ExportDeclaration): readonly Use[] {
  if (statement.isTypeOnly) {
    return [];
  }
  const clause = statement.exportClause;
  if (clause === undefined) {
    return [{ name: '*', named: true }];
  }
  return isNamedExports(clause)
    ? clause.elements.flatMap((each) =>
        each.isTypeOnly ? [] : [{ name: (each.propertyName ?? each.name).text }],
      )
    : [{ name: '*' }];
}

/** What `clause` binds of the module it imports: each name, its default, or the module whole. */
function importedBy(clause: ImportClause): readonly Use[] {
  const uses: Use[] = clause.name === undefined ? [] : [{ local: clause.name, name: 'default' }];
  const named = clause.namedBindings;
  if (named === undefined) {
    return uses;
  }
  if (isNamespaceImport(named)) {
    return [...uses, { name: '*' }];
  }
  for (const each of named.elements) {
    if (!each.isTypeOnly) {
      uses.push({ local: each.name, name: (each.propertyName ?? each.name).text });
    }
  }
  return uses;
}

/**
 * What `statement` reads of the module it names, at run time: each name an import binds, the
 * module whole of a namespace (`import * as rows`), of TypeScript's `import rows = require(…)` and
 * of `export *`, and each name an export exports again (`export { dropRow } from …`); nothing of
 * types alone.
 */
function usesOf(statement: Statement): readonly Use[] {
  if (isImportEqualsDeclaration(statement)) {
    return [{ name: '*' }];
  }
  if (isExportDeclaration(statement)) {
    return exportedAgain(statement);
  }
  const clause = isImportDeclaration(statement) ? statement.importClause : undefined;
  return clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword
    ? []
    : importedBy(clause);
}

/**
 * The specifiers `sourceFile` loads a module by as it runs, as `Reach` reads them of the modules it
 * reaches — `import('…')` (`loadsOf`) and CommonJS's `require('…')` (`requiredOf`), written as
 * literals, outside the code of the browser alone, which runs where no module of the server's is
 * held — and whether it loads one it does not name, `import(name)` (`unnamedLoadIn`). A function
 * of the file's own named `require` loads nothing.
 */
function loadsIn(
  modules: Modules,
  sourceFile: SourceFile,
): {
  readonly loaded: readonly string[];
  readonly unnamed: boolean;
} {
  const summary = modules.summaryOf(sourceFile);
  const loaded = [...summary.loads.map((each) => each.specifier), ...summary.required];
  return { loaded, unnamed: unnamedLoadIn(sourceFile) !== undefined };
}

function buildUses(modules: Modules, files: readonly string[]): Uses {
  const of = new Map<string, Use[]>();
  let unnamed = false;
  const add = (specifier: string, from: string, uses: readonly Use[]): void => {
    const target = modules.resolve(specifier, from);
    const known = target === undefined ? undefined : of.get(target);
    if (target === undefined || uses.length === 0) {
      return;
    }
    if (known === undefined) {
      of.set(target, [...uses]);
    } else {
      known.push(...uses);
    }
  };
  for (const file of files) {
    const { sourceFile } = modules.parse(file, false);
    for (const statement of sourceFile.statements) {
      const specifier = specifierOf(statement);
      if (specifier !== undefined) {
        add(specifier, file, usesOf(statement));
      }
    }
    const loads = loadsIn(modules, sourceFile);
    unnamed ||= loads.unnamed;
    for (const specifier of loads.loaded) {
      add(specifier, file, [{ name: '*' }]);
    }
  }
  return { of, unnamed };
}

function sameFiles(before: readonly string[], after: readonly string[]): boolean {
  return before.length === after.length && before.every((file, index) => file === after[index]);
}

/** The application's import uses, reused only for the same ordered collection of files. */
export class ApplicationUses {
  readonly #build: (files: readonly string[]) => Uses;
  #known: { readonly files: readonly string[]; readonly uses: Uses } | undefined;

  constructor(build: (files: readonly string[]) => Uses) {
    this.#build = build;
  }

  of(files: readonly string[]): Uses {
    const known = this.#known;
    if (known !== undefined && sameFiles(known.files, files)) {
      return known.uses;
    }
    const uses = this.#build(files);
    this.#known = { files: [...files], uses };
    return uses;
  }
}

/** The application's import uses, owned by the compile's `Modules` instance. */
export function applicationUsesOf(modules: Modules): ApplicationUses {
  return new ApplicationUses((files) => buildUses(modules, files));
}

/**
 * Every module the application runs, read once (`Reach`): of the files the compile gave as its
 * roots, where it gave them, or else of the roots the first call names.
 */
export class ApplicationModules {
  readonly #roots: readonly string[] | undefined;
  readonly #reached: (roots: Iterable<string>) => Iterable<string>;
  #files: readonly string[] | undefined;

  constructor(
    roots: readonly string[] | undefined,
    reached: (roots: Iterable<string>) => Iterable<string>,
  ) {
    this.#roots = roots;
    this.#reached = reached;
  }

  /** Every module the application runs: of the roots it was given, else of `roots`, the first call's. */
  of(roots: Iterable<string>): readonly string[] {
    this.#files ??= [...this.#reached(this.#roots ?? roots)];
    return this.#files;
  }

  /** Every module the application runs, where the compile gave its roots; none otherwise. */
  given(): readonly string[] | undefined {
    return this.#roots === undefined ? undefined : this.of(this.#roots);
  }
}
