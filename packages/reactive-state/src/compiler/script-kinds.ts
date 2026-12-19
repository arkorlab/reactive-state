import path from 'node:path';

type ScriptName = 'TS' | 'TSX' | 'JS' | 'JSX';

/** How a module's file is parsed, by its extension. */
const KINDS: ReadonlyMap<string, ScriptName> = new Map([
  ['.cjs', 'JS'],
  ['.cts', 'TS'],
  ['.js', 'JS'],
  ['.jsx', 'JSX'],
  ['.mjs', 'JS'],
  ['.mts', 'TS'],
  ['.ts', 'TS'],
  ['.tsx', 'TSX'],
]);

/** Whether a file is one the compile can parse: TypeScript or JavaScript, with or without JSX. */
export function isScript(file: string): boolean {
  return KINDS.has(path.extname(file));
}

/** The AST kind for the file, using TSX for an unrecognized extension. */
export function scriptKindName(file: string): ScriptName {
  return KINDS.get(path.extname(file)) ?? 'TSX';
}
