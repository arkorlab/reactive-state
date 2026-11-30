import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import type { CompiledComponent } from './emit-app.ts';
import { ReactiveCompileError } from './errors.ts';
import type { HookModule } from './hooks.ts';
import type { ImportedModule } from './imports.ts';
import type { Modules } from './modules.ts';
import { operationCallables } from './operation-callables.ts';
import { type OperationModule, operationExports } from './operations.ts';
import { byCodeUnits, specifierLiteral } from './splice.ts';

/**
 * The `'use server'` modules the authority registers, each read once, by its file: each a component
 * or a hook imports, as its first importer writes it; then each whose file under the source
 * directory is named `*.operations.ts` (`OPERATIONS_SUFFIX`) though nothing imports it, by its path
 * from each output that imports it, both by their real paths (`pathSpecifier`). A module both imported and so named is one, imported as its
 * importer writes it.
 */

/** Where the compile finds the modules of server operations. */
export interface OperationSources {
  readonly components: readonly CompiledComponent[];
  readonly hooks: readonly HookModule[];
  /** Each `*.operations.ts` under the source directory, by its path. */
  readonly named: readonly string[];
  /** The source directory, through a link where it was given so: where a module nothing imports is. */
  readonly srcDir: string;
}

/** What runs a step of the compile, keeping what it refuses: `undefined` where it refused. */
type Attempt = <T>(run: () => T) => T | undefined;

/** What the compile reads of an operation module, refused where it cannot list its operations. */
function operationsOf(
  file: string,
  modules: Modules,
  attempt: Attempt,
): Pick<OperationModule, 'callables' | 'exports' | 'fileName'> | undefined {
  return attempt(() => {
    const parsed = modules.parse(file, true);
    const exports = operationExports(parsed);
    const callables = operationCallables(parsed);
    return { callables, exports, fileName: parsed.name };
  });
}

/**
 * `location` by its real path: that of its nearest ancestor that exists, then what is written below
 * it. An output directory the compile has not written yet has none of its own, and a link in what is
 * there leads where Node loads the module from.
 */
function realLocation(location: string): string {
  const rest: string[] = [];
  for (let at = path.resolve(location); ; at = path.dirname(at)) {
    try {
      return path.join(realpathSync(at), ...rest);
    } catch {
      if (path.dirname(at) === at) return path.resolve(location);
      rest.unshift(path.basename(at));
    }
  }
}

