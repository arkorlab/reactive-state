import { isBuiltin } from 'node:module';

import type { ModuleKind } from './modules.ts';

/** What the specifier of a module of no file of the application's says it is: a library, the platform's. */

/** The module exporting the component state intrinsic. */
export const FRAMEWORK_REACT = 'framework/react';

/** The framework's own modules, whose reads the authority tracks: no library of the application's. */
const FRAMEWORK = /^(?:@arkorlab\/reactive-state(?:\/|$)|framework\/)/u;

/** Whether `specifier` names a module of the framework's own. */
export function isFramework(specifier: string): boolean {
  return FRAMEWORK.test(specifier);
}

/** Whether `specifier`, a module of no file of the application's of `kind`, is a library. */
export function isLibrary(specifier: string, kind: ModuleKind): boolean {
  return kind === 'package' && !FRAMEWORK.test(specifier);
}

/** A specifier of a scheme, a platform's own: `node:os`, `cloudflare:workers`. */
const SCHEMED = /^[a-z][\d+.a-z-]*:/iu;

/**
 * Whether `specifier`, a module of no file of the application's, is the platform's own, of no
 * package: a built-in of Node's, bare or prefixed, as Node's own list has it (`isBuiltin`:
 * `crypto`, `node:os`, `perf_hooks`), or a module of another scheme the compile cannot read
 * (`cloudflare:workers`). What it answers is an input nothing tracks, as `Date`'s and `fetch`'s are
 * — the clock, randomness, the host, its files, its environment — whatever of it the code reads.
 */
export function isPlatformModule(specifier: string): boolean {
  return isBuiltin(specifier) || SCHEMED.test(specifier);
}
