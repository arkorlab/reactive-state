import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { CompileFailureError } from '../next/compile-failure.ts';
import { foundAppDir } from '../no-authority/app-dir.ts';
import { givenHost } from './host.ts';
import { type Compiled, compileApp, writeOutputs } from './index.ts';
import { standaloneJsxConfig } from './project-jsx.ts';
import { requestRouteLines } from './request-routes.ts';

/**
 * Compiles an application's `.reactive.tsx` components:
 *
 *   node src/compiler/cli.ts <srcDir> --out <dir> --app <appDir> [--database <specifier>#<export>]
 *     [--session <specifier>#<export>] [--session-change <specifier>#<export>]
 *     [--prepare-operation <specifier>#<export>]
 *     [--prefetch <profile>|<stale>/<revalidate>/<expire>] [--prefetch-cache <private|remote>]
 *     [--no-share] [--check]
 *   node src/compiler/cli.ts <srcDir> --out <dir> [--app <appDir>] --no-authority [--check]
 *
 * compiles every component under `<srcDir>` first, in memory, with the custom hooks, the
 * `'use server'` modules and the shared modules it reaches — and each `'use server'` module there
 * named `*.operations.ts`, which nothing need import — and reports each refusal; only when it
 * refuses nothing does it write the build into `<dir>`, and the route into `<appDir>`, and say which
 * of the routes it registers the server renders for each request, and why (`requestRouteLines`) — or, with
 * `--check`, write nothing and exit 1 when any of it is not what a compile would write now.
 * `--session` names how the application reads its own signed-in session, where it signs its users in
 * itself; `--session-change`, how it applies the change of that session a server operation asks for
 * (`changeSession`); `--prepare-operation`, how it prepares an operation on its own server before the
 * authority runs it (`OperationPreparation`); `--prefetch`, the private cache the roots a request alone renders are rendered inside, for
 * a link's prefetch to carry them; `--prefetch-cache remote`, that the deployment's cache keeps them
 * too, by the reader's session; `--no-share`, that nothing is shared — no route's view — and every
 * root renders for its own session; `--no-authority`, that there is no authority: the
 * application's framework renders each component's server part itself, and the authority's
 * options — `--database` and those after it, up to `--prefetch-cache` — are refused. Of such a
 * build, `--app` may be left out where the application has no App Router: where an `app` is there
 * as Next.js finds it — `app` over `src/app` (`foundAppDir`) — of the package the sources are in, of
 * the directory of the configuration the JSX is compiled by, or of the directory the command runs
 * in, the build is refused until it is given, as a build of it reads what only the authority runs
 * there (a route middleware, the route an earlier build of the authority wrote); of none, no `app`
 * directory is read.
 */

const USAGE = [
  'usage: cli.ts <srcDir> --out <dir> --app <appDir> [--database <specifier>#<export>] [--session <specifier>#<export>] [--session-change <specifier>#<export>] [--prepare-operation <specifier>#<export>] [--prefetch <profile>|<stale>/<revalidate>/<expire>] [--prefetch-cache <private|remote>] [--no-share] [--check]',
  '       cli.ts <srcDir> --out <dir> [--app <appDir>] --no-authority [--check]',
].join('\n');
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;

function write(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** A path as the person who ran the command would write it. */
function shown(file: string): string {
  const relative = path.relative(process.cwd(), file);
  return relative.startsWith('..') ? file : relative;
}

interface Run {
  readonly srcDir: string;
  readonly out: string;
  /** The `app` directory: none where `--no-authority` is given without it. */
  readonly app: string | undefined;
  readonly database: string | undefined;
  readonly session: string | undefined;
  readonly sessionChange: string | undefined;
  readonly prepareOperation: string | undefined;
  readonly prefetch: string | undefined;
  readonly prefetchCache: string | undefined;
  /** Whether anything may be shared: not where `--no-share` is given. */
  readonly share: boolean;
  /** Whether the authority renders the components: not where `--no-authority` is given. */
  readonly authority: boolean;
  readonly check: boolean;
}

/** The run the arguments ask for, or why they ask for none. */
type Parsed = { readonly run: Run } | { readonly usage: string };

function argumentsOf(argv: readonly string[]): Parsed {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      args: [...argv],
      options: {
        app: { type: 'string' },
        check: { type: 'boolean' },
        database: { type: 'string' },
        out: { type: 'string' },
        'no-authority': { type: 'boolean' },
        'no-share': { type: 'boolean' },
        prefetch: { type: 'string' },
        'prefetch-cache': { type: 'string' },
        session: { type: 'string' },
        'session-change': { type: 'string' },
        'prepare-operation': { type: 'string' },
      },
    });
  } catch (error) {
    return { usage: `${error instanceof Error ? error.message : String(error)}\n${USAGE}` };
  }
  const { app, check, database, out, prefetch, session } = parsed.values;
  const share = parsed.values['no-share'] !== true;
  const authority = parsed.values['no-authority'] !== true;
  const sessionChange = parsed.values['session-change'];
  const prepareOperation = parsed.values['prepare-operation'];
  const prefetchCache = parsed.values['prefetch-cache'];
  const [srcDir, ...more] = parsed.positionals;
  const appless = app === undefined && authority;
  if (out === undefined || appless || srcDir === undefined || more.length > 0) {
    return { usage: USAGE };
  }
  return {
    run: {
      app,
      authority,
      check: check === true,
      database,
      out,
      prefetch,
      prefetchCache,
      prepareOperation,
      session,
      sessionChange,
      share,
      srcDir,
    },
  };
}

