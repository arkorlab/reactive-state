import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

import {
  type Aliases,
  aliasesOf,
  extendedFile,
  fileFor,
  nearestTsconfig,
  NO_ALIASES,
  resolveAlias,
  resolveTypesAlias,
  typescriptFor,
} from '../authority/aliases.ts';
import { realLocation } from './operation-output-paths.ts';
import {
  browserMappingManifest,
  dependencyManifest,
  hasBrowserMap,
  installedManifest,
  linkedDirectory,
  ManifestStore,
  runtimePackageRoot,
} from './packages.ts';
import { linkedHookSources } from './projected-hook-files.ts';

const BROWSER_MAPPING = 'browser-mapping';
const RUNTIME_PACKAGE = 'runtime-package';
const EXTENDS = 'extends';
const HOOK_CONFIG = 'hook-config';
const HOOK_LINKS = 'hook-links';
/** Where a specifier's types are read of, of an alias that names a declaration (`aliasesTypes`). */
const TYPES_ALIAS = 'types-alias';
/** The `package.json` a listed library's version is read of (`installedManifest`). */
const PACKAGE_MANIFEST = 'package-manifest';
/** The `package.json` of what a listed library loads, by the library's own (`dependencyManifest`). */
const PACKAGE_DEPENDENCY = 'package-dependency';

/** Original module choices, retained privately with a compile's existing read map. */
export interface ModuleResolution {
  /** The path blocking a browser import, inherited configuration, or ordinary module. */
  readonly kind?:
    | typeof RUNTIME_PACKAGE
    | typeof BROWSER_MAPPING
    | typeof EXTENDS
    | typeof HOOK_CONFIG
    | typeof HOOK_LINKS
    | typeof PACKAGE_DEPENDENCY
    | typeof TYPES_ALIAS
    | typeof PACKAGE_MANIFEST;
  readonly importer: string;
  readonly specifier: string;
  readonly file: string | null;
  /**
   * Of a `package.json` a link leads to, out of every `node_modules` (`linkedDirectory`): its real
   * directory, by its path from the directory that holds the link. None of a package installed.
   */
  readonly linked?: string;
}

/** The config of a single, unmapped browser module, including outputs not written yet. */
function hookConfig(file: string, manifests: ManifestStore): string | undefined {
  const directory = path.dirname(file);
  if (realLocation(file) !== file || hasBrowserMap(directory, manifests)) return undefined;
  const name = path.basename(file);
  const stem = name.slice(0, -path.extname(name).length).toLowerCase();
  try {
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true) return undefined;
    if (
      readdirSync(directory).some((entry) => {
        return (
          entry !== name &&
          entry.toLowerCase().replace(/(?:\.d)?\.(?:[cm]?[jt]s|[jt]sx|json|node|wasm)$/u, '') ===
            stem
        );
      })
    )
      return undefined;
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) return undefined;
  }
  return nearestTsconfig(file);
}

export function hookConfigResolution(importer: string, manifests: ManifestStore): ModuleResolution {
  return {
    kind: HOOK_CONFIG,
    importer,
    specifier: '',
    file: hookConfig(importer, manifests) ?? null,
  };
}

/** Where the package of `manifest` is linked from, as a resolution keeps it (`linked`). */
function linkOf(manifest: string): string | undefined {
  const directory = linkedDirectory(manifest);
  const holder = path.dirname(path.dirname(manifest));
  return directory === undefined ? undefined : path.relative(realLocation(holder), directory);
}

/** Where `file`, a `package.json` of the package `name`, was found, as a choice of `kind`. */
function manifestResolution(
  kind: typeof PACKAGE_DEPENDENCY | typeof PACKAGE_MANIFEST,
  importer: string,
  name: string,
  file: string | undefined,
): ModuleResolution {
  const linked = file === undefined ? undefined : linkOf(file);
  return {
    file: file ?? null,
    importer,
    kind,
    specifier: name,
    ...(linked !== undefined && { linked }),
  };
}

/**
 * Where the package `name`'s `package.json` was found from `importer`, or that none was, and where
 * it is linked from: a choice a cached build checks again, as a package installed, moved, linked or
 * removed changes no source's bytes, nor, where the two say the same, its `package.json`'s.
 */
export function packageManifestResolution(
  importer: string,
  name: string,
  file: string | undefined,
): ModuleResolution {
  return manifestResolution(PACKAGE_MANIFEST, importer, name, file);
}

