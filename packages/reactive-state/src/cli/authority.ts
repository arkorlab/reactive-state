import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { registerPaths, startAuthority } from '../authority/index.ts';
import type { Authority, AuthorityOptions } from '../authority/start.ts';
import { link } from './authority-link.ts';
import { optionsOf, startOf } from './authority-start.ts';
import { prepare } from './prepare.ts';
import { STOP_MS } from './supervisor.ts';

/**
 * The authority in a process of its own, in the application's root: what the compile wrote in the
 * directory it is given, the application's migrations and first records, then the authority.
 * `dev.ts` runs it for `reactive dev`, and runs it again once the components or the modules they
 * import change. A process that starts a stack or a build around the authority runs it for each,
 * with what it says beside (`authority-start.ts`), and tells it of the stack's site once that has
 * started (`authority-link.ts`). Each start is a process, so a database that serves one authority
 * (`reactiveDb`) is opened anew with each.
 */

const start = startOf(process.argv.slice(2), process.env);

/**
 * What a signal asks of the process, from the first: left to its default, one that came as the
 * application's database opened would end the process with PGlite's directory open.
 */
const running: { authority?: Authority; stopping?: Promise<void> } = {};

/**
 * Closes the authority, which keeps PGlite's directory whole, and ends the process: what a lost
 * link or the application's own modules still hold would keep it, and a restart behind it.
 */
async function stop(authority: Authority): Promise<void> {
  try {
    await authority.close();
  } catch (error) {
    process.stderr.write(`Stopping failed: ${String(error)}\n`);
    process.exitCode = 1;
  }
  // eslint-disable-next-line unicorn/no-process-exit
  process.exit();
}

/**
 * Stops the authority, or has it stop as it starts, within `STOP_MS`: a start a database never
 * answers would hold the process through any signal.
 */
function asked(): void {
  if (running.stopping !== undefined) return;
  setTimeout(() => {
    // eslint-disable-next-line unicorn/no-process-exit
    process.exit(1);
  }, STOP_MS);
  running.stopping = running.authority === undefined ? Promise.resolve() : stop(running.authority);
}

process.on('SIGINT', asked);
process.on('SIGTERM', asked);
// The end of a process that held a channel to this one, which may send no signal as it goes:
// nothing would stop the authority after it.
process.on('disconnect', asked);

registerPaths(path.resolve('tsconfig.json'));
const compiled = pathToFileURL(path.join(start.outDir, 'authority.mts')).href;
const application = (await import(compiled)) as AuthorityOptions;
await prepare(application.database, process.cwd(), start.srcDir);
// The operations beside the application's are loaded after the migrations, as the seed's module
// is: a module may read what they made as it loads.
const authority = await startAuthority(await optionsOf(application, start));
process.stdout.write(`authority ${authority.url}\n`);
if (running.stopping === undefined) {
  running.authority = authority;
  link(authority);
} else {
  await stop(authority);
}
