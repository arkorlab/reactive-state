import {
  type ExportDeclaration,
  type ImportDeclaration,
  isExportDeclaration,
  isExpressionStatement,
  isImportDeclaration,
  isInterfaceDeclaration,
  isNamedExports,
  isNamedImports,
  isStringLiteral,
  isTypeAliasDeclaration,
  type Node,
  type NoSubstitutionTemplateLiteral,
  type SourceFile,
  type Statement,
  type StringLiteral,
} from 'typescript/ast';

import { importsOf } from './drizzle-values.ts';
import { failIn } from './errors.ts';
import { exportedValue } from './exported-bindings.ts';
import { clientLoadsOf, type Imported, importOf } from './imported-modules.ts';
import type { ImportBinding, ImportLine } from './imports.ts';
import { typeOnlyDependency } from './module-dependencies.ts';
import { COMPONENT_SUFFIX, FRAMEWORK } from './module-names.ts';
import type { ModuleClass, ModuleKind, Modules } from './modules.ts';
import { modulesForSource } from './source-modules.ts';
import { isScript } from './typescript.ts';

/** A barrel can be bypassed only if all of its runtime edges forward the same module and it runs no other work. */
export function forwardedName(
  from: string,
  leaf: string,
  name: string,
  modules: Modules,
): string | undefined {
  const visited = new Set<string>();
  let file = from;
  let exported = name;
  while (file !== leaf) {
    if (
      visited.has(file) ||
      modules.kindOf(file) === 'operations' ||
      modules.kindOf(file) === 'server'
    )
      return undefined;
    visited.add(file);
    const next = forwardedModule(file, exported, modules);
    if (next === undefined) return undefined;
    file = next.file;
    exported = next.name;
  }
  const kind = modules.kindOf(leaf);
  return kind === 'operations' || kind === 'server' ? undefined : exported;
}

function forwardedModule(
  file: string,
  name: string,
  modules: Modules,
): { file: string; name: string } | undefined {
  const declarations = forwardingExports(modules.parse(file, false).sourceFile.statements);
  if (declarations === undefined) return undefined;
  let named: string | undefined;
  let star = false;
  let next: string | undefined;
  for (const statement of declarations) {
    if (statement.exportClause === undefined) star = true;
    else named = namedForward(statement, name) ?? named;
    const specifier = statement.moduleSpecifier;
    if (specifier === undefined || !isStringLiteral(specifier)) return undefined;
    const target = modules.resolve(specifier.text, file);
    if (target === undefined || (next !== undefined && next !== target)) return undefined;
    next = target;
  }
  const exported = named ?? (star && name !== 'default' ? name : undefined);
  return next === undefined || exported === undefined ? undefined : { file: next, name: exported };
}

function forwardingExports(statements: readonly Statement[]): ExportDeclaration[] | undefined {
  const exports: ExportDeclaration[] = [];
  for (const statement of statements) {
    if (isImportDeclaration(statement) && typeOnlyDependency(statement)) continue;
    if (isExportDeclaration(statement)) {
      if (!typeOnlyDependency(statement)) exports.push(statement);
    } else if (
      !isInterfaceDeclaration(statement) &&
      !isTypeAliasDeclaration(statement) &&
      !(isExpressionStatement(statement) && isStringLiteral(statement.expression))
    )
      return undefined;
  }
  return exports;
}

function namedForward(statement: ExportDeclaration, name: string): string | undefined {
  const clause = statement.exportClause;
  if (clause === undefined || !isNamedExports(clause)) return undefined;
  const spec = clause.elements.find((each) => !each.isTypeOnly && each.name.text === name);
  return spec?.propertyName?.text ?? spec?.name.text;
}

interface CopiedImport {
  readonly exported: string;
  readonly target: ModuleClass;
}

/** The generated module of each client hook and the imports already traced to its exports. */
const LEAVES = new WeakMap<Modules, Map<string, ModuleClass>>();
const NO_COPIES: ReadonlyMap<string, ModuleClass> = new Map();
const LOADS = new WeakMap<Modules, Map<string, boolean>>();
const NATIVE_LOADS = new WeakMap<Modules, Map<string, boolean>>();
const COPIED = new WeakMap<ImportBinding, CopiedImport>();

export function rememberHookImport(
  binding: ImportBinding,
  target: ModuleClass,
  exported: string,
): void {
  COPIED.set(binding, { exported, target });
}

export function rememberHookCopy(target: ModuleClass, modules: Modules): void {
  if (target.file === undefined) return;
  const leaves = LEAVES.get(modules) ?? new Map<string, ModuleClass>();
  if (!leaves.has(target.file)) LOADS.delete(modules);
  leaves.set(target.file, target);
  LEAVES.set(modules, leaves);
}

