import path from 'node:path';

import type { DatabaseExport } from './database-handle.ts';
import { type HostOptions, REQUEST_SESSION } from './emit-host.ts';
import type { Modules } from './modules.ts';
import type { OperationModule } from './operations.ts';
import { isScript } from './typescript.ts';

/**
 * The modules a build's outputs import by a name the build was given, whatever of the application's
 * imports them: each module of server operations the authority registers — one named
 * `*.operations.ts` that nothing imports, and one a component imports for a type alone, among them
 * — and the database's module (`--database`), which the registry imports; and the modules the
 * host's options name — its session source (`--session`), its applier of a session change
 * (`--session-change`) and its preparation of an operation (`--prepare-operation`) — which
 * `<out>/request-session.ts` exports again. Each runs as the application does, so each is a file
 * the application runs (`filesRun`): what a function of one writes into what a route reads, one
 * request leaves there for another's document.
 */

/** What a build's registered modules are named by. */
export interface Registering {
  /** The modules of server operations the authority registers (`operationModules`). */
  readonly operations: readonly OperationModule[];
  /** The application's database, where the compile resolved the module it names. */
  readonly database: DatabaseExport | undefined;
  /** What the host told the compile: the modules its options name. */
  readonly host: Pick<HostOptions, 'prepareOperation' | 'session' | 'sessionChange'>;
  /** The source directory as the compile reads it, which a module of operations is named in. */
  readonly srcDir: string;
  /** The output directory, as the compile writes into it. */
  readonly outDir: string;
  readonly modules: Modules;
}

/**
 * The file of each registered module (above), each once: a module of the host's resolved from the
 * output that exports it again, as the database's is from the registry (`resolvedDatabase`). None
 * where a name resolves to no script of the application's: a package's, a document, a file that is
 * not there.
 */
export function registeredRoots(registering: Registering): readonly string[] {
  const { database, host, modules, operations, outDir, srcDir } = registering;
  const exporter = path.join(outDir, `${REQUEST_SESSION}.ts`);
  const hosted = [host.session, host.sessionChange, host.prepareOperation].flatMap((named) => {
    const file = named === undefined ? undefined : modules.resolve(named.specifier, exporter);
    return file === undefined ? [] : [file];
  });
  const files = [
    ...operations.map((operation) => path.resolve(srcDir, operation.fileName)),
    ...(database === undefined ? [] : [database.file]),
    ...hosted,
  ];
  return [...new Set(files)].filter((file) => isScript(file));
}
