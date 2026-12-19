import path from 'node:path';

import { isWithin } from '../next/input-roots.ts';

/**
 * What a bundler's plugin of a build that runs no authority leaves out of the walk of what the
 * compile reads (`skip` of `compileNoAuthorityProject`), of the directories its bundler writes into.
 */

/**
 * Each directory, from the application's root `root`, that the compile leaves out of what it reads
 * of the bundler's output directories `outputs`: the directory directly in the root that each is
 * under, so that the environments of one framework, or its compilers — each told of its own output
 * alone — leave out the same, and one's compile is the compile another's skips; but the output's
 * own where that directory holds what the compile reads (`sources`), and none of an output outside
 * the root, or of the root itself.
 */
export function outputsToSkip(
  root: string,
  outputs: readonly string[],
  sources: readonly string[],
): readonly string[] {
  const skipped = new Set<string>();
  for (const output of outputs) {
    const relative = path.relative(root, path.resolve(root, output));
    if (relative === '' || !isWithin(root, path.resolve(root, output))) continue;
    const [top = relative] = relative.split(path.sep, 1);
    const holds = sources.some((source) => isWithin(path.join(root, top), source));
    skipped.add(holds ? relative : top);
  }
  return [...skipped].toSorted((left, right) => left.localeCompare(right));
}
