// The compile Vite's plugin runs of a build that runs no authority (`compile-project.ts`), as Node
// loads it, whatever loaded the plugin. A framework that reads its configuration in Vite's module
// runner — Waku's `runnerImport`, Vite's `--configLoader runner` — runs the plugin's own modules
// there, as this package's TypeScript is no file the runner leaves to Node, and closes the runner
// once the configuration is read: an import the compile makes after, of the compiler as it first
// compiles, would fail ("Vite module runner has been closed"). Required, the compile and all it
// imports are Node's, of one copy, as the package's loader loads it (`loader.cjs`); so is a
// refusal, of the class its error is an instance of.

import { createRequire } from 'node:module';

import type * as CompileOnBuild from '../next/compile-on-build.ts';
import type * as CompileProject from '../no-authority/compile-project.ts';

const required = createRequire(import.meta.url);

export const { CompileFailureError, compileNoAuthorityProject, repairInputs } = required(
  '../no-authority/compile-project.ts',
) as typeof CompileProject;

export const { DEFAULT_OUT, DEFAULT_SRC } = required(
  '../next/compile-on-build.ts',
) as typeof CompileOnBuild;