/**
 * The same of the package `name` that the package of the `package.json` `owner` loads: looked up
 * again from where `owner`'s link leads, as a package manager gives a package another of what it
 * loads by leading its link elsewhere.
 */
export function packageDependencyResolution(
  owner: string,
  name: string,
  file: string | undefined,
): ModuleResolution {
  return manifestResolution(PACKAGE_DEPENDENCY, owner, name, file);
}

/** A link can appear, disappear or become a directory without changing any source bytes. */
export function hookLinksResolution(
  srcDir: string,
  outDir: string,
  collect: (file: string) => void,
): ModuleResolution {
  return {
    kind: HOOK_LINKS,
    importer: srcDir,
    specifier: path.relative(srcDir, outDir),
    file: linkedHookSources(srcDir, outDir, collect) ? srcDir : null,
  };
}

/** The logical or physical importing package can replace React under the bundler's link policy. */
function browserImportBlocker(
  specifier: string,
  importer: string,
  manifests: ManifestStore,
): string | undefined {
  // The standalone writer follows a leaf link. Next can replace it when its contents are stale.
  try {
    if (lstatSync(importer, { throwIfNoEntry: false })?.isSymbolicLink() === true) return importer;
  } catch {
    return importer;
  }
  const directory = path.dirname(importer);
  const mapped = browserMappingManifest(specifier, directory, manifests);
  if (mapped !== undefined) return mapped;
  const physical = realLocation(directory);
  return physical === directory
    ? undefined
    : browserMappingManifest(specifier, physical, manifests);
}

/** Ordinary React bindings, plus the shared framework and React instances a projected hook needs. */
export function usesReactPackage(
  owner: string,
  hook: string | undefined,
  manifests: ManifestStore,
  resolutions: Map<string, ModuleResolution>,
): boolean {
  const through = browserImportBlocker('react', owner, manifests) ?? null;
  const mapping = {
    kind: BROWSER_MAPPING,
    importer: owner,
    specifier: 'react',
    file: through,
  } as const;
  resolutions.set(JSON.stringify(mapping), mapping);
  if (through !== null || hook === undefined) return through === null;
  const rootFrom = (name: string, importer: string): string | null => {
    const file = runtimePackageRoot(name, path.dirname(importer), manifests) ?? null;
    const choice = { kind: RUNTIME_PACKAGE, importer, specifier: name, file } as const;
    resolutions.set(JSON.stringify(choice), choice);
    return file;
  };
  const framework = path.resolve(import.meta.dirname, '../..');
  const name = '@arkorlab/reactive-state';
  if (rootFrom(name, owner) !== framework || rootFrom(name, hook) !== framework) return false;
  const react = rootFrom('react', path.join(framework, 'src/react/state.ts'));
  return react !== null && rootFrom('react', owner) === react;
}

interface ModuleInputs {
  readonly resolutions: readonly ModuleResolution[];
  readonly inspected: ReadonlyMap<string, string>;
}
const MODULE_INPUTS = new WeakMap<ReadonlyMap<string, string>, ModuleInputs>();
/** Relative or absolute module paths; other spellings go through the importer's aliases. */
const PATH = /^(?:\.{1,2}(?:\/|$)|\/)/u;

/** Whether `specifier` names a module by its path, which `moduleFile` resolves of the importer's. */
export function isPathSpecifier(specifier: string): boolean {
  return PATH.test(specifier);
}

/** The same local resolution used by admission and by the later build-cache check. */
export function moduleFile(
  specifier: string,
  importer: string,
  aliases: () => Aliases,
): string | undefined {
  const candidate = PATH.test(specifier)
    ? path.resolve(path.dirname(importer), specifier)
    : undefined;
  const file =
    candidate === undefined
      ? resolveAlias(aliases(), specifier)
      : (typescriptFor(candidate) ?? fileFor(candidate));
  return file === undefined ? undefined : realFile(file);
}

/** The file the types of `specifier` are read of by its alias; none where no target of it is one. */
function typesFile(specifier: string, aliases: Aliases): string | undefined {
  const file = resolveTypesAlias(aliases, specifier);
  return file === undefined ? undefined : realFile(file);
}

