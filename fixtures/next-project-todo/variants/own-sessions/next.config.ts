import { withReactiveState } from '@arkorlab/reactive-state/next/config';

/**
 * The project fixture as an application that signs its people in itself (`src/own-session.ts`),
 * whose roots a link's prefetch carries are kept in the deployment's cache too, by the reader's
 * session: the authority keeps each person's view of such a root, tells their open streams when it
 * changed, and the page then calls the compile's `forget`.
 *
 * The prefetch lifetime is the least a prefetch carries a render by, but for its `revalidate`: three
 * seconds, so that a read a few seconds after the last misses the Function's copy and reaches the
 * authority.
 */
export default withReactiveState(
  { cacheComponents: true, partialPrefetching: true },
  {
    prefetch: '30/3/300',
    prefetchCache: 'remote',
    session: '@/own-session#session',
  },
);
