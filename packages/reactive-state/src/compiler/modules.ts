import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';

import type { SourceFile } from 'typescript/ast';
import type { API } from 'typescript/sync';

import { aliasesTypes, nearestTsconfig, resolveAliasFiles } from '../authority/aliases.ts';
import { defaultReadings } from './answering-readings.ts';
import { GENERATED, isGeneratedFile } from './app-route.ts';
import { Configurations } from './configurations.ts';
import { COMPONENT_SUFFIX, FRAMEWORK } from './module-names.ts';
import {
  hookLinksResolution,
  isPathSpecifier,
  moduleFile,
  type ModuleResolution,
  packageDependencyResolution,
  packageManifestResolution,
  realFile,
  typesResolution,
  usesReactPackage,
} from './module-resolutions.ts';
import { moduleSummary, type ModuleSummary } from './module-summary.ts';
import {
  containsDirectory,
  directoryMatcher,
  OPERATION_STUB_PROLOGUE,
  realLocation,
} from './operation-output-paths.ts';
import {
  browserMapped,
  dependencyManifest,
  installedManifest,
  type InstalledPackage,
  installedPackage,
  ManifestStore,
  packageFiles,
  type Side,
} from './packages.ts';
import type { Readings } from './readings.ts';
import { rememberSourceModules } from './source-modules.ts';
import { TypeSession } from './type-checker.ts';
import { checkSyntax, isScript, parseModule } from './typescript.ts';

/**
 * What each module a component or a custom hook imports is to the compile, read off the module's
 * own file where it is the application's:
 *
 * - `component`: a `.reactive.tsx` component, which renders as an element;
 * - `operations`: a `'use server'` module, whose functions a page calls through the authority;
 * - `client`: a `'use client'` module, the browser's, whose components the host renders by name;
 * - `hooks`: a module of custom hooks, which import `@arkorlab/reactive-state`;
 * - `shared`: a module of the application's that runs anywhere, the same on every side — its own
 *   imports only other such modules, or types, and it makes no code of text (`holdsRunTime`) —
 *   which the authority, an update and the browser may all read;
 * - `server`: a module that runs on the authority alone — one that reads the framework's server, a
 *   Node built-in, or another such module — which no browser code may read;
 * - `element`: React and Next.js, whose components the host renders by name;
 * - `package`: anything else — a library, a module of the application's that reads one — which is
 *   imported on the one side that reads it, as the second protocol had every module.
 */
export type ModuleKind =
  | 'client'
  | 'component'
  | 'element'
  | 'hooks'
  | 'operations'
  | 'package'
  | 'server'
  | 'shared';

/** One module, as a specifier names it from one file. */
export interface ModuleClass {
  readonly kind: ModuleKind;
  /** The application's file the module is, for one of its own; none for a package. */
  readonly file: string | undefined;
  /**
   * Its id: its path in the compile's source directory, `/`-separated, without its extension — or,
   * for a component, without `.reactive.tsx`. None for a module outside the directory.
   */
  readonly id: string | undefined;
  /**
   * Of a `shared` module, what makes its code answer otherwise each time, or on each side, it runs —
   * of chance, of the time, of where it runs, of what it keeps between calls — its own, or a shared
   * module's it imports (`closed-settled.ts`); none of one of what it is given alone.
   */
  readonly unsettled?: string | undefined;
}

/** The packages whose components the host renders by name: React's and Next.js's. */
const ELEMENT_PACKAGE = /^(?:next|react|react-dom)(?:\/|$)/u;

/** The framework's modules that run on the server alone; `program`, `react` and `store` run anywhere. */
const SERVER_PACKAGE = /^@arkorlab\/reactive-state\/(?!(?:program|react|store)$)/u;

/** What a module that opens with a directive is, whatever it imports. */
const DIRECTED = { 'use client': 'client', 'use server': 'operations' } as const;

/** A `package.json` the compile read: its text, and where its package is linked from, where it is. */
interface PackageRead {
  readonly text: string;
  readonly linked: string | undefined;
}

/** A file of the compile's output, whose directory its output loads packages from (`outputPlace`). */
const OUTPUT_PLACE = 'manifest.json';

/** Paths retain their existing package-identity classification. */
const PATH = /^(?:\.{1,2}(?:\/|$)|\/)/u;

