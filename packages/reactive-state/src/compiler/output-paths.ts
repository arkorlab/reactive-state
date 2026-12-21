import path from 'node:path';

/** Extensions a generated import may omit. Imports of authority programs and guards include .mts. */
const OMITTED_EXTENSION = /\.(?:m?js|[jt]sx|ts)$/u;

/** The extensionless path that resolves to this output, folded for case-insensitive file systems. */
export function stemOf(file: string): string | undefined {
  return OMITTED_EXTENSION.test(file)
    ? file.replace(OMITTED_EXTENSION, '').toLowerCase()
    : undefined;
}

/** Files, import names and directories needed by the ordinary outputs take precedence over optional views. */
export function occupiedPaths(files: Iterable<string>, outDir: string): ReadonlySet<string> {
  const occupied = new Set<string>();
  const prefix = `${outDir.toLowerCase()}${path.sep}`;
  for (const file of files) {
    const name = file.toLowerCase();
    occupied.add(name);
    const stem = stemOf(name);
    if (stem !== undefined) occupied.add(stem);
    for (let dir = path.dirname(name); dir.startsWith(prefix); dir = path.dirname(dir)) {
      if (occupied.has(dir)) break;
      occupied.add(dir);
    }
  }
  return occupied;
}
