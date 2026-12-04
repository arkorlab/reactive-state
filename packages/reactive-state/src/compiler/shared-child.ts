/**
 * The module of the compile's cached component of the shared children (`'use cache'`), in its
 * output directory, without its extension, `.tsx`: what every root's entry imports, which Next.js
 * builds with Cache Components on alone (`withReactiveState`).
 */
export const SHARED_CHILD = 'shared-child';

/**
 * The module of the compile's cached component of a shell (`'use cache'`), in its output directory,
 * without its extension, `.tsx`: what the root entry of each shell route imports
 * (`ShellRegistration`).
 */
export const SHELL_OUTER = 'shell-outer';

/**
 * The flag of a shared child's program (`shareable`): declared under `local`, a name none of the
 * program's own takes (`ImportPlan.free`), and exported as the flag.
 */
export function shareableFlag(local: string): readonly string[] {
  return local === 'shareable'
    ? ['export const shareable = true;']
    : [`const ${local} = true;`, `export { ${local} as shareable };`];
}
