import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import {
  isExportDeclaration,
  isImportDeclaration,
  isSourceFile,
  type SourceFile,
} from 'typescript/ast';
import type { API } from 'typescript/sync';

import { originsOf } from '../../src/compiler/closed-kept-carried.ts';
import { closedKept } from '../../src/compiler/closed-kept-declared.ts';
import { type KeptReading, usedPerCall, writesAt } from '../../src/compiler/closed-kept.ts';
import { CLOSED_UNTRACKED } from '../../src/compiler/closed-untracked.ts';
import { globalWritten } from '../../src/compiler/closed-writes-globals.ts';
import { importOf } from '../../src/compiler/closed-writes-holders.ts';
import { firstIn } from '../../src/compiler/first-runs.ts';
import { importsOf, requiredOf } from '../../src/compiler/imported-modules.ts';
import { stateHoldersOf } from '../../src/compiler/module-state.ts';
import { parseModule } from '../../src/compiler/typescript.ts';

/**
 * A package as this repository installs it, read for the suite that keeps the list of known exports
 * true (`known-exports-installed.test.tsx`): which file of it each layer loads, through its
 * `exports`; every module that file reaches, in the package and in the packages it depends on; and
 * what the closed rules find each of them keep, read that nothing tracks, and write. A published
 * module is read as the compile reads one of the application's, though no compile reads it.
 */

/** How a module asks for another, which `exports` is resolved under beside the layer's conditions. */
type Form = 'import' | 'require';

/**
 * The conditions each layer resolves a package's `exports` under, beside how it is asked for
 * (`Form`) and the build's mode (`MODES`). Next.js 16.5.1's, as its webpack configuration gives them
 * (the suite checks the installed code) and its Turbopack, whose resolver is in a binary, by the
 * source of that release: `next_server/context.rs`, `node` and, of Server Components,
 * `react-server`; `next_client/context.rs`, `browser`; and `module` of each
 * (`turbopack-resolve/src/resolve.rs`). The authority's are the compile's own (`packages.ts`).
 */
export const LAYERS = {
  'Server Components': ['react-server', 'node', 'module', 'webpack'],
  'the authority in Node': ['node', 'node-addons', 'module-sync'],
  'the authority in a Durable Object': ['workerd', 'worker', 'browser'],
  'the browser': ['browser', 'module', 'webpack'],
  'the server’s render': ['node', 'module', 'webpack'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type Layer = keyof typeof LAYERS;

/** The modes of a build, each a condition. */
const MODES = ['production', 'development'] as const;

/** What the closed rules find a module do, each once, in the order the code does it. */
export interface Findings {
  /** The names it keeps between calls, each with how (`KeptKind`): `validators (made)`. */
  readonly keeps: readonly string[];
  /** What it reads that nothing tracks. */
  readonly reads: readonly string[];
  /**
   * The globals it writes, as it loads or later, `every global` of one by a name it computes; and
   * what it imports and writes into, `Primitive of @radix-ui/react-primitive`.
   */
  readonly writes: readonly string[];
}

/** What `exports` gives for a path: a file, or what each condition gives. */
type Target = string | null | { readonly [condition: string]: Target };

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly exports?: Readonly<Record<string, Target>>;
  /** What a package of no `exports` is loaded by: Node's, a bundler's, and what its browser's is. */
  readonly main?: string;
  readonly module?: string;
  readonly browser?: Readonly<Record<string, string>>;
}

/** What is React's, which no package's reading goes into. */
const REACT = /^react(?:-dom)?(?:\/|$)/u;

/** How much of a digest is written: enough to tell one file from another. */
const DIGEST = 16;

/** The start of the digest of `text`, as a reading writes it. */
function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, DIGEST);
}

/** The directory of the package this file is of, which installs each of them. */
const PACKAGE = path.resolve(import.meta.dirname, '../..');

/** What the rules are told of Drizzle: nothing, of a package that reads none of it. */
const NO_DRIZZLE: KeptReading = {
  built: () => false,
  clientsOf: () => new Set(),
  handlesOf: () => new Set(),
};

