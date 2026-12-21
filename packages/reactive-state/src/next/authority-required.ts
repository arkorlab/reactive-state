import type { HostInput } from '../compiler/host-input.ts';

/**
 * Which applications the host that builds and runs the authority beside Next.js — `reactive dev`,
 * through the compile of a build of the authority (`compileProject`) — takes: none whose config says
 * it runs no authority (`authority: false`), which Next.js renders alone of what the adapter, or the
 * compiler's CLI, compiles (`--no-authority`). The adapter takes one, and builds nothing of the
 * authority's of it (`./no-authority-adapter.ts`).
 */

/**
 * Refuses the options of an application that runs no authority (`authority: false`): `reactive dev`,
 * which reads them, builds and runs the authority beside Next.js.
 */
export function refuseNoAuthority(options: Pick<HostInput, 'authority'>): void {
  if (options.authority === false) {
    throw new Error(
      "The application's config says `authority: false`, and `reactive dev` builds and runs the authority beside Next.js. Run `next dev` and `next build` themselves, through the adapter, which compiles it, or after the compiler's CLI with `--no-authority`.",
    );
  }
}