/** What a package specifier is to the compile. */
function packageKind(specifier: string): ModuleKind {
  if (ELEMENT_PACKAGE.test(specifier)) {
    return 'element';
  }
  const server =
    specifier === 'server-only' ||
    specifier.startsWith('cloudflare:') ||
    isBuiltin(specifier) ||
    SERVER_PACKAGE.test(specifier);
  return server ? 'server' : 'package';
}

/** A module's text and its parse, held while the compile runs. */
export interface ParsedModule {
  readonly file: string;
  /** How what is refused names it: its path from the source directory. */
  readonly name: string;
  readonly text: string;
  readonly sourceFile: SourceFile;
}

/** What a module of no directive is, by what it imports: shared, the authority's, or one side's. */
type DependedKind = 'package' | 'server' | 'shared';

/** The order the kinds a module's dependencies make it take precedence in. */
const RANK: Readonly<Record<DependedKind, number>> = {
  package: 1,
  server: 2,
  shared: 0,
};

/**
 * The application's modules as the compile reads them: where a specifier leads, what each file is,
 * and the text of every file read, which the build's id hashes.
 */
export class Modules implements Disposable {
  readonly #api: API;
  readonly #srcDir: string;
  /** Whether a path is the directory the compile writes, by identity: none where none is given. */
  readonly #isOutputDirectory: ((candidate: string) => boolean) | undefined;
  /** The directory the compile writes, by its real path: what its output loads packages from. */
  readonly #outDir: string | undefined;
  /** Whether each directory is the output directory or inside it. */
  readonly #insideOutput = new Map<string, boolean>();
  readonly #stack = new DisposableStack();
  readonly #parsed = new Map<string, ParsedModule>();
  readonly #checked = new Set<string>();
  readonly #kinds = new Map<string, ModuleKind>();
  readonly #resolved = new Map<string, string | null>();
  readonly #targets = new Map<string, ModuleClass>();
  readonly #resolutions = new Map<string, ModuleResolution>();
  readonly #configs = new Configurations(this.#resolutions);
  readonly #inspected = new Map<string, string>();
  /** What each specifier names on each side, from each directory (`identities`). */
  readonly #identities = new Map<string, readonly string[]>();
  /** The manifests the compile's lookups read through `packages.ts`, each read once. */
  readonly #manifests = new ManifestStore();
  /** Each `package.json` a listed library's version was read of (`installedAt`), with its text. */
  readonly #packageReads = new Map<string, PackageRead>();
  /** Each package installed, by the directory, or the package, it was looked up from and its name. */
  readonly #installed = new Map<string, InstalledPackage | undefined>();
  /** The files whose kind is being read: one read again is read through a cycle of imports. */
  readonly #reading = new Set<string>();
  /** Each file whose kind its imports made, which a cycle may raise once its other kinds are known. */
  readonly #derived = new Set<string>();
  /** Whether the read under way met a cycle, whose modules' kinds wait on one another's. */
  #cycled = false;
  /** What makes each shared file answer otherwise as it runs, read once: none of a settled one. */
  readonly #unsettled = new Map<string, { readonly reason: string | undefined }>();
  /** What each shared file's own code says of it, read once however many modules reach it. */
  readonly #ownUnsettled = new Map<string, { readonly reason: string | undefined }>();
  /** The compile's programs, which the checker reads the modules' declared types in. */
  readonly #types: TypeSession;
  /** What answers the compile's questions of the application's code (`readings.ts`). */
  readonly readings: Readings;