/** The file `target` gives under `conditions`, by the first of its keys they hold. */
function resolvedOf(target: Target, conditions: ReadonlySet<string>): string | undefined {
  if (target === null || typeof target === 'string') {
    return target ?? undefined;
  }
  for (const [condition, next] of Object.entries(target)) {
    if (condition === 'default' || conditions.has(condition)) {
      const file = resolvedOf(next, conditions);
      if (file !== undefined) {
        return file;
      }
    }
  }
  return undefined;
}

/** Every file of code `target` gives, under whatever conditions: none of its types. */
function everyOf(target: Target): readonly string[] {
  if (target === null || typeof target === 'string') {
    return target === null ? [] : [target];
  }
  return Object.entries(target)
    .filter(([condition]) => condition !== 'types')
    .flatMap(([, next]) => everyOf(next));
}

/** A file of a package by its path there, as `exports` writes one. */
function pathed(file: string): string {
  return `./${path.posix.normalize(file)}`;
}

/**
 * What the package in `directory` gives for `subpath`, with the directory it is of: of its
 * `exports`, by the path's own name or a pattern's, `./*`; or, of a package of none, its `main` for
 * Node and its `module` for a bundler, by its `browser` map in a bundle for the browser or a Worker,
 * of the package's own manifest or of one a directory of it has, as `react-remove-scroll-bar/constants`.
 */
function targetOf(
  directory: string,
  subpath: string,
): { readonly directory: string; readonly target: Target } {
  const { exports } = manifestOf(directory);
  if (exports !== undefined) {
    return { directory, target: exports[subpath] ?? exports['./*'] ?? null };
  }
  const at = path.join(directory, subpath);
  const { browser = {}, main = 'index.js', module = main } = manifestOf(at);
  const bundled = pathed(module);
  const inBrowser = browser[bundled] ?? bundled;
  return {
    directory: at,
    // Of Node's condition first: `resolvedOf` takes the first key its conditions hold.
    target: { 'node-addons': pathed(main), browser: inBrowser, default: bundled },
  };
}

/** The package `specifier` names, and the path of it, as `exports` writes one. */
function packageOf(specifier: string): { readonly name: string; readonly subpath: string } {
  const parts = specifier.split('/');
  const name = parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
  const rest = specifier.slice(name.length);
  return { name, subpath: `.${rest}` };
}

/** The real directory of the package `name`, installed in the nearest `node_modules` up from `from`. */
function directoryOf(name: string, from: string): string {
  for (let at = from; at !== path.dirname(at); at = path.dirname(at)) {
    const place = path.join(at, 'node_modules', name);
    if (existsSync(path.join(place, 'package.json'))) {
      return realpathSync(place);
    }
  }
  throw new Error(`${name} is not installed above ${from}.`);
}

function manifestOf(directory: string): Manifest {
  return JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')) as Manifest;
}

/** Whether `directory` is a package's of a scope: `node_modules/@radix-ui/react-slot`. */
function isScoped(directory: string): boolean {
  const scope = path.dirname(directory);
  return (
    path.basename(scope).startsWith('@') && path.basename(path.dirname(scope)) === 'node_modules'
  );
}

/** The directory of the package `file` stands in. */
function packageAround(file: string): string {
  let at = path.dirname(file);
  while (path.basename(path.dirname(at)) !== 'node_modules' && !isScoped(at)) {
    at = path.dirname(at);
  }
  return at;
}

/** How `sourceFile`'s code asks for modules: by `import` where a statement of it is a module's. */
function formOf(sourceFile: SourceFile): Form {
  const isModule = sourceFile.statements.some(
    (statement) => isImportDeclaration(statement) || isExportDeclaration(statement),
  );
  return isModule ? 'import' : 'require';
}

/** What a bundler tries of a relative path, in its order. */
const SUFFIXES = ['', '.js', '/index.js'] as const;

