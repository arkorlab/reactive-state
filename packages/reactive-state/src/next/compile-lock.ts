import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

/**
 * The lock a compile of an application's outputs is run under (`compile-on-build.ts`), by one
 * process at a time: `<out>/.lock`, a directory of one file, named by the lock's own id and naming
 * its holder — its process and its host — made beside it and renamed into place whole, which a
 * rename does only where there is none, or an empty one. Its holder beats its file while it
 * compiles, from a thread of its own; a holder that is gone — a process of this host there is no
 * more, or any unbeaten for `LOCK_STALE_MS` — is one a process left behind as it died, and its file
 * is taken away by its own name, then the directory where nothing is left in it.
 */

/** The lock directory inside the compile's output directory. */
export const LOCK_DIRECTORY = '.lock';
/**
 * How long a lock goes unbeaten before its holder is taken to have died with it: many beats
 * (`LOCK_BEAT_MS`), which a holder makes however long its compile holds its process.
 */
export const LOCK_STALE_MS = 120_000;
/** How often a lock's holder beats it: touches it, for its age to say the holder is alive. */
const LOCK_BEAT_MS = 10_000;
/** How often a process waiting for the lock looks again. */
const LOCK_POLL_MS = 50;

/** The code of a system error; none of anything else. */
function codeOf(error: unknown): string {
  return error instanceof Error && 'code' in error ? String(error.code) : '';
}

/** The holder a lock names, as `lock` writes one: its process, by its id, and its host. */
interface Holder {
  readonly pid: number;
  readonly host: string;
}

/** The holder a lock's text names; none for a text `lock` did not write — an earlier version's. */
function holderOf(text: string): Holder | undefined {
  const [pid = '', host = ''] = text.split(' ', 2);
  const id = Number(pid);
  return host !== '' && Number.isSafeInteger(id) && id > 0 ? { host, pid: id } : undefined;
}

/** Whether the process `pid` of this host is gone: there is none to signal. */
function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return codeOf(error) === 'ESRCH';
  }
}

/**
 * Whether the holder's file at `file` was left by a process that died holding the lock: one of this
 * host whose process is gone, however fresh its file; any unbeaten for `LOCK_STALE_MS` — of a holder
 * of another host, whose process cannot be asked, of one whose process id another took since, or
 * one that never beat it.
 */
function isStale(file: string): boolean {
  try {
    const holder = holderOf(readFileSync(file, 'utf8'));
    if (holder?.host === hostname() && isGone(holder.pid)) {
      return true;
    }
    return Date.now() - statSync(file).mtimeMs > LOCK_STALE_MS;
  } catch {
    // Taken away since it was there: the next attempt may take the lock.
    return false;
  }
}

/**
 * What a rename into the lock's place fails with where something is there: a lock's directory with
 * its holder's file in it, or a file — an earlier version's lock — and, on Windows, any directory.
 */
const HELD_CODES: ReadonlySet<string> = new Set(['EEXIST', 'ENOTDIR', 'ENOTEMPTY', 'EPERM']);

/**
 * Whether the lock at `directory` was taken for `holder`: a directory of its own, holding the
 * holder's file named `id`, renamed into its place whole — where nothing, or an empty directory, is
 * there. Never left behind.
 */
function taken(directory: string, holder: string, id: string): boolean {
  const made = `${directory}-${id}`;
  mkdirSync(made);
  try {
    writeFileSync(path.join(made, id), holder);
    renameSync(made, directory);
    return true;
  } catch (error) {
    if (HELD_CODES.has(codeOf(error))) {
      return false;
    }
    throw error;
  } finally {
    rmSync(made, { force: true, recursive: true });
  }
}

/**
 * The files of the lock at `directory` whose holders left them behind as they died (`isStale`): its
 * holders' files, or the lock itself where it is a file, an earlier version's.
 */
export function abandoned(directory: string): readonly string[] {
  try {
    return readdirSync(directory)
      .map((name) => path.join(directory, name))
      .filter((file) => isStale(file));
  } catch (error) {
    return codeOf(error) === 'ENOTDIR' && isStale(directory) ? [directory] : [];
  }
}

/**
 * Takes away `files` of the lock at `directory` — what `abandoned` found of it — each by its own
 * name, which no other lock's file has: never a lock taken since, however long since they were found.
 * Then the directory, where nothing is left in it. Whether anything was taken away, for the lock to be
 * asked for again at once.
 */
export function reclaim(directory: string, files: readonly string[]): boolean {
  let removed = false;
  for (const file of files) {
    try {
      // A file's name alone: a lock's directory, where the file was an earlier version's lock, is
      // left as it is.
      unlinkSync(file);
      removed = true;
    } catch {
      // Taken away already, or a directory now.
    }
  }
  try {
    rmdirSync(directory);
    return true;
  } catch {
    // Another holder's file in it, or gone.
    return removed;
  }
}

/** Takes the lock at `directory`, waiting while another process holds it: its holder's file. */
export async function lock(
  directory: string,
): Promise<{ readonly file: string; readonly holder: string }> {
  mkdirSync(path.dirname(directory), { recursive: true });
  const id = randomUUID();
  const holder = `${String(process.pid)} ${hostname()} ${id}\n`;
  while (!taken(directory, holder, id)) {
    if (!reclaim(directory, abandoned(directory))) {
      await sleep(LOCK_POLL_MS);
    }
  }
  return { file: path.join(directory, id), holder };
}

/**
 * Lets the lock go whose holder's file is `file`: the file, by its own name — gone already where
 * the lock was taken over as stale — and its directory where nothing else is in it.
 */
export function unlock(file: string): void {
  reclaim(path.dirname(file), [file]);
}

/** A lock's beat, on a thread of its own: its file touched, while it is still its holder's. */
const BEAT = `
const { readFileSync, utimesSync } = require('node:fs');
const { workerData } = require('node:worker_threads');
const { file, holder, everyMs } = workerData;
setInterval(() => {
  try {
    if (readFileSync(file, 'utf8') === holder) {
      const now = new Date();
      utimesSync(file, now, now);
    }
  } catch {}
}, everyMs);
`;

/**
 * Beats the lock at `file` every `everyMs` while `holder` holds it — from a thread of its own, which
 * a compile that holds the process's own for longer than `LOCK_STALE_MS` does not hold — until the
 * function it returns stops it.
 */
export function beating(file: string, holder: string, everyMs = LOCK_BEAT_MS): () => Promise<void> {
  const worker = new Worker(BEAT, { eval: true, workerData: { everyMs, file, holder } });
  worker.unref();
  return async () => {
    await worker.terminate();
  };
}