/** A Windows path with its ordinary drive or UNC spelling, including from a named link. */
function windowsLocation(absolute: string): string {
  return path.win32
    .normalize(absolute)
    .split(path.win32.sep)
    .join('/')
    .replace(/^\/\/\?\/UNC\//iu, '//')
    .replace(/^\/\/\?\/(?=[A-Za-z]:\/)/u, '');
}

/** The path from a directory to a file below the same Windows drive or share. */
export function relativeWindowsPath(
  from: string,
  file: string,
  sharesDirectory: (first: string, second: string) => boolean,
): string {
  const origin = windowsLocation(from);
  const target = windowsLocation(file);
  const fromRoot = path.win32.parse(origin).root;
  const targetRoot = path.win32.parse(target).root;
  if (fromRoot.toLowerCase() !== targetRoot.toLowerCase()) return file;
  const fromParts = origin
    .slice(fromRoot.length)
    .split('/')
    .filter((part) => part !== '');
  const targetParts = target
    .slice(targetRoot.length)
    .split('/')
    .filter((part) => part !== '');
  let common = 0;
  for (const part of fromParts) {
    if (common >= targetParts.length - 1) break;
    if (part !== targetParts[common]) {
      // A different spelling may be the same directory, depending on the volume.
      const first = `${fromRoot}${fromParts.slice(0, common + 1).join('/')}`;
      const second = `${targetRoot}${targetParts.slice(0, common + 1).join('/')}`;
      if (!sharesDirectory(first, second)) break;
    }
    common += 1;
  }
  return [...fromParts.slice(common).map(() => '..'), ...targetParts.slice(common)].join('/');
}

/** The inode value when the filesystem supplies no file identifier. */
const UNKNOWN_INODE = 0n;

function sameDirectory(first: string, second: string): boolean {
  const origin = statSync(first, { bigint: true, throwIfNoEntry: false });
  if (origin?.isDirectory() !== true || origin.ino === UNKNOWN_INODE) return false;
  const target = statSync(second, { bigint: true, throwIfNoEntry: false });
  return target?.dev === origin.dev && target.ino === origin.ino;
}

/**
 * The specifier `from` imports `file` by: its path from `from`'s directory, with its extension. Node
 * resolves a relative specifier from the real path of the module that holds it, so both are measured
 * there: an output directory that is a link leads elsewhere, and `..` out of it is not its parent's.
 */
function pathSpecifier(from: string, file: string, sourceName: string): string {
  const output = realLocation(path.dirname(from));
  const source = realLocation(file);
  const relative =
    path.sep === '/'
      ? path.relative(output, source)
      : relativeWindowsPath(output, source, sameDirectory);
  const differentRoot = path.isAbsolute(relative);
  if (differentRoot || /[?#%]/u.test(relative)) {
    const fix = differentRoot
      ? 'Put the source and generated files on the same drive or share.'
      : 'Rename the path components that use these characters.';
    throw new ReactiveCompileError(
      `A generated import of \`${sourceName}\` needs a relative path without \`#\`, \`?\`, or \`%\`. ${fix}`,
      { fileName: sourceName, position: { character: 0, line: 0 } },
    );
  }
  const portable = relative.split(path.sep).join('/');
  return specifierLiteral(portable.startsWith('../') ? portable : `./${portable}`);
}

/** The refusal of `file`, named as a module of server operations though it is none. */
function misnamed(file: string, modules: Modules): ReactiveCompileError {
  return new ReactiveCompileError(
    `\`${path.basename(file)}\` is named as a module of server operations and does not open with \`'use server'\`: the authority registers a module of that name though nothing imports it, and runs only a \`'use server'\` module's exports. Open it with the directive, or name it otherwise.`,
    { fileName: modules.nameOf(file), position: { character: 0, line: 0 } },
  );
}

/** The modules of server operations the authority registers, in the order of their ids. */
export function operationModules(
  sources: OperationSources,
  modules: Modules,
  attempt: Attempt,
): readonly OperationModule[] {
  const found = new Map<string, OperationModule>();
  const imported: ImportedModule[] = [
    ...sources.components.flatMap(({ component }) => component.modules),
    ...sources.hooks.flatMap((module) => module.modules),
  ];
  for (const module of imported) {
    const { file, id, kind } = module.target;
    if (file === undefined || kind !== 'operations' || found.has(file)) {
      continue;
    }
    const described = operationsOf(file, modules, attempt);
    if (id !== undefined && described !== undefined) {
      found.set(file, { ...described, id, specifierFrom: () => module.written });
    }
  }
  const importedFiles = new Set(imported.map((module) => module.target.file));
  for (const file of sources.named) {
    // What it is, of its directive: read with what it imports, which the build's id hashes.
    const kind = modules.kindOf(file);
    if (kind !== 'operations') {
      attempt(() => {
        throw misnamed(file, modules);
      });
      continue;
    }
    if (importedFiles.has(file)) {
      continue;
    }
    const id = modules.idOf(file, kind);
    const described = operationsOf(file, modules, attempt);
    if (id !== undefined && described !== undefined) {
      const given = path.join(sources.srcDir, described.fileName);
      found.set(file, {
        ...described,
        id,
        specifierFrom: (output) => pathSpecifier(output, given, described.fileName),
      });
    }
  }
  return [...found.values()].toSorted((a, b) => byCodeUnits(a.id, b.id));
}