/** Whether `file` is one, and no directory. */
function isFile(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

/** `file` by its package and its path there: `clsx/dist/clsx.mjs`. */
function labelOf(file: string): string {
  const directory = packageAround(file);
  return path.posix.join(
    manifestOf(directory).name,
    ...path.relative(directory, file).split(path.sep),
  );
}

/** The packages this repository installs, read by `api`'s parser until it is disposed of. */
export class InstalledPackages implements Disposable {
  readonly #api: API;

  readonly #files = new Map<string, string>();

  readonly #parsed = new Map<string, ReturnType<typeof parseModule>>();

  readonly #rule = closedKept({
    ...NO_DRIZZLE,
    holders: stateHoldersOf,
    parse: (file) => this.#sourceOf(file),
    targetOf: (specifier, from) => this.#relative(specifier, from),
  });

  constructor(api: API) {
    this.#api = api;
  }

  /** What `file`'s code asks for, by `import`, `export … from` and `require`. */
  #asked(file: string): readonly string[] {
    const sourceFile = this.#sourceOf(file);
    return [...importsOf(sourceFile).map(({ specifier }) => specifier), ...requiredOf(sourceFile)];
  }

  #label(file: string): string {
    const label = labelOf(file);
    this.#files.set(label, file);
    return label;
  }

  /** Each of `files` by its label, in order. */
  #labels(files: Iterable<string>): readonly string[] {
    return [...files].map((file) => this.#label(file)).toSorted((a, b) => a.localeCompare(b));
  }

  #relative(specifier: string, from: string): string | undefined {
    const file = path.resolve(path.dirname(from), specifier);
    return specifier.startsWith('.')
      ? SUFFIXES.map((suffix) => `${file}${suffix}`).find((each) => isFile(each))
      : undefined;
  }

  #resolved(specifier: string, from: string, conditions: readonly string[]): string {
    const { name, subpath } = packageOf(specifier);
    const { directory, target } = targetOf(directoryOf(name, from), subpath);
    const file = resolvedOf(target, new Set(conditions));
    if (file === undefined) {
      throw new Error(`${specifier} names no file under ${conditions.join(', ')}.`);
    }
    return path.join(directory, file.split('*').join(subpath.slice('./'.length)));
  }

  #sourceOf(file: string): SourceFile {
    let parsed = this.#parsed.get(file);
    if (parsed === undefined) {
      parsed = parseModule(this.#api, file, readFileSync(file, 'utf8'));
      this.#parsed.set(file, parsed);
    }
    return parsed.sourceFile;
  }

  /** The files `specifier`, asked for by `file`'s code, loads in some layer and mode. */
  #targets(specifier: string, file: string): readonly string[] {
    if (specifier.startsWith('.')) {
      const target = this.#relative(specifier, file);
      if (target === undefined) {
        throw new Error(`${file} asks for ${specifier}, which names no file.`);
      }
      return [target];
    }
    const from = path.dirname(file);
    const form = formOf(this.#sourceOf(file));
    const files = new Set<string>();
    for (const conditions of Object.values(LAYERS)) {
      for (const mode of MODES) {
        files.add(this.#resolved(specifier, from, [...conditions, mode, form]));
      }
    }
    return [...files];
  }

  /** The name and the version the package of `specifier` is installed by, for this package. */
  installed(specifier: string): string {
    const { name, version } = manifestOf(directoryOf(packageOf(specifier).name, PACKAGE));
    return `${name}@${version}`;
  }

  /** The file an `import` of `specifier` loads in `layer`, the same of a build of either mode. */
  entry(specifier: string, layer: Layer): string {
    const [file = '', ...others] = new Set(
      MODES.map((mode) => this.#resolved(specifier, PACKAGE, [...LAYERS[layer], mode, 'import'])),
    );
    if (others.length > 0) {
      throw new Error(`${specifier} is of another file in each mode, in ${layer}.`);
    }
    return this.#label(file);
  }

  /** Every file of code `exports` names for `specifier`, whatever the conditions. */
  entries(specifier: string): readonly string[] {
    const { name, subpath } = packageOf(specifier);
    const { directory, target } = targetOf(directoryOf(name, PACKAGE), subpath);
    const files = new Set(everyOf(target).map((file) => path.join(directory, file)));
    return this.#labels(files);
  }

  /**
   * The modules the files `labels` reach in any layer, themselves among them, by their labels, and
   * the packages they read past those: React's, whose own state is the renderer's.
   */
  reached(labels: readonly string[]): {
    readonly files: readonly string[];
    readonly outside: readonly string[];
  } {
    const files = new Set<string>();
    const outside = new Set<string>();
    const next = labels.map((label) => this.path(label));
    for (let file = next.pop(); file !== undefined; file = next.pop()) {
      if (!files.has(file)) {
        files.add(file);
        for (const specifier of this.#asked(file)) {
          if (REACT.test(specifier)) {
            outside.add(specifier);
          } else {
            next.push(...this.#targets(specifier, file));
          }
        }
      }
    }
    return {
      files: this.#labels(files),
      outside: [...outside],
    };
  }

  /** The packages the files `labels` are of, but that of `specifier`, each with its version. */
  dependencies(specifier: string, labels: readonly string[]): Readonly<Record<string, string>> {
    const found = new Map<string, string>();
    for (const label of labels) {
      const { name, version } = manifestOf(packageAround(this.path(label)));
      if (name !== packageOf(specifier).name) {
        found.set(name, version);
      }
    }
    return Object.fromEntries(found);
  }

  /** The path of the file `label` names. */
  path(label: string): string {
    const file = this.#files.get(label);
    if (file === undefined) {
      throw new Error(`No package read here holds ${label}.`);
    }
    return file;
  }

  text(label: string): string {
    return readFileSync(this.path(label), 'utf8');
  }

  /** The start of the digest of the file's bytes, by which what was read by hand is known. */
  digest(label: string): string {
    return digestOf(this.text(label));
  }

  /**
   * The packages the files `labels` stand in, each by its name and version with the start of a
   * digest of those of its files, by their names: what a package of many modules is known by.
   */
  digests(labels: readonly string[]): Readonly<Record<string, string>> {
    const found = new Map<string, string>();
    for (const label of labels) {
      const { name, version } = manifestOf(packageAround(this.path(label)));
      const key = `${name}@${version}`;
      found.set(key, `${found.get(key) ?? ''}${label} ${this.digest(label)}\n`);
    }
    return Object.fromEntries([...found].map(([key, files]) => [key, digestOf(files)]));
  }

  /**
   * What the closed rules find in the module `label` names: in the whole of it, or in what runs as it
   * loads alone (`atLoad`), which is none of what its functions do, whoever calls one.
   */
  findings(label: string, atLoad = false): Findings {
    const sourceFile = this.#sourceOf(this.path(label));
    const keeps = new Set<string>();
    const reads = new Set<string>();
    const writes = new Set<string>();
    firstIn(
      [sourceFile],
      (node) => {
        if (atLoad && !isSourceFile(node) && usedPerCall(node)) {
          return;
        }
        const kept = this.#rule.kept(node);
        if (kept !== undefined) {
          keeps.add(`${kept.name.text} (${kept.kind})`);
        }
        const read = CLOSED_UNTRACKED.untrackedAt(node);
        if (read !== undefined) {
          reads.add(read);
        }
        const written = writesAt(node, NO_DRIZZLE).flatMap((carried) => originsOf(carried));
        for (const origin of written) {
          const imported = importOf(origin.name);
          if (origin.held.kind === 'global') {
            writes.add(globalWritten(origin) ?? 'every global');
          } else if (imported !== undefined) {
            writes.add(`${origin.name.text} of ${imported.specifier}`);
          }
        }
      },
      () => false,
    );
    return { keeps: [...keeps], reads: [...reads], writes: [...writes] };
  }

  [Symbol.dispose](): void {
    for (const each of this.#parsed.values()) {
      each[Symbol.dispose]();
    }
  }
}