/** The nearest directory up from `start` that holds a `package.json`, if any. */
function packageRoot(start: string): string | undefined {
  for (let here = start; ; here = path.dirname(here)) {
    if (existsSync(path.join(here, 'package.json'))) return here;
    if (path.dirname(here) === here) return undefined;
  }
}

/**
 * Where the application's root may be, of the source directory `srcDir`: the package it is in, as
 * Next.js runs of a package's directory — of a monorepo's package too, whose JSX a configuration
 * above it may compile — the directory of that configuration, and the directory the command runs in,
 * as of a Next.js application compiling the sources of a package beside it. Each is only looked in
 * for an `app`, which refuses the build: none is chosen for it (`unnamedAppDir`).
 */
function rootsOf(srcDir: string): readonly string[] {
  const roots = new Set<string>();
  const found = packageRoot(srcDir);
  if (found !== undefined) roots.add(found);
  const config = standaloneJsxConfig({ srcDir });
  if (existsSync(config)) roots.add(path.dirname(config));
  roots.add(process.cwd());
  return [...roots];
}

/**
 * Of a build that runs no authority given no `--app`, the App Router's `app` its application may
 * have, as Next.js finds it of one of its roots (`foundAppDir`, `rootsOf`): which the build must be
 * given, to refuse what only the authority runs there, and is not chosen for it — which `app` the
 * application serves is the application's to say. None where none is there.
 */
function unnamedAppDir(run: Run): string | undefined {
  if (run.app !== undefined || run.authority) return undefined;
  const srcDir = path.resolve(run.srcDir);
  for (const root of rootsOf(srcDir)) {
    const found = foundAppDir(root, srcDir);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Whether `run` is refused before it compiles, which it says: of an App Router's `app` it was not
 * given (`unnamedAppDir`), or of a root `app` the router would read over `src/app`, of no page.
 */
function refusedUnnamed(run: Run): boolean {
  let unnamed: string | undefined;
  try {
    unnamed = unnamedAppDir(run);
  } catch (error) {
    if (!(error instanceof CompileFailureError)) throw error;
    write(error.message);
    return true;
  }
  if (unnamed === undefined) return false;
  write(
    `--app:1:1: \`${shown(unnamed)}\` is the App Router's \`app\` directory of the application, as Next.js finds it, which a build that runs no authority reads, to refuse what only the authority runs there (a route middleware), and was not given. Give it (\`--app ${shown(unnamed)}\`): of a framework of no App Router too, as only those files are refused there.`,
  );
  return true;
}

/** Says which of the routes `compiled` registers the server renders for each request, and why. */
function sayRoutes({ manifest }: Compiled): void {
  const lines = requestRouteLines(manifest?.routes ?? []);
  for (const line of lines) {
    write(line);
  }
}

function main(argv: readonly string[]): number {
  const parsed = argumentsOf(argv);
  if ('usage' in parsed) {
    write(parsed.usage);
    return EXIT_USAGE;
  }
  const { run } = parsed;
  if (refusedUnnamed(run)) {
    return EXIT_FAILED;
  }
  const compiled = compileApp({
    appDir: run.app,
    outDir: run.out,
    srcDir: run.srcDir,
    ...givenHost(run),
  });
  for (const refusal of compiled.refusals) {
    write(refusal.message);
  }
  if (compiled.refusals.length > 0) {
    return EXIT_FAILED;
  }
  const changed = writeOutputs(compiled.outputs, run.out, { check: run.check }).filter(
    (output) => !output.current,
  );
  for (const output of changed) {
    if (run.check) {
      write(`stale: ${shown(output.path)}`);
    } else {
      write(`${output.leftover ? 'removed' : 'wrote'} ${shown(output.path)}`);
    }
  }
  if (run.check && changed.length > 0) {
    write('compile the components again, and commit what it writes');
    return EXIT_FAILED;
  }
  if (!run.check) {
    sayRoutes(compiled);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