/** Where the types of `specifier` of `importer` are read of (`typesFile`), as a cached build checks it again. */
export function typesResolution(
  specifier: string,
  importer: string,
  aliases: Aliases,
): ModuleResolution {
  return { kind: TYPES_ALIAS, importer, specifier, file: typesFile(specifier, aliases) ?? null };
}

/** Canonical path when the entry exists, otherwise its unwritten or unresolved location. */
export function realFile(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

/** The build retains its resolver choices and inspected inputs separately from the public entries. */
export function rememberModuleInputs(
  reads: ReadonlyMap<string, string>,
  resolutions: readonly ModuleResolution[],
  inspected: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  MODULE_INPUTS.set(reads, { resolutions, inspected });
  return reads;
}

/** The cache also follows hook-consumer candidates at the text actually inspected during the compile. */
export function* buildReadEntries(
  reads: ReadonlyMap<string, string>,
): Iterable<readonly [string, string]> {
  yield* reads;
  const inspected = MODULE_INPUTS.get(reads)?.inspected;
  if (inspected === undefined) return;
  for (const [file, text] of inspected) {
    if (!reads.has(file)) yield [file, text];
  }
}

/** The decisions observed during this compile, rather than a later filesystem snapshot. */
export function moduleResolutionsOf(
  reads: ReadonlyMap<string, string>,
): readonly ModuleResolution[] {
  return MODULE_INPUTS.get(reads)?.resolutions ?? [];
}

/** The private digest's resolution records, including previously absent local candidates. */
export function isModuleResolutions(value: unknown): value is readonly ModuleResolution[] {
  return Array.isArray(value) && value.every((item: unknown) => isModuleResolution(item));
}

function isModuleResolution(value: unknown): value is ModuleResolution {
  if (typeof value !== 'object' || value === null) return false;
  const { kind, importer, linked, specifier, file } = value as Partial<Record<string, unknown>>;
  return (
    (kind === undefined ||
      kind === RUNTIME_PACKAGE ||
      kind === BROWSER_MAPPING ||
      kind === EXTENDS ||
      kind === HOOK_CONFIG ||
      kind === HOOK_LINKS ||
      kind === PACKAGE_DEPENDENCY ||
      kind === TYPES_ALIAS ||
      kind === PACKAGE_MANIFEST) &&
    typeof importer === 'string' &&
    typeof specifier === 'string' &&
    (linked === undefined || typeof linked === 'string') &&
    (file === null || typeof file === 'string')
  );
}

/** Each stored local choice still selects the same canonical file from the current project. */
export function moduleResolutionsHold(
  projectDir: string,
  resolutions: readonly ModuleResolution[],
): boolean {
  const configurations = new Map<string, Aliases>();
  const manifests = new ManifestStore();
  const aliasesFor = (importer: string): Aliases => {
    const config = nearestTsconfig(importer);
    if (config === undefined) return NO_ALIASES;
    let aliases = configurations.get(config);
    if (aliases === undefined) {
      aliases = aliasesOf(config);
      configurations.set(config, aliases);
    }
    return aliases;
  };
  try {
    return resolutions.every(({ kind, importer, linked, specifier, file }) => {
      const source = path.resolve(projectDir, importer);
      const expected = file === null ? undefined : path.resolve(projectDir, file);
      if (kind === HOOK_LINKS)
        return (
          linkedHookSources(source, path.resolve(source, specifier)) === (expected !== undefined)
        );
      if (kind === HOOK_CONFIG) return hookConfig(source, manifests) === expected;
      if (kind === PACKAGE_MANIFEST || kind === PACKAGE_DEPENDENCY) {
        const found =
          kind === PACKAGE_MANIFEST
            ? installedManifest(specifier, path.dirname(source))
            : dependencyManifest(specifier, source);
        return found === expected && (found === undefined || linkOf(found) === linked);
      }
      if (kind === TYPES_ALIAS) return typesFile(specifier, aliasesFor(source)) === expected;
      if (kind === EXTENDS) return extendedFile(specifier, path.dirname(source)) === expected;
      if (kind === RUNTIME_PACKAGE)
        return runtimePackageRoot(specifier, path.dirname(source), manifests) === expected;
      if (kind === BROWSER_MAPPING)
        return browserImportBlocker(specifier, source, manifests) === expected;
      return moduleFile(specifier, source, () => aliasesFor(source)) === expected;
    });
  } catch {
    return false;
  }
}