const REACT_RUNTIME = `${FRAMEWORK}/react`;

/** A namespace exposes the hook too. Other named exports of the React entry remain available. */
function bringsRuntimeHook(imported: Imported | undefined): boolean {
  return (
    imported?.specifier === REACT_RUNTIME &&
    (imported.names.includes('useReactiveState') || imported.names.includes('*'))
  );
}

/** A source module's runtime dependencies, or undefined if it imports the hook itself. */
function runtimeSources(
  file: string,
  modules: Modules,
  noAuthority: boolean,
): string[] | undefined {
  // The host loads a reactive component's generated root entry at this edge.
  if (
    !isScript(file) ||
    (file.endsWith(COMPONENT_SUFFIX) && modules.idOf(file, 'component') !== undefined)
  )
    return [];
  const { sourceFile } = modules.parse(file, false);
  if (noAuthority) return nativeImports(file, sourceFile, modules);
  const { dependencies } = modules.summaryOf(sourceFile);
  if (dependencies.some(({ specifier, typeOnly }) => specifier === FRAMEWORK && !typeOnly))
    return undefined;
  return dependencies.flatMap(({ specifier, typeOnly }) => {
    const child = typeOnly ? undefined : modules.resolve(specifier, file);
    return child === undefined ? [] : [child];
  });
}

/** Follow client loads too, including literal CommonJS calls in browser-only code. */
function nativeImports(
  file: string,
  sourceFile: SourceFile,
  modules: Modules,
): string[] | undefined {
  const { imports } = modules.summaryOf(sourceFile);
  const loaded = clientLoadsOf(sourceFile);
  if (loaded.includes(FRAMEWORK) || loaded.includes(REACT_RUNTIME)) return undefined;
  const specifiers: string[] = [];
  for (const item of imports) {
    if (item.specifier === FRAMEWORK) {
      if (item.types === undefined) return undefined;
      continue;
    }
    if (bringsRuntimeHook(item)) return undefined;
    specifiers.push(item.specifier);
  }
  return [...specifiers, ...loaded].flatMap((specifier) => {
    const child = modules.resolve(specifier, file);
    return child === undefined ? [] : [child];
  });
}

function markImporters(loads: Set<string>, parents: ReadonlyMap<string, readonly string[]>): void {
  const pending = [...loads];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    const importers = parents.get(file);
    if (importers === undefined) continue;
    for (const importer of importers) {
      if (loads.has(importer)) continue;
      loads.add(importer);
      pending.push(importer);
    }
  }
}

/** The client check follows an extra entry point and never rewrites a hook module. */
function knownLoads(modules: Modules, noAuthority: boolean): Map<string, boolean> {
  const cache = noAuthority ? NATIVE_LOADS : LOADS;
  const leaves = noAuthority ? [] : (LEAVES.get(modules)?.keys() ?? []);
  const known = cache.get(modules) ?? new Map([...leaves].map((leaf) => [leaf, true]));
  cache.set(modules, known);
  return known;
}

/**
 * Whether retaining a source import would load a compiled hook or the original intrinsic.
 * Propagate known loads back to every importer, including cycles, once per file.
 */
function loadsOriginal(file: string, modules: Modules, noAuthority = false): boolean {
  const known = knownLoads(modules, noAuthority);
  const prior = known.get(file);
  if (prior !== undefined) return prior;
  const parents = new Map<string, string[]>();
  const visited = new Set<string>();
  const loads = new Set<string>();
  const pending = [file];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (known.has(next)) {
      if (known.get(next) === true) loads.add(next);
      continue;
    }
    if (visited.has(next)) continue;
    visited.add(next);
    const targets = runtimeSources(next, modules, noAuthority);
    if (targets === undefined) {
      loads.add(next);
      continue;
    }
    for (const target of targets) {
      const sources = parents.get(target) ?? [];
      sources.push(next);
      parents.set(target, sources);
      pending.push(target);
    }
  }
  markImporters(loads, parents);
  for (const seen of visited) known.set(seen, loads.has(seen));
  return loads.has(file);
}

/** The compiler can bind a client module's ordinary named import of the framework hook. */
function clientCopy(file: string, modules: Modules): ModuleClass | undefined {
  if (modules.kindOf(file) !== 'client') return undefined;
  for (const imported of importsOf(modules.parse(file, false).sourceFile).values())
    if (imported.specifier === FRAMEWORK && imported.exported === 'useReactiveState')
      return { file, id: modules.idOf(file, 'hooks'), kind: 'hooks' };
  return undefined;
}