  /**
   * `outDir`, where given, is where the compile writes: none of it is an input of the checker's.
   * `readings`, where given, answers what the compile asks of the application's code in place of
   * what answers by default (`defaultReadings`).
   */
  constructor(api: API, srcDir: string, outDir?: string, readings: Readings = defaultReadings()) {
    this.#api = api;
    this.#srcDir = srcDir;
    this.readings = readings;
    this.#isOutputDirectory = outDir === undefined ? undefined : directoryMatcher(realFile(outDir));
    this.#outDir = outDir === undefined ? undefined : realLocation(outDir);
    this.#types = this.#stack.use(
      new TypeSession(api, outDir, (specifier, importer) => {
        this.resolveTypes(specifier, importer);
      }),
    );
  }

  /** What `file`'s own code answers otherwise by as it runs (`unsettledIn`), read once of it. */
  #ownUnsettledOf(file: string, sourceFile: SourceFile): string | undefined {
    let own = this.#ownUnsettled.get(file);
    if (own === undefined) {
      own = { reason: this.readings.shared.unsettledIn(sourceFile) };
      this.#ownUnsettled.set(file, own);
    }
    return own.reason;
  }

  /** A generated stub is an output, even where an application's page imports it. */
  #operationOutput(file: string): boolean {
    const matches = this.#isOutputDirectory;
    if (matches === undefined || !file.endsWith('.ts')) return false;
    const directory = path.dirname(file);
    let inside = this.#insideOutput.get(directory);
    if (inside === undefined) {
      inside = containsDirectory(matches, directory);
      this.#insideOutput.set(directory, inside);
    }
    if (!inside || !isGeneratedFile(file)) return false;
    const text = readFileSync(file, 'utf8');
    return text.startsWith(`${OPERATION_STUB_PROLOGUE}\n`, text.indexOf('\n') + 1);
  }

  /** What a module of no directive is, by what it imports and what it holds. */
  #dependedKind(file: string, sourceFile: SourceFile): ModuleKind {
    const summary = this.summaryOf(sourceFile);
    const { dependencies } = summary;
    if (dependencies.some(({ specifier, typeOnly }) => specifier === FRAMEWORK && !typeOnly)) {
      return 'hooks';
    }
    let kind: DependedKind = summary.holdsRunTime ? 'package' : 'shared';
    for (const dependency of dependencies) {
      if (dependency.typeOnly) {
        continue;
      }
      const target = this.resolve(dependency.specifier, file);
      const depended =
        target === undefined ? packageKind(dependency.specifier) : this.kindOf(target);
      const as = dependedAs(depended);
      if (RANK[as] > RANK[kind]) {
        kind = as;
      }
    }
    return kind;
  }

  /**
   * The kinds a cycle read too early, raised: a module of a cycle read the kind of one still being
   * read — `shared` until it was known — so each module whose imports made its kind is read again
   * against the kinds known now, until none changes. A kind only rises (`RANK`), so it ends.
   */
  #settle(): void {
    for (let changed = true; changed;) {
      changed = false;
      for (const file of this.#derived) {
        const kind = this.#dependedKind(file, this.parse(file, false).sourceFile);
        if (kind !== this.#kinds.get(file)) {
          this.#kinds.set(file, kind);
          changed = true;
        }
      }
    }
  }

  /**
   * What `specifier` names from `importer` on `side` (`identities`), of which `importer` gives its
   * directory alone: where its `tsconfig.json`, its package and the packages it imports are looked
   * for from.
   */
  #identitiesOf(specifier: string, importer: string, side: Side): readonly string[] {
    const aliased = resolveAliasFiles(this.#configs.aliases(nearestTsconfig(importer)), specifier);
    if (aliased.length > 0) {
      const mapped = aliased.flatMap((file) => [file, ...browserMapped(file, this.#manifests)]);
      return [specifier, ...new Set(mapped.map((file) => realFile(file)))];
    }
    if (isBuiltin(specifier)) {
      return [specifier, `node:${specifier.replace(/^node:/u, '')}`];
    }
    return PATH.test(specifier) || /^[a-z][\w+.-]*:/iu.test(specifier)
      ? [specifier]
      : [specifier, ...packageFiles(specifier, path.dirname(importer), side, this.#manifests)];
  }

  /** The application's shared modules `file` imports as it runs, not as types alone. */
  #sharedImports(file: string, sourceFile: SourceFile): readonly string[] {
    return this.summaryOf(sourceFile).dependencies.flatMap((dependency) => {
      const target = dependency.typeOnly ? undefined : this.resolve(dependency.specifier, file);
      return target !== undefined && this.kindOf(target) === 'shared' ? [target] : [];
    });
  }

  /**
   * The package `key` names, read once: at the `package.json` `find` finds, where it finds one, and
   * which it found, or that it found none, among the choices a cached build checks again.
   */
  #installedOnce(
    key: string,
    find: () => { readonly manifest: string | undefined; readonly resolution: ModuleResolution },
  ): InstalledPackage | undefined {
    if (this.#installed.has(key)) {
      return this.#installed.get(key);
    }
    const { manifest, resolution } = find();
    this.#resolutions.set(JSON.stringify(resolution), resolution);
    const installed = manifest === undefined ? undefined : this.#readPackage(manifest);
    this.#installed.set(key, installed);
    return installed;
  }

  /** The package whose `package.json` is at `manifest`, its text kept among what the compile read. */
  #readPackage(manifest: string): InstalledPackage {
    let text: string | undefined;
    try {
      text = readFileSync(manifest, 'utf8');
    } catch {
      text = undefined;
    }
    const installed = installedPackage(manifest, text);
    const linked = installed.linked === undefined ? undefined : this.nameOf(installed.linked);
    this.#packageReads.set(manifest, { linked, text: text ?? '' });
    return { ...installed, linked };
  }

  [Symbol.dispose](): void {
    this.#stack.dispose();
  }

  /**
   * Every file the checker's programs read that no module of the compile's is, by its path, with
   * its text: none where the compile asked the checker nothing.
   */
  typeReads(): ReadonlyMap<string, string> {
    return this.#types.reads();
  }

  /** Text observed only while checking whether a source outside the compiled modules consumes a hook. */
  inspectedSources(): ReadonlyMap<string, string> {
    return this.#inspected;
  }

  inspectSource(file: string, visit: (source: SourceFile) => void): void {
    const parsed = this.#parsed.get(file);
    const text = parsed?.text ?? this.#types.reads().get(file) ?? readFileSync(file, 'utf8');
    if (text.startsWith(GENERATED)) return;
    if (parsed !== undefined) {
      visit(parsed.sourceFile);
      return;
    }
    this.#inspected.set(file, text);
    using entry = this.#api.createSourceFile(file, text);
    visit(entry.sourceFile);
  }

  /**
   * The package `name` installed where a file at `place` resolves it (`installedManifest`), read
   * once a directory: its `package.json` kept among what the compile read (`packageReads`), which
   * the build's id hashes — of no text where it may not be read —, and where it was found, or that
   * none was, among the choices a cached build checks again. None where none is installed.
   */
  installedAt(name: string, place: string): InstalledPackage | undefined {
    const directory = path.dirname(place);
    return this.#installedOnce(`${directory}\0${name}`, () => {
      const manifest = installedManifest(name, directory);
      return { manifest, resolution: packageManifestResolution(place, name, manifest) };
    });
  }

  /**
   * The package `name` that the code of `owner`, a package installed, loads (`dependencyManifest`),
   * read and recorded as `installedAt` reads one.
   */
  dependencyOf(name: string, owner: InstalledPackage): InstalledPackage | undefined {
    const { manifest: from } = owner;
    return this.#installedOnce(`${from}\0${name}`, () => {
      const manifest = dependencyManifest(name, from);
      return { manifest, resolution: packageDependencyResolution(from, name, manifest) };
    });
  }

  /**
   * A place in the compile's output, from which what it writes — a component's program and client
   * part, what it renders by reference (`elements`), the copy of a custom hook, a guard, an
   * envelope — loads the packages it imports: each of them from a directory below the output's, up
   * through it, as the compile writes no `node_modules` there. None where no output is known.
   */
  outputPlace(): string | undefined {
    return this.#outDir === undefined ? undefined : path.join(this.#outDir, OUTPUT_PLACE);
  }

  /** Each `package.json` the compile read a listed library's version of, by its path. */
  packageReads(): ReadonlyMap<string, PackageRead> {
    return this.#packageReads;
  }

  /** Every file the compile has read, by its path, with its text. */
  sources(): ReadonlyMap<string, string> {
    return new Map([...this.#parsed].map(([file, parsed]) => [file, parsed.text]));
  }

  /** A bare React import must keep the package's runtime and types in the project's build. */
  usesPackageReact(config: string, importer: string, hook?: string): boolean {
    return (
      this.#configs.allowsPackageReact(config) &&
      usesReactPackage(importer, hook, this.#manifests, this.#resolutions)
    );
  }

  /** Whether a source link could hide a hook consumer, recorded so a cached build can recheck it. */
  projectedSources(srcDir: string, outDir: string, collect: (file: string) => void): boolean {
    const resolution = hookLinksResolution(srcDir, outDir, collect);
    this.#resolutions.set(JSON.stringify(resolution), resolution);
    return resolution.file !== null;
  }

  projectedConfig(file: string, properties = false): string | undefined {
    return this.#configs.projectedConfig(file, this.#manifests, properties);
  }

  allowsHookHelper(config: string, specifier: string, file: string): boolean {
    return this.#configs.allowsHookHelper(config, specifier, file);
  }

  /** Custom JSX runtimes may provide hooks or transformations that require the client graph. */
  usesReactJsx(config: string): boolean {
    return this.#configs.usesReactJsx(config);
  }

  /**
   * Every configuration the compile has read its aliases from — the `tsconfig.json` nearest each
   * module it resolved a specifier of, and each that one extends — by its path, with its text.
   */
  configurations(): ReadonlyMap<string, string> {
    return this.#configs.reads();
  }

  /**
   * Every distinct module choice made during admission, including unresolved candidates: those of
   * the imports of each module the compile read, and of each application file the checker's
   * programs hold, whether the compile resolves the import as a module or only the checker does,
   * as a type-only one.
   */
  resolutions(): readonly ModuleResolution[] {
    return [...this.#resolutions.values()];
  }

  /** How what is refused names `file`: its path from the source directory, `/`-separated. */
  nameOf(file: string): string {
    return path.relative(this.#srcDir, file).split(path.sep).join('/');
  }

  /** The parse of `file`, its syntax refused where it is wrong when `checked`. */
  parse(file: string, checked: boolean): ParsedModule {
    let parsed = this.#parsed.get(file);
    if (parsed === undefined) {
      const text = readFileSync(file, 'utf8');
      const lease = this.#stack.use(parseModule(this.#api, file, text, this.#types));
      parsed = { file, name: this.nameOf(file), sourceFile: lease.sourceFile, text };
      this.#parsed.set(file, parsed);
      rememberSourceModules(parsed.sourceFile, this);
    }
    if (checked && !this.#checked.has(file)) {
      checkSyntax(this.#api, file, parsed.text, parsed.name);
      this.#checked.add(file);
    }
    return parsed;
  }

  /**
   * What the parse `sourceFile`, which the caller holds, says of its module of its own syntax
   * (`moduleSummary`): nothing is parsed, resolved or classified for it.
   */
  summaryOf(sourceFile: SourceFile): ModuleSummary {
    return moduleSummary(sourceFile);
  }

  /** What `specifier`, imported by `importer`, is. */
  targetOf(specifier: string, importer: string): ModuleClass {
    const key = `${importer}\0${specifier}`;
    const cached = this.#targets.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const file = this.resolve(specifier, importer);
    const target: ModuleClass =
      file === undefined
        ? { file: undefined, id: undefined, kind: packageKind(specifier) }
        : (() => {
            const kind = this.kindOf(file);
            const unsettled = kind === 'shared' ? this.unsettledOf(file) : undefined;
            return { file, id: this.idOf(file, kind), kind, unsettled };
          })();
    if (this.#reading.size === 0) {
      this.#targets.set(key, target);
    }
    return target;
  }

  /**
   * What makes the application's shared `file` answer otherwise each time, or on each side, it runs
   * (`ModuleClass.unsettled`): its own code (`unsettledIn`), or a shared module's it imports — through
   * what that imports in turn, a cycle too.
   */
  unsettledOf(file: string): string | undefined {
    const known = this.#unsettled.get(file);
    if (known !== undefined) {
      return known.reason;
    }
    const seen = new Set<string>([file]);
    const pending = [file];
    let reason: string | undefined;
    for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
      const { name, sourceFile } = this.parse(next, false);
      const own = this.#ownUnsettledOf(next, sourceFile);
      if (own !== undefined) {
        reason = next === file ? `its code ${own}` : `\`${name}\`, which it imports, ${own}`;
        break;
      }
      for (const target of this.#sharedImports(next, sourceFile)) {
        if (!seen.has(target)) {
          seen.add(target);
          pending.push(target);
        }
      }
    }
    this.#unsettled.set(file, { reason });
    return reason;
  }

  /**
   * The application's file `specifier` loads from `importer` — a path, or an alias of its
   * `tsconfig.json` — as TypeScript resolves it, past a declaration; none for a package's. A
   * generated operation stub is recorded as a resolution choice and skipped as an application's input.
   */
  resolve(specifier: string, importer: string): string | undefined {
    const key = `${importer}\0${specifier}`;
    const cached = this.#resolved.get(key);
    if (cached !== undefined) {
      return cached ?? undefined;
    }
    const file = moduleFile(specifier, importer, () =>
      this.#configs.aliases(nearestTsconfig(importer)),
    );
    const input = file !== undefined && this.#operationOutput(file) ? undefined : file;
    this.#resolved.set(key, input ?? null);
    const resolution = { importer, specifier, file: file ?? null };
    this.#resolutions.set(JSON.stringify(resolution), resolution);
    return input;
  }

  /**
   * The application's file the types of `specifier` are read of from `importer`: what it loads
   * (`resolve`), or a declaration its alias names ahead of it.
   */
  resolveTypes(specifier: string, importer: string): string | undefined {
    const aliases = this.#configs.aliases(nearestTsconfig(importer));
    if (isPathSpecifier(specifier) || !aliasesTypes(aliases, specifier)) {
      return this.resolve(specifier, importer);
    }
    const resolution = typesResolution(specifier, importer, aliases);
    this.#resolutions.set(JSON.stringify(resolution), resolution);
    return resolution.file ?? undefined;
  }

  /**
   * The files `specifier` may name from `importer` on `side`, to each of what loads that side —
   * itself as written among them — so that two specifiers of one module are one module where a
   * module is imported on one side alone (`packages.ts`). Looked up once a compile, by the side, the
   * importer's directory and the specifier (`#identitiesOf`).
   */
  identities(specifier: string, importer: string, side: Side): readonly string[] {
    const key = JSON.stringify([side, path.dirname(importer), specifier]);
    let known = this.#identities.get(key);
    if (known === undefined) {
      known = this.#identitiesOf(specifier, importer, side);
      this.#identities.set(key, known);
    }
    return known;
  }

  /** What the application's `file` is. */
  kindOf(file: string): ModuleKind {
    const known = this.#kinds.get(file);
    if (known !== undefined) {
      if (this.#reading.has(file)) {
        this.#cycled = true;
      }
      return known;
    }
    if (file.endsWith(COMPONENT_SUFFIX)) {
      this.#kinds.set(file, 'component');
      return 'component';
    }
    if (!isScript(file)) {
      this.#kinds.set(file, 'package');
      return 'package';
    }
    // Shared while it is read, so that two modules that import each other are what the rest of
    // their imports make them, once the read that met the cycle is over (`#settle`).
    this.#kinds.set(file, 'shared');
    this.#reading.add(file);
    let kind: ModuleKind;
    try {
      const { sourceFile } = this.parse(file, false);
      const { directive } = this.summaryOf(sourceFile);
      if (directive === undefined) {
        kind = this.#dependedKind(file, sourceFile);
        this.#derived.add(file);
      } else {
        // What an operation runs is the authority's, and what a Client Component runs the page's,
        // as much as a component's own code is: what either imports is read too, which the build's
        // id hashes, so that a page of an older build is told it is one.
        this.#dependedKind(file, sourceFile);
        kind = DIRECTED[directive];
      }
    } finally {
      this.#reading.delete(file);
    }
    this.#kinds.set(file, kind);
    if (this.#reading.size === 0 && this.#cycled) {
      this.#cycled = false;
      this.#settle();
    }
    return this.#kinds.get(file) ?? kind;
  }

  idOf(file: string, kind: ModuleKind): string | undefined {
    const relative = path.relative(this.#srcDir, file);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      return undefined;
    }
    const named = relative.split(path.sep).join('/');
    return named.slice(
      0,
      kind === 'component' ? -COMPONENT_SUFFIX.length : named.length - path.extname(named).length,
    );
  }
}

/** What importing a module of `kind` makes a module of no directive. */
function dependedAs(kind: ModuleKind): DependedKind {
  switch (kind) {
    case 'shared': {
      return 'shared';
    }
    case 'server':
    case 'operations': {
      return 'server';
    }
    case 'client':
    case 'component':
    case 'element':
    case 'hooks':
    case 'package': {
      return 'package';
    }
  }
}
