import { withReactiveState } from '@arkorlab/reactive-state/next/config';
import type { NextConfig } from 'next';

/**
 * An application whose tables the reactive-state authority follows. Cache Components gives `/` and
 * `/todos` a static shell each, with the session's part resumed into it. `/public` is a route
 * every visitor shares: the authority renders its root once, with no session, and again when the
 * counter it shows has changed, and a build through the adapter lets its page block.
 * `/public/streamed` is the same of a page that holds its root inside a `<Suspense>`: shared all
 * the same, and of a prerendered shell.
 * `withReactiveState` wires the `.reactive` components under `reactive/`: a page imports the
 * source, and what the compile wrote is served in its place.
 *
 * `@arkorlab/reactive-state` is published as its TypeScript sources, which the build compiles.
 */
const nextConfig: NextConfig = withReactiveState(
  {
    cacheComponents: true,
    partialPrefetching: true,
    poweredByHeader: false,
    transpilePackages: ['@arkorlab/reactive-state'],
    typescript: { tsconfigPath: './tsconfig.json' },
  },
  { src: 'reactive' },
);

export default nextConfig;
