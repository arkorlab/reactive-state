import type { SourceFile } from 'typescript/ast';

import type { Modules } from './modules.ts';

/** The module resolution used to parse a source file, isolated to that compile. */
const SOURCES = new WeakMap<SourceFile, Modules>();

export function rememberSourceModules(sourceFile: SourceFile, modules: Modules): void {
  SOURCES.set(sourceFile, modules);
}

export function modulesForSource(sourceFile: SourceFile): Modules | undefined {
  return SOURCES.get(sourceFile);
}
