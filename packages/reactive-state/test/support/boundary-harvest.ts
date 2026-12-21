import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect } from 'vitest';

import type { Compiled } from '../../src/compiler/index.ts';

/**
 * What a suite compiled, gathered for the corpus of `compiler-boundaries-corpus.test.ts` where
 * `REACTIVE_BOUNDARY_CORPUS` names a directory: of each compile of an application a suite wrote
 * components into, each component it wrote, with the suite's name, the test's, the other files the
 * suite wrote, and whether the compile refused something or wrote the component a client — one line
 * of JSON each, in a file of the suite's own (`<suite>.jsonl`). Which of them the corpus takes is the
 * corpus's to choose (`boundary-corpus.ts`).
 */

/** The variable that names the directory a run gathers into. */
export const HARVEST = 'REACTIVE_BOUNDARY_CORPUS';

/** The suffix of a component's source. */
const COMPONENT = '.reactive.tsx';

/** One component a suite compiled, as the harvest writes it. */
export interface Harvested {
  readonly suite: string;
  readonly test: string;
  /** Where the suite wrote it, a path in the application's sources. */
  readonly file: string;
  readonly source: string;
  /** The other files the suite wrote into the application, by their paths in its sources. */
  readonly others: readonly string[];
  readonly refused: boolean;
  /** Whether the compile wrote the component a client module. */
  readonly client: boolean;
}

/** The suite under way, by its file's name, and the test, as vitest names them. */
function running(): { readonly suite: string; readonly test: string } {
  const { currentTestName = '(before the tests)', testPath = 'unknown' } = expect.getState();
  const suite = path
    .basename(testPath)
    .replace(/\.test\.tsx?$/u, '')
    .replace(/^compiler-/u, '');
  return { suite, test: currentTestName };
}

/**
 * Gathers into `directory` what the compile `compiled` of an application wrote at `out` made of
 * the components `files` wrote into it, by their paths in its sources.
 */
export function harvest(
  directory: string,
  files: Readonly<Record<string, string>>,
  { compiled, out }: { readonly compiled: Compiled; readonly out: string },
): void {
  const { suite, test } = running();
  const written = Object.keys(files);
  const lines = written.flatMap((file) => {
    if (!file.endsWith(COMPONENT)) return [];
    const id = file.slice(0, -COMPONENT.length);
    const harvested: Harvested = {
      client: compiled.outputs.has(path.join(out, `${id}.client.tsx`)),
      file,
      others: written.filter((other) => other !== file),
      refused: compiled.refusals.length > 0,
      source: files[file] ?? '',
      suite,
      test,
    };
    return [`${JSON.stringify(harvested)}\n`];
  });
  if (lines.length === 0) return;
  mkdirSync(directory, { recursive: true });
  appendFileSync(path.join(directory, `${suite}.jsonl`), lines.join(''));
}
