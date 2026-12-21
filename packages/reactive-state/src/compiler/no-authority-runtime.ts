/** Server and browser entry points shared by the React Server Components bundlers. */

/** The module a root of no authority renders its client part with (`clientPart`, `renderPart`). */
export const NO_AUTHORITY_SERVER = '@arkorlab/reactive-state/no-authority';

/** The client part type and slot reader used by generated clients and views. */
export const NO_AUTHORITY_CLIENT = '@arkorlab/reactive-state/no-authority/client';

/**
 * What a root of such a build renders its clients through, which a framework's build checks no
 * alias names otherwise before it says the root may hand them less than whole props.
 */
export const NO_AUTHORITY_RUNTIME: readonly string[] = [
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  NO_AUTHORITY_SERVER,
  NO_AUTHORITY_CLIENT,
];
