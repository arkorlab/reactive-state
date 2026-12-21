import path from 'node:path';

import {
  type ExportDeclaration,
  type Expression,
  type Identifier,
  type ImportDeclaration,
  isClassDeclaration,
  isEnumDeclaration,
  isExportAssignment,
  isExportDeclaration,
  isExternalModuleReference,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isModuleDeclaration,
  isNamedImports,
  isNamespaceExport,
  isStringLiteral,
  isVariableStatement,
  type ModifierLike,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { bindingIdentifiers } from './scope.ts';
import { isScript } from './typescript.ts';
import { insideOf } from './uses.ts';

/**
 * The extensions of what a bundler makes a module of that is no data of the application's, and no
 * code writes: a style sheet, whose module is the map of its class names, and an image, whose
 * module is its path and its size, of the formats Next.js takes an import of.
 */
const NO_DOCUMENT: ReadonlySet<string> = new Set([
  '.avif',
  '.bmp',
  '.css',
  '.gif',
  '.ico',
  '.jpeg',
  '.jpg',
  '.less',
  '.png',
  '.sass',
  '.scss',
  '.svg',
  '.webp',
]);

/**
 * Which module holds what a module imports, as the closed rule of what one module writes of
 * another's reads it (`closed-writes.ts`): the module the import names, and, through what the
 * application's modules export again — `export { X } from`, `export * from`, an import exported by
 * a name or as the default — the module that declares it, read of each module's own syntax: a name
 * is resolved, no call followed. A package's module holds none of the application's; a name no
 * module exports so is any the module holds, its whole (`*`), and each module it exports again.
 */

/** A value a module holds: its file, and its name there — an export's, `default`, or `*` of any. */
export interface Holder {
  readonly holder: string;
  readonly name: string;
  /** The name its top level declares it by, where the module exports it by one. */
  readonly local?: string | undefined;
}

/** How holders are read: each module's parse, and the application's module a specifier names. */
export interface HolderReading {
  readonly parse: (file: string) => SourceFile;
  /** The module of the application's `specifier` names from `from`; none of a package's. */
  readonly targetOf: (specifier: string, from: string) => string | undefined;
}

/** What a module imports a name by: the specifier, and the name it takes there — `*` of all. */
export interface Imported {
  readonly specifier: string;
  readonly name: string;
}

/**
 * What is asked of a module: the name it exports, and the member the code reads off it, which is
 * the export of that name of the module behind, where the name is a namespace's (`ns.X`).
 */
interface Wanted {
  readonly name: string;
  readonly member?: string | undefined;
  /**
   * Whether a module's whole is the module itself, as a namespace holds what it shows (`membersOf`);
   * else it is any value it holds, of each module it exports again (`everyOf`).
   */
  readonly namespace?: boolean | undefined;
}

/** What a module exports by a name: a value of its own, of its name there, or another module's. */
type Exported = Imported | { readonly own: true; readonly local?: string | undefined };

/** What a module exports: by name, and the modules it exports everything of again. */
interface Exports {
  readonly names: ReadonlyMap<string, Exported>;
  readonly stars: readonly string[];
}

/** How a module's whole is named, where a write is of any name it holds. */
const WHOLE = '*';

/** A value the module declares by no name: what it exports by default. */
const OWN: Exported = { own: true };

/** What each module imports by each of its names, read once. */
const IMPORTS = new WeakMap<SourceFile, ReadonlyMap<string, Imported>>();

/** What each module exports, read once. */
const EXPORTS = new WeakMap<SourceFile, Exports>();

/** The text of a module's specifier, where a literal writes it. */
function specifierOf(specifier: Expression | undefined): string | undefined {
  return specifier !== undefined && isStringLiteral(specifier) ? specifier.text : undefined;
}

/** The value names `statement`, an import, binds, by what each takes of `specifier`, into `found`. */
function importInto(
  statement: ImportDeclaration,
  specifier: string,
  found: Map<string, Imported>,
): void {
  const clause = statement.importClause;
  if (clause === undefined || clause.phaseModifier === SyntaxKind.TypeKeyword) {
    return;
  }
  if (clause.name !== undefined) {
    found.set(clause.name.text, { name: 'default', specifier });
  }
  const bindings = clause.namedBindings;
  if (bindings === undefined) {
    return;
  }
  if (!isNamedImports(bindings)) {
    found.set(bindings.name.text, { name: WHOLE, specifier });
    return;
  }
  for (const element of bindings.elements) {
    if (!element.isTypeOnly) {
      found.set(element.name.text, {
        name: (element.propertyName ?? element.name).text,
        specifier,
      });
    }
  }
}

/** What `sourceFile` imports by each of its value names, read once. */
function importsOf(sourceFile: SourceFile): ReadonlyMap<string, Imported> {
  let found = IMPORTS.get(sourceFile);
  if (found !== undefined) {
    return found;
  }
  const imports = new Map<string, Imported>();
  for (const statement of sourceFile.statements) {
    if (isImportDeclaration(statement)) {
      const specifier = specifierOf(statement.moduleSpecifier);
      if (specifier !== undefined) {
        importInto(statement, specifier, imports);
      }
    } else if (
      isImportEqualsDeclaration(statement) &&
      !statement.isTypeOnly &&
      isExternalModuleReference(statement.moduleReference)
    ) {
      const specifier = specifierOf(statement.moduleReference.expression);
      if (specifier !== undefined) {
        imports.set(statement.name.text, { name: WHOLE, specifier });
      }
    }
  }
  found = imports;
  IMPORTS.set(sourceFile, found);
  return found;
}

/** What `name`, a name its module's top level imports, takes of which module. */
export function importOf(name: Identifier): Imported | undefined {
  return importsOf(name.getSourceFile()).get(name.text);
}

/** Whether `modifiers` export what they modify, and whether as the default. */
function exportedBy(modifiers: readonly ModifierLike[] | undefined): 'default' | 'named' | 'none' {
  if (modifiers?.some((each) => each.kind === SyntaxKind.ExportKeyword) !== true) {
    return 'none';
  }
  return modifiers.some((each) => each.kind === SyntaxKind.DefaultKeyword) ? 'default' : 'named';
}

/** The names `statement`, a declaration of the module's, exports it by: none of another. */
function declaredExports(statement: Statement): readonly string[] {
  if (isVariableStatement(statement)) {
    return exportedBy(statement.modifiers) === 'named'
      ? statement.declarationList.declarations.flatMap((each) =>
          bindingIdentifiers(each.name).map((name) => name.text),
        )
      : [];
  }
  if (
    !isFunctionDeclaration(statement) &&
    !isClassDeclaration(statement) &&
    !isEnumDeclaration(statement) &&
    !isModuleDeclaration(statement)
  ) {
    return [];
  }
  const exported = exportedBy(statement.modifiers);
  if (exported === 'default') {
    return ['default'];
  }
  const { name } = statement;
  return exported === 'named' && name !== undefined && isIdentifier(name) ? [name.text] : [];
}

/** What `name`, a name the module exports, is: its import's, or its own value. */
function localExport(name: string, imports: ReadonlyMap<string, Imported>): Exported {
  return imports.get(name) ?? { local: name, own: true };
}

/** What `statement`, an `export … from` or an `export { … }`, exports, into `names` and `stars`. */
function exportsInto(
  statement: ExportDeclaration,
  imports: ReadonlyMap<string, Imported>,
  into: { readonly names: Map<string, Exported>; readonly stars: string[] },
): void {
  if (statement.isTypeOnly) {
    return;
  }
  const specifier = specifierOf(statement.moduleSpecifier);
  const clause = statement.exportClause;
  if (clause === undefined) {
    if (specifier !== undefined) {
      into.stars.push(specifier);
    }
    return;
  }
  if (isNamespaceExport(clause)) {
    if (specifier !== undefined) {
      into.names.set(clause.name.text, { name: WHOLE, specifier });
    }
    return;
  }
  for (const element of clause.elements) {
    const local = (element.propertyName ?? element.name).text;
    if (!element.isTypeOnly) {
      into.names.set(
        element.name.text,
        specifier === undefined ? localExport(local, imports) : { name: local, specifier },
      );
    }
  }
}

/** What `sourceFile` exports (`Exports`), of its own syntax, read once. */
export function exportsOf(sourceFile: SourceFile): Exports {
  let found = EXPORTS.get(sourceFile);
  if (found !== undefined) {
    return found;
  }
  const imports = importsOf(sourceFile);
  const into = { names: new Map<string, Exported>(), stars: [] as string[] };
  for (const statement of sourceFile.statements) {
    if (isExportDeclaration(statement)) {
      exportsInto(statement, imports, into);
    } else if (isExportAssignment(statement) && !statement.isExportEquals) {
      const value = insideOf(statement.expression);
      into.names.set('default', isIdentifier(value) ? localExport(value.text, imports) : OWN);
    } else {
      for (const name of declaredExports(statement)) {
        into.names.set(name, { local: name, own: true });
      }
    }
  }
  found = into;
  EXPORTS.set(sourceFile, found);
  return found;
}

/** The names `sourceFile` exports `local`, a name of its own, by: `other` of `export { local as other }`. */
export function exportedNames(sourceFile: SourceFile, local: string): readonly string[] {
  const exported: string[] = [];
  for (const [name, each] of exportsOf(sourceFile).names) {
    if ('own' in each && each.local === local) {
      exported.push(name);
    }
  }
  return exported;
}

/** What `file` exports by `wanted`'s name, where a literal names it: none of `export =`. */
function holdersOfName(
  file: string,
  wanted: Wanted,
  reading: HolderReading,
  seen: Set<string>,
): readonly Holder[] | undefined {
  const { name } = wanted;
  if (!isScript(file)) {
    return [{ holder: file, name }];
  }
  if (name === WHOLE) {
    return wanted.namespace === true ? [{ holder: file, name }] : everyOf(file, reading, seen);
  }
  const asked = `${file}\0${name}`;
  if (seen.has(asked)) {
    return undefined;
  }
  seen.add(asked);
  const { names, stars } = exportsOf(reading.parse(file));
  const exported = names.get(name);
  if (exported !== undefined) {
    return 'own' in exported
      ? [{ holder: file, local: exported.local, name }]
      : holdersFrom({ ...exported, ...wanted, name: exported.name }, file, reading, seen);
  }
  // `export * from` exports no default.
  if (name === 'default') {
    return undefined;
  }
  for (const star of stars) {
    const target = reading.targetOf(star, file);
    const found = target === undefined ? undefined : holdersOfName(target, wanted, reading, seen);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * The modules that hold what `imported` takes, imported by `from`: of the module it names, where it
 * exports the name — of a namespace's member read off it, that member's export — or else that
 * module whole; none of a package's.
 */
function holdersFrom(
  imported: Imported & Partial<Pick<Wanted, 'member' | 'namespace'>>,
  from: string,
  reading: HolderReading,
  seen: Set<string>,
): readonly Holder[] {
  const target = reading.targetOf(imported.specifier, from);
  if (target === undefined) {
    return [];
  }
  const { member, name, namespace } = imported;
  const wanted =
    name === WHOLE && member !== undefined
      ? { name: member, namespace }
      : { member, name, namespace };
  return holdersOfName(target, wanted, reading, seen) ?? everyOf(target, reading, seen);
}

/**
 * Every value `file`'s whole may hold: its own (`*`), and through each module it exports a name of
 * again, or everything of, what that module holds of it.
 */
function everyOf(file: string, reading: HolderReading, seen: Set<string>): readonly Holder[] {
  const asked = `${file}\0${WHOLE}`;
  if (seen.has(asked)) {
    return [];
  }
  seen.add(asked);
  const held: Holder[] = [{ holder: file, name: WHOLE }];
  if (!isScript(file)) {
    return held;
  }
  const { names, stars } = exportsOf(reading.parse(file));
  for (const exported of names.values()) {
    if (!('own' in exported)) {
      held.push(...holdersFrom(exported, file, reading, seen));
    }
  }
  for (const star of stars) {
    held.push(...holdersFrom({ name: WHOLE, specifier: star }, file, reading, seen));
  }
  return held;
}

/** The values `holders` hold, each by its module and its name there. */
function keysOf(holders: readonly Holder[]): ReadonlySet<string> {
  return new Set(holders.map(({ holder, local, name }) => `${holder}\0${local ?? name}`));
}

/** Whether `one` and `other` hold the same values: of the same modules, by the same names. */
function isSame(one: readonly Holder[], other: readonly Holder[]): boolean {
  const [ones, others] = [keysOf(one), keysOf(other)];
  if (ones.size !== others.size) {
    return false;
  }
  for (const each of ones) {
    if (!others.has(each)) {
      return false;
    }
  }
  return true;
}

/** What a module's whole shows: the holders of each of its members, by name, and the documents it shows of any. */
export interface Members {
  readonly named: ReadonlyMap<string, readonly Holder[]>;
  readonly documents: readonly string[];
}

/**
 * What the modules `stars`, which `file` exports everything of again, show (`membersOf`): each
 * member by the one value they show it of, none where two show it of other values.
 */
function starredOf(
  file: string,
  stars: readonly string[],
  reading: HolderReading,
  seen: Set<string>,
): Members {
  const named = new Map<string, readonly Holder[]>();
  const other = new Set<string>();
  const documents: string[] = [];
  for (const star of stars) {
    const target = reading.targetOf(star, file);
    if (target === undefined) {
      continue;
    }
    const shown = isScript(target) ? membersOf(target, reading, seen) : undefined;
    documents.push(...(shown === undefined ? [target] : shown.documents));
    const members = shown?.named ?? new Map<string, readonly Holder[]>();
    for (const [name, holders] of members) {
      const known = named.get(name);
      if (known !== undefined && !isSame(known, holders)) {
        other.add(name);
      }
      named.set(name, holders);
    }
  }
  for (const name of other) {
    named.delete(name);
  }
  return { documents, named };
}

/**
 * What `file`'s whole shows, as the language resolves a namespace's members: what it exports of its
 * own, or again by a name, first; then each member of each module it exports everything of again,
 * but `default`, and but one that two of those show of other values, which is none. A document so
 * exported shows any name.
 */
export function membersOf(file: string, reading: HolderReading, seen = new Set<string>()): Members {
  const named = new Map<string, readonly Holder[]>();
  const documents: string[] = [];
  if (seen.has(file)) {
    return { documents, named };
  }
  seen.add(file);
  const { names, stars } = exportsOf(reading.parse(file));
  for (const [name, exported] of names) {
    named.set(
      name,
      'own' in exported
        ? [{ holder: file, local: exported.local, name }]
        : holdersFrom({ ...exported, namespace: true }, file, reading, new Set()),
    );
  }
  const starred = starredOf(file, stars, reading, seen);
  for (const [name, holders] of starred.named) {
    if (name !== 'default' && !named.has(name)) {
      named.set(name, holders);
    }
  }
  return { documents: starred.documents, named };
}

/**
 * The modules that hold what `imported`, an import of `from`'s, takes (see above), of the member
 * the code reads off it, where it reads one by a name.
 */
export function holdersOf(
  imported: Imported & Partial<Pick<Wanted, 'member' | 'namespace'>>,
  from: string,
  reading: HolderReading,
): readonly Holder[] {
  return holdersFrom(imported, from, reading, new Set());
}

/**
 * Whether `file` is a document: a module of the application's no script is, whose value is the
 * object a bundler parses it to — JSON, YAML — which nothing declares immutable; none of what is no
 * data (`NO_DOCUMENT`).
 */
export function isDocumentFile(file: string): boolean {
  return !isScript(file) && !NO_DOCUMENT.has(path.extname(file).toLowerCase());
}

/**
 * Whether `statement`, an import or an export of another module, is erased, as the package README
 * says a module imports another: `import type data from`, `export type { … } from`. One whose
 * specifiers are all inline types, `import { type Shape } from`, is a declaration
 * `verbatimModuleSyntax` keeps, as `import {} from` is written, and that loads the module.
 */
function typesAlone(statement: ExportDeclaration | ImportDeclaration): boolean {
  return isExportDeclaration(statement)
    ? statement.isTypeOnly
    : statement.importClause?.phaseModifier === SyntaxKind.TypeKeyword;
}

/**
 * The modules no script is — a JSON document — that `file` imports or exports again as it runs:
 * none of a declaration that is erased (`typesAlone`).
 */
export function documentsOf(file: string, reading: HolderReading): readonly string[] {
  if (!isScript(file)) {
    return [];
  }
  return reading.parse(file).statements.flatMap((statement) => {
    const specifier =
      (isImportDeclaration(statement) || isExportDeclaration(statement)) && !typesAlone(statement)
        ? specifierOf(statement.moduleSpecifier)
        : undefined;
    const target = specifier === undefined ? undefined : reading.targetOf(specifier, file);
    return target === undefined || isScript(target) ? [] : [target];
  });
}
