import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import type { AuthorityOptions } from '../authority/start.ts';
import type { OperationModule } from '../program.ts';

/**
 * What the authority's process is told as it starts (`authority.ts`), by its arguments and its
 * environment:
 *
 *   node authority.ts <outDir> <srcDir> [--state-dir <dir> | --memory] [--no-share-views]
 *     [--no-share-children] [--no-shell-views] [--test-mode] [--operations <id>=<file>]…
 *
 * `reactive dev` names the directory the compile wrote and the components' own, and nothing else:
 * the authority keeps its database in `.data/authority` then. The options are what a process that
 * starts an authority for a build or a check says of it, as data, since
 * nothing that process holds reaches this one: `--state-dir`, where the authority keeps its
 * database, or `--memory`, that it keeps it in memory, gone with the process; `--no-share-views`,
 * that no route's view is shared among visitors (`shareViews`); `--no-share-children`, that no
 * component is rendered once for every viewer — the compile's judgement of each program taken back
 * (`ComponentProgram.shareable`), as of an application none of whose components it judged alike,
 * nothing of the authority's switched; `--no-shell-views`, that no route's visitors are answered
 * with its shell — the compile's judgement of each route taken back likewise (`shell`), each page
 * rendered for its request; `--test-mode`, the authority's test mode (`testMode`), which
 * nothing served is started in; and `--operations`, once for each, a module of server operations
 * the authority runs beside the application's, by the id it runs it under and its file. The
 * internal token and the port are the environment's, `REACTIVE_ENGINE_TOKEN` and
 * `REACTIVE_ENGINE_PORT` — a decimal from 0 (any free port) to 65535, none else — as the
 * application's server reads them.
 */

/** Where the authority keeps its database unless it is told: what `reactive dev` keeps. */
const STATE_DIR = '.data/authority';

/** The highest port there is. */
const MAX_PORT = 65_535;

const USAGE =
  'usage: authority.ts <outDir> <srcDir> [--state-dir <dir> | --memory] [--no-share-views] [--no-share-children] [--no-shell-views] [--test-mode] [--operations <id>=<file>]…';

/** A module of server operations beside the application's: the id it is run under, and its file. */
interface OperationsFile {
  readonly id: string;
  readonly file: string;
}

/** What the process starts its authority with. */
interface AuthorityStart {
  /** The directory the compile wrote, whose `authority.mts` is its registry. */
  readonly outDir: string;
  /** The components' directory, whose `seed.ts` writes the application's first records. */
  readonly srcDir: string;
  readonly token: string;
  readonly port: number;
  /** Where the authority keeps its database: in memory where this names none. */
  readonly stateDir: string | undefined;
  /** Whether a route's view is shared among visitors: unless `--no-share-views`. */
  readonly shareViews: boolean;
  /**
   * Whether a component the compile judged alike for every viewer is rendered once for all of
   * them: unless `--no-share-children`.
   */
  readonly shareChildren: boolean;
  /** Whether a shell route's visitors are answered with its shell: unless `--no-shell-views`. */
  readonly shellViews: boolean;
  readonly testMode: boolean;
  readonly operations: readonly OperationsFile[];
}

/** What the arguments ask that the process does not take: why, and what it takes. */
function refused(why: string): Error {
  return new Error(`${why}\n${USAGE}`);
}

/** Each module `--operations` names, its file from the process's directory: none named twice. */
function operationsOf(given: readonly string[]): readonly OperationsFile[] {
  const files = new Map<string, string>();
  for (const each of given) {
    const at = each.indexOf('=');
    const id = each.slice(0, Math.max(at, 0));
    const file = each.slice(at + 1);
    if (id === '' || file === '') {
      throw refused(`--operations takes <id>=<file>, not \`${each}\`.`);
    }
    if (files.has(id)) {
      throw refused(`--operations names \`${id}\` twice.`);
    }
    files.set(id, path.resolve(file));
  }
  return [...files].map(([id, file]) => ({ file, id }));
}

/** Where the authority keeps its database, as the arguments say: none for memory. */
function stateDirOf(given: string | undefined, memory: boolean): string | undefined {
  if (memory) {
    if (given !== undefined) {
      throw refused('--state-dir and --memory are given together: the database is kept in one.');
    }
    return undefined;
  }
  if (given === '') {
    throw refused('--state-dir names no directory.');
  }
  return given ?? STATE_DIR;
}

