/** Whether the resolved Next.js build options preserve the browser imports used by a projected hook. */

import { isDeepStrictEqual } from 'node:util';

import type { NextConfig } from 'next';

import { type LoaderOptions, REACTIVE_SOURCES, reactiveRule } from './config.ts';

export function ordinaryBrowserBuild(
  config: NextConfig,
  loader: LoaderOptions | undefined,
): boolean {
  const { turbopack } = config;
  if (
    turbopack?.resolveExtensions !== undefined ||
    Object.keys(turbopack?.resolveAlias ?? {}).length > 0 ||
    (config.experimental?.swcPlugins?.length ?? 0) > 0
  )
    return false;
  // Next injects these two standard package transforms into its completed config.
  if (
    Object.keys(config.modularizeImports ?? {}).some(
      (name) => name !== 'lodash' && name !== '@mui/icons-material',
    )
  )
    return false;
  return Object.entries(turbopack?.rules ?? {}).every(([pattern, rule]) => {
    return (
      pattern === REACTIVE_SOURCES &&
      loader !== undefined &&
      isDeepStrictEqual(rule, reactiveRule(loader))
    );
  });
}
