import { type Dirent, readdirSync } from 'node:fs';

import { byCodeUnits } from './splice.ts';
import { applicationOwns } from './view-files.ts';

/** What the host tells the compile, as the compile's options carry it. */
export interface HostInput {
  /** The module and the export its own sessions are read by (`--session`), where it has one. */
  readonly session?: string;
  /** The module and the export that applies a session change an operation asks for. */
  readonly sessionChange?: string;
  /** The module and the export that prepares an operation on the application's server. */
  readonly prepareOperation?: string;
  /** The private cache its roots render inside for a link's prefetch (`--prefetch`), where said. */
  readonly prefetch?: string;
  /** Where those roots are kept, `private` or `remote` (`--prefetch-cache`), where said. */
  readonly prefetchCache?: string;
  /** `false` where it shares nothing (`--no-share`). */
  readonly share?: boolean;
  /**
   * `false` where it runs no authority (`--no-authority`): the application's framework renders the
   * components itself.
   */
  readonly authority?: boolean;
}

/**
 * The options a host was given — by its command line, by its build — as the compile takes them: each
 * one given, and none of those it was not.
 */
export function givenHost(given: {
  readonly database?: string | undefined;
  readonly session?: string | undefined;
  readonly sessionChange?: string | undefined;
  readonly prepareOperation?: string | undefined;
  readonly prefetch?: string | undefined;
  readonly prefetchCache?: string | undefined;
  readonly share?: boolean | undefined;
  readonly authority?: boolean | undefined;
}): HostInput & { readonly database?: string } {
  const { database, prefetch, prefetchCache, prepareOperation, session, sessionChange, share } =
    given;
  return {
    ...(given.authority === false && { authority: false }),
    ...(database !== undefined && { database }),
    ...(session !== undefined && { session }),
    ...(sessionChange !== undefined && { sessionChange }),
    ...(prepareOperation !== undefined && { prepareOperation }),
    ...(prefetch !== undefined && { prefetch }),
    ...(prefetchCache !== undefined && { prefetchCache }),
    ...(share === false && { share: false }),
  };
}

/** The preparations the compile writes, and `.mts`, which TypeScript checks ahead of `.d.mts`. */
const PREPARATION_FILE = /^(operation-preparation(?:\$(?:[2-9]|[1-9]\d+))?)\.(?:d\.mts|mjs|mts)$/u;

/** Which preparation module names already resolve to an output the compile cannot reuse. */
export function blockedPreparationNames(outDir: string): Set<string> {
  let entries: readonly Dirent[] = [];
  try {
    entries = readdirSync(outDir, { withFileTypes: true });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  const blocked = new Set<string>();
  for (const entry of entries) {
    const name = PREPARATION_FILE.exec(entry.name.toLowerCase())?.[1];
    if (name !== undefined && applicationOwns(entry)) blocked.add(name);
  }
  return blocked;
}

/**
 * What a compile's digest reads of the module that loads the preparation hook: the names beside it
 * the compile cannot use, which move the name it takes. Nothing where no hook is named, so that a
 * project that says nothing of it digests as it did before.
 */
export function preparationDigest(options: HostInput, outDir: string): readonly string[] {
  return options.prepareOperation === undefined
    ? []
    : [...blockedPreparationNames(outDir)].toSorted(byCodeUnits);
}
