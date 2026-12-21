/** Which source files can consume a hook and whether a symbolic link could hide another consumer. */

import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { isScript } from './script-kinds.ts';

function linkedDirectory(file: string): boolean {
  try {
    return statSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    return true;
  }
}

export function linkedHookSources(
  srcDir: string,
  outDir: string,
  onSource?: (file: string) => void,
): boolean {
  function visit(directory: string): boolean {
    return readdirSync(directory, { withFileTypes: true }).some((entry) => {
      const file = path.join(directory, entry.name);
      if (
        file === outDir ||
        entry.name.startsWith('.') ||
        entry.name === 'node_modules' ||
        entry.name === '__mocks__'
      )
        return false;
      const script = isScript(file) && !/\.d\.[cm]?ts$/u.test(file);
      if (entry.isSymbolicLink()) return script || linkedDirectory(file);
      if (entry.isDirectory()) return visit(file);
      if (script) onSource?.(file);
      return false;
    });
  }
  return visit(srcDir);
}