/** A native hook or element can load a sibling's framework import without calling the sibling. */
export function clientHookSource(
  binding: ImportBinding,
  modules: Modules,
): ModuleClass | undefined {
  const { target } = binding.module;
  const { file, kind } = target;
  if (file === undefined || target.id === undefined) return undefined;
  if (kind === 'hooks') return target;
  if ((kind !== 'client' && kind !== 'package') || !loadsOriginal(file, modules)) return undefined;
  const direct = clientCopy(file, modules);
  if (direct !== undefined || binding.form === 'namespace') return direct;
  const leaf = exportedValue(modules, file, binding.exported)?.getSourceFile().fileName;
  if (
    leaf === undefined ||
    leaf === file ||
    forwardedName(file, leaf, binding.exported, modules) === undefined
  )
    return undefined;
  return clientCopy(leaf, modules);
}

/**
 * What the compile says of an import the authority runs as written whose module loads one that
 * uses `useReactiveState`. The package root exports nothing at run time.
 */
const RELOADS =
  'This authority import loads a source module that uses `useReactiveState`. Move the authority helper into a separate module and import it directly.';

/**
 * Authority programs import application code as written, including the dependencies of a barrel.
 */
export function checkAuthorityHookImport(binding: ImportBinding): void {
  const { file, kind } = binding.module.target;
  if (file === undefined || kind === 'shared') return;
  const source = binding.name.getSourceFile();
  const modules = modulesForSource(source);
  if (modules !== undefined && loadsOriginal(file, modules))
    failIn(source, modules.nameOf(source.fileName))(RELOADS, binding.name);
}

/** Where a refusal of `statement` stands: its first imported name, else `specifier`, its module's. */
function namedAt(statement: ImportDeclaration | ExportDeclaration, specifier: StringLiteral): Node {
  const clause = isImportDeclaration(statement) ? statement.importClause : undefined;
  if (clause?.name !== undefined) return clause.name;
  const bindings = clause?.namedBindings;
  if (bindings !== undefined && isNamedImports(bindings))
    return bindings.elements[0]?.name ?? specifier;
  return bindings?.name ?? specifier;
}

/** The first of `sourceFile`'s runtime imports and exports whose module uses `useReactiveState`. */
function hookLoadIn(
  file: string,
  sourceFile: SourceFile,
  modules: Modules,
  noAuthority = false,
): Node | undefined {
  for (const statement of sourceFile.statements) {
    if (!isImportDeclaration(statement) && !isExportDeclaration(statement)) continue;
    const specifier = statement.moduleSpecifier;
    if (specifier === undefined || !isStringLiteral(specifier) || typeOnlyDependency(statement))
      continue;
    const target = modules.resolve(specifier.text, file);
    const loads =
      specifier.text === FRAMEWORK ||
      (noAuthority && bringsRuntimeHook(importOf(statement))) ||
      (target !== undefined && loadsOriginal(target, modules, noAuthority));
    if (loads) return namedAt(statement, specifier);
  }
  return undefined;
}

/** No Authority uses React state throughout, including in imported hooks and re-exports. */
export function checkNoAuthorityHooks(file: string, modules: Modules): void {
  const { sourceFile, name } = modules.parse(file, true);
  const imports = nativeImports(file, sourceFile, modules);
  if (imports?.every((target) => !loadsOriginal(target, modules, true)) === true) return;
  failIn(sourceFile, name)(
    "This import uses `useReactiveState`, which requires an authority. With `authority: false` or `--no-authority`, use `import { useState } from 'react'` in components and custom hooks.",
    hookLoadIn(file, sourceFile, modules, true),
  );
}

/**
 * Refuses `file`, a `'use server'` module the authority registers, which it runs as written, where
 * a module it loads at run time uses `useReactiveState` (`loadsOriginal`): at the first import or
 * export of such a module, else — where a load the module makes as it runs reaches one — at its
 * start.
 */
export function checkOperationHookImports(file: string, modules: Modules): void {
  if (!loadsOriginal(file, modules)) return;
  const { sourceFile } = modules.parse(file, false);
  failIn(sourceFile, modules.nameOf(file))(RELOADS, hookLoadIn(file, sourceFile, modules));
}

/** A runtime re-export loads the whole named module, even when its export list is empty after type erasure. */
export function copiedHookExport(
  specifier: StringLiteral,
  outputOf: (target: ModuleClass) => string | undefined,
): string | undefined {
  const statement = specifier.parent;
  if (
    !isExportDeclaration(statement) ||
    statement.moduleSpecifier !== specifier ||
    typeOnlyDependency(statement)
  )
    return undefined;
  return copiedHookNamespace(specifier, outputOf);
}

/** These modules cannot be loaded into a copied hook's browser graph. */
export function forbiddenHookSource(kind: ModuleKind): string | undefined {
  if (kind === 'server') return 'a module only the authority runs';
  return kind === 'component' ? 'a reactive component' : undefined;
}

