import path from 'node:path';

import type { DatabaseExport } from './database-handle.ts';
import { namedOf } from './emit-host.ts';
import { ReactiveCompileError } from './errors.ts';
import type { Modules } from './modules.ts';

/**
 * What the compile makes of the database it is told of (`--database`, the `database` option of
 * `withReactiveState`), or of the default, `@/db#db`: the module and the export it names; the
 * application's module of it, which the build's id reads; whether the registry imports it; and why
 * it is refused. An application of no database module runs of no tables: the default may name
 * none. A database the compile is told of is imported as it is named, as the authority resolves it
 * as the registry loads — through the application's aliases, or as Node does, a package's — which
 * the compile does not tell apart; one that names nothing fails there, as it did.
 */

const DEFAULT_DATABASE = '@/db#db';

export interface DatabaseOption {
  /** The module and the export it names; none where it names no export of one. */
  readonly named: { readonly specifier: string; readonly name: string } | undefined;
  /** Its module of the application's, resolved from the registry: none of a package's, or of none. */
  readonly exported: DatabaseExport | undefined;
  /** Whether the registry imports it: of the application's module, or the one it was told of. */
  readonly imported: boolean;
  /** Why it is refused, where it is. */
  readonly refusal: ReactiveCompileError | undefined;
}

/** Why the database the compile was told of (`given`) is refused: it names no export of a module. */
function refusalOf(given = ''): ReactiveCompileError {
  return new ReactiveCompileError(
    `\`${given}\` names no database: it is \`<specifier>#<export>\`, as \`@/db#db\`.`,
    { fileName: '--database', position: { character: 0, line: 0 } },
  );
}

/** What the compile makes of `given`, of the application's `modules`, of a registry in `outDir`. */
export function databaseOption(
  given: string | undefined,
  modules: Modules,
  outDir: string,
): DatabaseOption {
  const named = namedOf(given ?? DEFAULT_DATABASE);
  const file =
    named === undefined
      ? undefined
      : modules.resolve(named.specifier, path.join(outDir, 'authority.mts'));
  const exported =
    named === undefined || file === undefined ? undefined : { file, name: named.name };
  return {
    exported,
    imported: exported !== undefined || given !== undefined,
    named,
    refusal: named === undefined ? refusalOf(given) : undefined,
  };
}
