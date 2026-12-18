import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { afterAll, expect, onTestFinished } from 'vitest';

import { compileApp, writeOutputs } from '../../src/compiler/index.ts';

type Replacements = readonly (readonly [string, string])[];

/**
 * What the build of a copy proves of React's runtime: `proved` of the copy alone, and `unproved`
 * of one with a configuration of Next.js in its project, which may resolve `react` otherwise.
 */
export type RuntimeProof = 'proved' | 'unproved';

/** Compile a variant of one component in a temporary copy of the fixture application. */
async function compileVariant(
  testFile: string,
  component: string,
  { proof, replacements }: { readonly proof: RuntimeProof; readonly replacements: Replacements },
  keepRoot: (root: string) => void,
): Promise<string> {
  const require = createRequire(testFile);
  const fixtureDir = path.dirname(
    require.resolve('../../../fixtures/next-project-todo/package.json'),
  );
  const root = await mkdtemp(path.join(path.dirname(testFile), '.project-component-'));
  keepRoot(root);
  const srcDir = path.join(root, 'src');
  const outDir = path.join(root, '.reactive');
  await cp(path.join(fixtureDir, 'src'), srcDir, { recursive: true });
  await writeFile(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
  );
  if (proof === 'unproved') {
    await writeFile(path.join(root, 'next.config.mjs'), 'export default {};\n');
  }
  const file = path.join(srcDir, `components/${component}.reactive.tsx`);
  let text = await readFile(file, 'utf8');
  for (const [from, to] of replacements) {
    expect(text).toContain(from);

    text = text.replace(from, () => to);
  }
  await writeFile(file, text);
  const compiled = compileApp({
    srcDir,
    outDir,
    appDir: path.join(srcDir, 'app'),
    share: false,
    shells: false,
  });

  expect(compiled.refusals).toStrictEqual([]);

  writeOutputs(compiled.outputs, outDir);
  return path.join(outDir, 'components', component);
}

/** Keep this variant's generated modules until the current test finishes. */
export async function compileProjectComponent(
  testFile: string,
  component: string,
  ...changes: [from: string, to: string] | [replacements: Replacements]
): Promise<string> {
  const replacements = changes.length === 1 ? changes[0] : [changes];
  return compileVariant(testFile, component, { proof: 'proved', replacements }, (root) => {
    onTestFinished(async () => rm(root, { recursive: true, force: true }));
  });
}

/** Compile each requested read-only variant once in the test file that shares it. */
export function sharedProjectComponents(component: string) {
  const variants = new Map<string, Promise<string>>();
  const roots: string[] = [];

  // eslint-disable-next-line vitest/require-top-level-describe -- The importing test file owns these fixtures.
  afterAll(async () => {
    variants.clear();
    await Promise.all(roots.map(async (root) => rm(root, { recursive: true, force: true })));
  });

  return async (
    testFile: string,
    replacements: Replacements,
    proof: RuntimeProof = 'proved',
  ): Promise<string> => {
    const key = JSON.stringify([proof, replacements]);
    const existing = variants.get(key);
    if (existing) return existing;

    const pending = compileVariant(testFile, component, { proof, replacements }, (root) => {
      roots.push(root);
    });
    variants.set(key, pending);
    try {
      return await pending;
    } catch (error) {
      variants.delete(key);
      throw error;
    }
  };
}
