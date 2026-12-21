import { type Dirent, readdirSync } from 'node:fs';
import path from 'node:path';

import { isGeneratedFile } from './app-route.ts';

/** Candidate import paths relative to the output directory, and whether the application owns them. */
type ViewFiles = Readonly<Record<string, boolean>>;
const CHECKED = new WeakMap<ReadonlyMap<string, string>, ViewFiles>();

/** An empty directory stays. A directory holding only earlier generated files is removed by both writers. */
export function applicationOwns(entry: Dirent): boolean {
  const file = path.join(entry.parentPath, entry.name);
  if (!entry.isDirectory()) return !entry.isFile() || !isGeneratedFile(file);
  const children = readdirSync(file, { withFileTypes: true });
  return children.length === 0 || children.some((child) => applicationOwns(child));
}

/** A stem already claimed by a module, its declaration, an extensionless file or a directory. */
const MODULE_EXTENSION = /(?:\.d)?\.(?:[cm]?[jt]s|[jt]sx|json|node|wasm)$/u;

function entriesAt(directory: string): readonly Dirent[] {
  try {
    return readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      (error.code === 'ENOENT' || error.code === 'ENOTDIR')
    )
      return [];
    throw error;
  }
}

/** Check only candidate names, reading each output directory's listing once. */
export function viewFiles(outDir: string, stems: readonly string[]): ViewFiles {
  const files: Record<string, boolean> = {};
  const directories = new Map<string, Map<string, string>>();
  for (const stem of stems) {
    const directory = path.dirname(stem);
    const names = directories.get(directory) ?? new Map<string, string>();
    names.set(path.basename(stem).toLowerCase(), stem);
    directories.set(directory, names);
    files[stem] = false;
  }
  for (const [directory, names] of directories) {
    const entries = entriesAt(path.join(outDir, directory));
    for (const entry of entries) {
      const name = entry.name.toLowerCase().replace(MODULE_EXTENSION, '');
      const stem = names.get(name);
      if (stem !== undefined && applicationOwns(entry)) files[stem] = true;
    }
  }
  return files;
}

/** Keep the admission inputs with this output map for the adapter's build cache. */
export function rememberViewFiles(
  outputs: Map<string, string>,
  files: ViewFiles,
): Map<string, string> {
  CHECKED.set(outputs, files);
  return outputs;
}

export function viewFilesOf(outputs: ReadonlyMap<string, string>): ViewFiles {
  return CHECKED.get(outputs) ?? {};
}

export function isViewFiles(value: unknown): value is ViewFiles {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(([stem, occupied]) => {
      return (
        (stem.endsWith('.view') || stem.endsWith('.projected')) &&
        !path.isAbsolute(stem) &&
        !path.normalize(stem).split(path.sep).includes('..') &&
        typeof occupied === 'boolean'
      );
    })
  );
}

export function viewFilesHold(outDir: string, checked: ViewFiles): boolean {
  const current = viewFiles(outDir, Object.keys(checked));
  return Object.entries(checked).every(([stem, occupied]) => current[stem] === occupied);
}
