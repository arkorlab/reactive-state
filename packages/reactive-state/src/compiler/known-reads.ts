import { isBuilder } from './builders.ts';
import { KNOWN_EXPORTS, type KnownKind, type KnownModule } from './known-exports.ts';
import type { InstalledPackage } from './packages.ts';
import type { InstalledRefusal, KnownRefusal, LibraryRead } from './reach-facts.ts';

/**
 * What the list of known exports (`known-exports.ts`) makes of a library read (`LibraryRead`):
 * none of a module it does not name, which stays a library read as it was; and of one it names,
 * whether each name read is listed — a namespace's import, `export *` and a load read the module
 * whole, and the default export is listed only by its name — and then whether what is installed in
 * each place the code may load the package from (`PackagePlace`) is the entry's package, of a patch
 * of the minor read, and loads those the entry was read with, each alike. A read that passes both
 * is no library read; one that does not is, with why (`KnownRefusal`). An import or a re-export of
 * types alone, inline, reads no name of a listed module, so that what is installed alone is asked: it
 * may load the module all the same, whose code as it loads was read with the entry. Drizzle's builders are no business of the list's (`builders.ts`).
 */

/** What the list says of a read before what is installed is read: the entry to read it of, or why not. */
export type Known =
  | { readonly entry: KnownModule; readonly refusal?: undefined }
  | { readonly entry?: undefined; readonly refusal: KnownRefusal };

/** A version the range is read of, and that a version installed is taken in: `major.minor.patch`. */
const PLAIN = /^(?<major>0|[1-9]\d*)\.(?<minor>0|[1-9]\d*)\.(?<patch>0|[1-9]\d*)$/u;

/** What the export `name` of the entry's module is; none where the entry lists none of the name. */
export function kindOf(entry: KnownModule, name: string): KnownKind | undefined {
  if (Object.hasOwn(entry.exports, name)) {
    return entry.exports[name];
  }
  const { otherwise } = entry;
  const isOther = otherwise !== undefined && name !== 'default' && !otherwise.but.includes(name);
  return isOther ? otherwise.kind : undefined;
}

/**
 * What the list says of `read`: none where it names no entry of its module, or where the read is of
 * a builder of Drizzle's; else the entry, where each name read is listed — none is read of types
 * alone — or why not.
 */
export function knownOf(read: LibraryRead): Known | undefined {
  const entry = KNOWN_EXPORTS.get(read.specifier);
  if (entry === undefined || isBuilder(read.specifier)) {
    return undefined;
  }
  const { names, types } = read;
  if (names.length === 0) {
    // The module loaded at most, for its types, or for an effect it has none of.
    const isLoad = types !== undefined || entry.inert === true;
    return isLoad ? { entry } : { refusal: { why: 'effect' } };
  }
  if (names.includes('*')) {
    const named = Object.keys(entry.exports).filter((name) => name !== 'default');
    return {
      refusal: { why: 'whole', ...(entry.otherwise === undefined && { exports: named }) },
    };
  }
  const unlisted = names.filter((name) => kindOf(entry, name) === undefined);
  return unlisted.length === 0 ? { entry } : { refusal: { names: unlisted, why: 'export' } };
}

/** The parts of a plain version, `major.minor.patch`; none of any other, a pre-release among them. */
function partsOf(version: string): readonly [number, number, number] | undefined {
  const groups = PLAIN.exec(version)?.groups;
  return groups === undefined
    ? undefined
    : [Number(groups['major']), Number(groups['minor']), Number(groups['patch'])];
}

/** Whether `installed` is a patch of the minor of `read`, at or above it, neither a pre-release. */
function isRead(installed: string, read: string): boolean {
  const found = partsOf(installed);
  const listed = partsOf(read);
  if (found === undefined || listed === undefined) {
    return false;
  }
  return found[0] === listed[0] && found[1] === listed[1] && found[2] >= listed[2];
}

/**
 * A place a listed module's package is looked up from, as it is installed there: where the code
 * that reads it is loaded from (`loads`) — the compile's output, of what the compile writes, or the
 * module's own — or where else it may be resolved from; the output's, where that is not the
 * source's too (`output`), as a reason says.
 */
export interface PackagePlace {
  readonly installed: InstalledPackage | undefined;
  readonly loads: boolean;
  readonly output: boolean;
}

/** The package `name` that the code of `owner`, a package installed, loads (`Modules.dependencyOf`). */
type DependencyOf = (name: string, owner: InstalledPackage) => InstalledPackage | undefined;

/** Why `installed` is not the package `name` read at the version `read`; none where it is. */
function packageRefusal(
  name: string,
  read: string,
  installed: InstalledPackage | undefined,
): InstalledRefusal | undefined {
  const { linked, name: found, version } = installed ?? {};
  if (found === undefined && version === undefined) {
    return { why: 'unversioned' };
  }
  if (found !== name) {
    return { installed: found, why: 'package' };
  }
  if (linked !== undefined) {
    return { from: linked, why: 'linked' };
  }
  if (version === undefined) {
    return { why: 'unversioned' };
  }
  return isRead(version, read) ? undefined : { installed: version, read, why: 'version' };
}

/**
 * Why the package of `entry` installed at a place is none it was read of; or, where it is, why one
 * it loads is none of those it was read with (`KnownModule.dependencies`); none of neither.
 */
function entryRefusal(
  entry: KnownModule,
  installed: InstalledPackage | undefined,
  dependencyOf: DependencyOf,
): InstalledRefusal | undefined {
  const refusal = packageRefusal(entry.package, entry.version, installed);
  if (refusal !== undefined || installed === undefined) {
    return refusal;
  }
  const dependencies = entry.dependencies === undefined ? [] : Object.entries(entry.dependencies);
  for (const [dependency, read] of dependencies) {
    const refused = packageRefusal(dependency, read, dependencyOf(dependency, installed));
    if (refused !== undefined) {
      return { ...refused, dependency };
    }
  }
  return undefined;
}

/**
 * Why the package of `entry` is none it was read of, in the first of `places` where it is not: each
 * place it is installed in, the entry's package of a version it takes, which loads those it was
 * read with, and one where the code loads it, installed at all.
 */
export function installedRefusal(
  entry: KnownModule,
  places: readonly PackagePlace[],
  dependencyOf: DependencyOf,
): InstalledRefusal | undefined {
  for (const { installed, loads, output } of places) {
    const refusal =
      installed === undefined && !loads ? undefined : entryRefusal(entry, installed, dependencyOf);
    if (refusal !== undefined) {
      return output ? { ...refusal, output } : refusal;
    }
  }
  return undefined;
}
