import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { defaultReadings } from '../src/compiler/answering-readings.ts';
import { Modules } from '../src/compiler/modules.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';

/**
 * A shared module is asked what makes it answer otherwise of its own code and of every shared module
 * it reaches (`Modules.unsettledOf`): each module's code is read for it once, however many reach it, so
 * that a compile of helpers that import one another takes no time that grows with their square.
 */

/** How many modules there are, and how many places on each imports others. */
const MODULES = 120;
const STEPS = [1, 2, 3, 7, 31];

/** The module at `index`, of a pure function that calls those it imports; the last reads `last`. */
function moduleAt(index: number, last: string): string {
  const imported = STEPS.map((step) => index + step).filter((each) => each < MODULES);
  const called = imported.map((each) => ` + v${String(each)}(a)`).join('');
  const own = index === MODULES - 1 ? last : '1';
  return [
    ...imported.map((each) => `import { v${String(each)} } from './m${String(each)}';`),
    `export function v${String(index)}(a: number): number { return a + ${own}${called}; }`,
    '',
  ].join('\n');
}

describe('what makes a shared module answer otherwise, of modules that import one another', () => {
  let api: API;
  const roots: string[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(roots.map(async (root) => rm(root, { force: true, recursive: true })));
  });

  /** What each of the modules answers, the last reading `last`, and how often their code was read. */
  async function asked(
    last: string,
  ): Promise<{ readonly reasons: ReadonlySet<string | undefined>; readonly reads: number }> {
    const root = await mkdtemp(path.join(os.tmpdir(), 'reactive-state-shared-modules-'));
    roots.push(root);
    const src = path.join(root, 'src');
    await mkdir(src);
    await writeFile(path.join(root, 'tsconfig.json'), '{}');
    const files = Array.from({ length: MODULES }, (_, index) =>
      path.join(src, `m${String(index)}.ts`),
    );
    await Promise.all(files.map(async (file, index) => writeFile(file, moduleAt(index, last))));
    const readings = defaultReadings();
    let reads = 0;
    using modules = new Modules(api, src, undefined, {
      ...readings,
      shared: {
        ...readings.shared,
        unsettledIn: (sourceFile) => {
          reads += 1;
          return readings.shared.unsettledIn(sourceFile);
        },
      },
    });
    const reasons = new Set(
      files
        .map((_, index) => modules.targetOf(`./m${String(index)}`, path.join(src, 'use.ts')))
        .map((target) => target.unsettled),
    );
    return { reads, reasons };
  }

  it('reads each module once where all are settled', async () => {
    const { reads, reasons } = await asked('1');

    expect(reasons).toStrictEqual(new Set([undefined]));
    expect(reads).toBe(MODULES);
  });

  it('reads each module once where the last reads the clock, which each reaches', async () => {
    const { reads, reasons } = await asked('Date.now()');
    const last = `m${String(MODULES - 1)}.ts`;

    expect(reasons.has(undefined)).toBe(false);
    expect([...reasons]).toContainEqual(expect.stringMatching(`^\`${last}\`, which it imports, `));
    expect(reads).toBe(MODULES);
  });
});
