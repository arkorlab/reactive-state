import path from 'node:path';

import { ReactiveCompileError } from './errors.ts';

/**
 * The extension of a module of code an import may leave out, as TypeScript and Next.js's bundler
 * resolve a path written without one: never `.mts`, of the programs, the registry and the guards,
 * which every import of them writes.
 */
const OMITTED_EXTENSION = /\.(?:m?js|[jt]sx|ts)$/u;

/**
 * The path an import may name `file` by, its extension left out (`OMITTED_EXTENSION`); none where
 * an import names it whole. In the case it is written in: files whose names differ in case are held
 * apart by their paths (`outputSet`), and one of another extension than the other is a file of its
 * own.
 */
function stemOf(file: string): string | undefined {
  return OMITTED_EXTENSION.test(file) ? file.replace(OMITTED_EXTENSION, '') : undefined;
}

/** Every file of the build, by its path, and the way to add one (`put`). */
export interface OutputSet {
  readonly outputs: Map<string, string>;
  /**
   * Adds the file `file`, holding `text`, refused where it is one with a file put before it. Held
   * against the files put after it too, unless it is put with `folds` false.
   */
  readonly put: (file: string, text: string, folds?: boolean) => void;
}

/**
 * Every file of the build, by its path. No two are one file: not by their paths, nor by their
 * paths in lower case, which a file system that keeps no case (macOS, Windows) writes one over the
 * other — a module of the application's named as a file the compile names itself, `Elements.ts`
 * beside `elements.ts`, or two components whose ids differ in case alone — whichever the system the
 * compile runs on. Nor are two of code an import may name without its extension (`stemOf`), a `.ts`
 * beside a `.tsx`: which one the import takes would be the bundler's to say. The outputs of route
 * middleware are held against the other outputs, not against each other: each is written at the
 * path of its route, and two routes that differ in case alone are two directories of the
 * application's own — one directory where no case is kept, so no two files there. Which routes are
 * one to a request is Next.js's to say and the adapter's to refuse (`caseShadowsOf`), not the
 * compile's.
 */
export function outputSet(outDir: string): OutputSet {
  const outputs = new Map<string, string>();
  /** Each path put, by its lower case: what a file system that keeps no case calls the file. */
  const folded = new Map<string, string>();
  // Each output of code an import may name without its extension, by its stem (`stemOf`): two of
  // one — of `.ts` and `.tsx` — would leave which one an import takes to the bundler.
  const stems = new Map<string, string>();
  const put = (file: string, text: string, folds = true): void => {
    const taken = folded.get(file.toLowerCase());
    const stem = stemOf(file);
    const kept = stem === undefined ? undefined : stems.get(stem);
    const alike = kept === file ? undefined : kept;
    if (taken !== undefined || alike !== undefined) {
      const name = path.relative(outDir, file);
      let message = `Two of what the compile writes are \`${name}\`: rename the module of the application's that takes the name.`;
      if (taken !== undefined && taken !== file) {
        message = `Two of what the compile writes, \`${path.relative(outDir, taken)}\` and \`${name}\`, are one file where the file system keeps no case (macOS, Windows): rename the module of the application's that takes the name.`;
      } else if (taken === undefined && alike !== undefined) {
        message = `Two of what the compile writes are \`${path.relative(outDir, alike)}\` and \`${name}\`, which an import names alike: rename the module of the application's that takes the name.`;
      }
      throw new ReactiveCompileError(message, {
        fileName: name,
        position: { character: 0, line: 0 },
      });
    }
    outputs.set(file, text);
    if (folds) {
      folded.set(file.toLowerCase(), file);
      if (stem !== undefined) {
        stems.set(stem, file);
      }
    }
  };
  return { outputs, put };
}
