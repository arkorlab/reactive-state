import path from 'node:path';

import type { OperationModule } from './operations.ts';
import { isScript } from './typescript.ts';

/**
 * The modules a build's outputs import by a name the build was given, whatever of the application's
 * imports them: each module of server operations the authority registers — one named
 * `*.operations.ts` that nothing imports, and one a component imports for a type alone, among them.
 * Each runs as the application does, so each is a file the application runs (`filesRun`): what a
 * function of one writes into what a route or a shared child reads, one request leaves there for
 * another's document.
 */

/** What a build's registered modules are named by. */
export interface Registering {
  /** The modules of server operations the authority registers (`operationModules`). */
  readonly operations: readonly OperationModule[];
  /** The source directory as the compile reads it, which a module of operations is named in. */
  readonly srcDir: string;
}

/** The file of each registered module (above), each once. */
export function registeredRoots(registering: Registering): readonly string[] {
  const { operations, srcDir } = registering;
  const files = operations.map((operation) => path.resolve(srcDir, operation.fileName));
  return [...new Set(files)].filter((file) => isScript(file));
}
