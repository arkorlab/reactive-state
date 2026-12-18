import type { SourceFile } from 'typescript/ast';

import { databaseClients, databaseExports } from './database-exports.ts';
import { clientNames, type DatabaseExport, databaseNames } from './database-handle.ts';
import { isBuilt } from './drizzle-built.ts';
import type { Modules } from './modules.ts';
import type { SharingContext, SharingSession } from './readings.ts';

/**
 * The application's database and what a builder of Drizzle's made, as a judgement's session asks
 * them (`SharingSession`), of each file's own syntax: the export the compile names, with every
 * export of its module that is the database (`databaseExports`) and those of them that are its
 * Drizzle (`databaseClients`); the names each file imports the database by, and its Drizzle
 * (`databaseNames`, `clientNames`), each read once of a file; what a builder made, a constant of a
 * call of one through the modules that export it again (`isBuilt`), each read once of a name; and
 * whether the database's module, or a module the authority evaluates of it, imports a builder. None
 * of them follows a call.
 */

/** What the rules answer, of the questions a session asks. */
type DatabaseAnswers = Pick<
  SharingSession,
  'built' | 'clientsOf' | 'database' | 'databaseBuilds' | 'handlesOf'
>;

/**
 * The names `sourceFile` holds the database by, as `read` reads them of it and the specifiers it
 * resolves as the compile does, read once (`names`): none where the compile names no database.
 */
function namesOf(
  modules: Modules,
  database: DatabaseExport | undefined,
  read: typeof databaseNames,
): (sourceFile: SourceFile) => ReadonlySet<string> {
  const names = new WeakMap<SourceFile, ReadonlySet<string>>();
  return (sourceFile) => {
    let known = names.get(sourceFile);
    if (known === undefined) {
      known =
        database === undefined
          ? new Set<string>()
          : read(sourceFile, database, (specifier) =>
              modules.resolve(specifier, sourceFile.fileName),
            );
      names.set(sourceFile, known);
    }
    return known;
  };
}

/**
 * The application's database and what a builder made, of `modules`, as `context` says of the
 * application: the database it names, what the authority evaluates of a module, and which modules
 * import a builder themselves.
 */
export function closedDatabase(
  modules: Modules,
  context: Pick<SharingContext, 'builds' | 'evaluated' | 'named'>,
): DatabaseAnswers {
  const { named } = context;
  let database: DatabaseExport | undefined;
  if (named !== undefined) {
    const { sourceFile } = modules.parse(named.file, false);
    database = {
      ...named,
      clients: databaseClients(sourceFile, named.name),
      exports: databaseExports(sourceFile, named.name),
    };
  }
  const made = new Map<string, boolean>();
  let builds: boolean | undefined;
  return {
    built: (file, name, member) => {
      const key = member === undefined ? `${file}\0${name}` : `${file}\0${name}\0${member}`;
      let known = made.get(key);
      if (known === undefined) {
        known = isBuilt(file, name, modules, member);
        made.set(key, known);
      }
      return known;
    },
    clientsOf: namesOf(modules, database, clientNames),
    database,
    databaseBuilds: () => {
      builds ??=
        database !== undefined &&
        [...context.evaluated([database.file])].some((each) => context.builds(each));
      return builds;
    },
    handlesOf: namesOf(modules, database, databaseNames),
  };
}