/**
 * The port the environment gives: a decimal from 0 to 65535, as `listen` takes one. Anything else
 * — none, an empty value, `1e2`, `4011.5`, `65536` — would be read as another port, or fail only
 * where the authority listens, and is refused here, by the variable's name.
 */
function portOf(given: string | undefined): number {
  const port = Number(given);
  if (given === undefined || !/^\d+$/u.test(given) || port > MAX_PORT) {
    throw refused('REACTIVE_ENGINE_PORT must be a decimal port from 0 to 65535.');
  }
  return port;
}

/**
 * What `argv` and `env` start the authority with. Anything they say that the process does not take
 * is refused, with what it takes: an option it does not know is none it may pass over.
 */
export function startOf(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): AuthorityStart {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      args: [...argv],
      options: {
        memory: { type: 'boolean' },
        'no-share-children': { type: 'boolean' },
        'no-share-views': { type: 'boolean' },
        'no-shell-views': { type: 'boolean' },
        operations: { multiple: true, type: 'string' },
        'state-dir': { type: 'string' },
        'test-mode': { type: 'boolean' },
      },
    });
  } catch (error) {
    throw refused(error instanceof Error ? error.message : String(error));
  }
  const { positionals, values } = parsed;
  const [outDir, srcDir, ...more] = positionals;
  if (outDir === undefined || srcDir === undefined || more.length > 0) {
    throw refused('The directory the compile wrote and the components’ are both required.');
  }
  const token = env['REACTIVE_ENGINE_TOKEN'];
  if (token === undefined || token === '') {
    throw new Error('REACTIVE_ENGINE_TOKEN is required.');
  }
  const port = portOf(env['REACTIVE_ENGINE_PORT']);
  return {
    operations: operationsOf(values.operations ?? []),
    outDir,
    port,
    shareChildren: values['no-share-children'] !== true,
    shareViews: values['no-share-views'] !== true,
    shellViews: values['no-shell-views'] !== true,
    srcDir,
    stateDir: stateDirOf(values['state-dir'], values.memory === true),
    testMode: values['test-mode'] === true,
    token,
  };
}

/** A route as a compile registered it. */
type Registered = NonNullable<AuthorityOptions['routes']>[number];

/** `route` as the compile registered it but for its shell, where it is a shell route's. */
function unshelled(route: Registered): Registered {
  const plain = { ...route };
  Reflect.deleteProperty(plain, 'shell');
  return plain;
}

/**
 * The application's operations with the modules of `files` beside them, each loaded of its file:
 * what the authority is started with in their place, or nothing where `files` names none. A module
 * under an id the application's registry holds is refused, as it would run in the place of the
 * application's own.
 */
async function operationsBeside(
  application: Readonly<Record<string, OperationModule>> | undefined,
  files: readonly OperationsFile[],
): Promise<{ readonly operations?: Readonly<Record<string, OperationModule>> }> {
  if (files.length === 0) {
    return {};
  }
  const modules: [string, OperationModule][] = Object.entries(application ?? {});
  const own = new Set(modules.map(([id]) => id));
  for (const { file, id } of files) {
    if (own.has(id)) {
      throw new Error(
        `--operations names \`${id}\`, a module of the application's own: it takes another id.`,
      );
    }
    modules.push([id, (await import(pathToFileURL(file).href)) as OperationModule]);
  }
  // Defined, not assigned: a module may be named `__proto__`, which assigning would not keep.
  return { operations: Object.fromEntries(modules) };
}

/**
 * What the authority is started with: what the compile registered (`application`, its
 * `authority.mts`), as `start` says. Of `reactive dev`'s start, the registry as it is, the port,
 * the token and the directory of the authority's database, and nothing else.
 */
export async function optionsOf(
  application: AuthorityOptions,
  start: AuthorityStart,
): Promise<AuthorityOptions> {
  return {
    ...application,
    ...(await operationsBeside(application.operations, start.operations)),
    port: start.port,
    token: start.token,
    ...(start.stateDir !== undefined && { stateDir: start.stateDir }),
    ...(!start.shareChildren && {
      programs: application.programs.map((program) => ({ ...program, shareable: false })),
    }),
    ...(!start.shareViews && { shareViews: false }),
    ...(!start.shellViews && { routes: application.routes?.map((route) => unshelled(route)) }),
    ...(start.testMode && { testMode: true }),
  };
}