/** A dynamic import may use a relative path; static re-exports already require an application alias. */
function dynamicSource(
  specifier: StringLiteral | NoSubstitutionTemplateLiteral,
  file: string | undefined,
  modules: Modules,
  sourceRelative: (specifier: string) => string,
): string | undefined {
  const relative = /^\.{1,2}(?:\/|$)/u.test(specifier.text);
  const source = specifier.getSourceFile();
  const fail = failIn(source, modules.nameOf(source.fileName));
  if (relative && file === undefined)
    return fail(
      'The compiler cannot resolve this relative dynamic import from the hook module. Use a literal path to a browser module the compiler can resolve.',
      specifier,
    );
  const target = modules.targetOf(specifier.text, source.fileName).kind;
  const restricted = target === 'operations' ? 'an operations module' : forbiddenHookSource(target);
  if (restricted !== undefined)
    return fail(
      `This dynamic import targets ${restricted}, which a copied hook module cannot load in the browser. Import operations statically by name or load a client module instead.`,
      specifier,
    );
  return relative ? sourceRelative(specifier.text) : undefined;
}

/** Namespace loads preserve every runtime export and evaluation; import() also checks its browser source. */
export function copiedHookNamespace(
  specifier: StringLiteral | NoSubstitutionTemplateLiteral,
  outputOf: (target: ModuleClass) => string | undefined,
  sourceRelative?: (specifier: string) => string,
): string | undefined {
  const source = specifier.getSourceFile();
  const modules = modulesForSource(source);
  if (modules === undefined) return undefined;
  const file = modules.resolve(specifier.text, source.fileName);
  const from =
    sourceRelative === undefined
      ? undefined
      : dynamicSource(specifier, file, modules, sourceRelative);
  const copy = file === undefined ? undefined : LEAVES.get(modules)?.get(file);
  const output = copy === undefined ? undefined : outputOf(copy);
  if (output !== undefined) return output;
  if (specifier.text !== FRAMEWORK && (file === undefined || !loadsOriginal(file, modules)))
    return from;
  const kind = sourceRelative === undefined ? 're-export' : 'dynamic import';
  return failIn(source, modules.nameOf(source.fileName))(
    `This ${kind} loads the original module of a compiled hook. ${kind === 're-export' ? 'Re-export directly from' : 'Import'} the copied hook module, or move the shared export into a separate module.`,
    specifier,
  );
}

/** A sibling re-export must load the same copy, or its original would import the compile-time intrinsic. */
export function copiedHookImport(binding: ImportBinding): CopiedImport | undefined {
  const known = COPIED.get(binding);
  if (known !== undefined) return known;
  const source = binding.name.getSourceFile();
  const modules = modulesForSource(source);
  const { file, kind } = binding.module.target;
  if (
    modules === undefined ||
    file === undefined ||
    kind === 'operations' ||
    kind === 'server' ||
    kind === 'component'
  )
    return undefined;
  const leaves = LEAVES.get(modules) ?? NO_COPIES;
  if (leaves.has(file)) return undefined;
  const leaf =
    leaves.size === 0 || binding.form === 'namespace'
      ? undefined
      : exportedValue(modules, file, binding.exported)?.getSourceFile().fileName;
  const target = leaf === undefined ? undefined : leaves.get(leaf);
  if (leaf === undefined || target === undefined) {
    if (kind !== 'shared' && loadsOriginal(file, modules))
      return failIn(source, modules.nameOf(source.fileName))(
        'This import loads the original module of a compiled hook. Import its exports directly by name, or move independent helpers into a separate module.',
        binding.name,
      );
    return undefined;
  }
  const exported = forwardedName(file, leaf, binding.exported, modules);
  if (exported === undefined)
    return failIn(source, modules.nameOf(source.fileName))(
      'Import this export directly from the module that declares the mixed hook. This re-export runs other module code that the generated import would skip.',
      binding.name,
    );
  return { exported, target };
}

/** Preserve the caller's local name when a barrel renames the export. */
export function runtimeImport(
  binding: ImportBinding,
  outputOf: (target: ModuleClass) => string | undefined,
): ImportLine {
  const copied = copiedHookImport(binding);
  const from = outputOf(copied?.target ?? binding.module.target) ?? binding.module.written;
  if (copied === undefined || copied.exported === binding.exported)
    return { binding, from, typeOnly: false };
  const { exported } = copied;
  // An export name can be a quoted string. Always writing it as a string also handles "default".
  return {
    binding: { ...binding, exported, form: 'named', written: JSON.stringify(exported) },
    from,
    typeOnly: false,
  };
}
