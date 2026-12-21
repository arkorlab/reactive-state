import path from 'node:path';

import { relativeSpecifier } from './emit-app.ts';
import { ReactiveCompileError } from './errors.ts';
import type { ModuleClass } from './modules.ts';
import { stemOf } from './output-paths.ts';

/**
 * Where a build's outputs are gathered, each by its path, and where one output imports another the
 * compile writes in place of an application's module: what each build — of the authority, and of
 * none — writes its files through.
 */

/** What a build puts its outputs in, and the outputs put. */
export interface OutputSink {
  readonly outputs: Map<string, string>;
  /**
   * Puts `text` at `file`, or refuses it where it is another output's file: by its path, by its path
   * in lower case where `folds` (a file system that keeps no case writes one over the other), or by
   * the stem an import names it by without its extension.
   */
  readonly put: (file: string, text: string, folds?: boolean) => void;
}

/**
 * A build's outputs in `outDir`, none two of one file: not by their paths, nor by their paths in
 * lower case, which a file system that keeps no case (macOS, Windows) writes one over the other —
 * whichever the system the compile runs on — nor by the stem an import names an output of code by
 * (`stemOf`): two of one — of `.ts` and `.tsx`, or of names alike but for their case — would leave
 * which one an import takes to the bundler, or to the file system. An output put with `folds` off is
 * held against the others, and not they against it.
 */
export function outputSink(outDir: string): OutputSink {
  const outputs = new Map<string, string>();
  const stems = new Map<string, string>();
  /** Each path put, by its lower case: what a file system that keeps no case calls the file. */
  const folded = new Map<string, string>();
  const put = (file: string, text: string, folds = true): void => {
    const same = folded.get(file.toLowerCase());
    if (same !== undefined && same !== file) {
      const name = path.relative(outDir, file);
      throw new ReactiveCompileError(
        `Two of what the compile writes, \`${path.relative(outDir, same)}\` and \`${name}\`, are one file where the file system keeps no case (macOS, Windows): rename the module of the application's that takes the name.`,
        { fileName: name, position: { character: 0, line: 0 } },
      );
    }
    const stem = stemOf(file);
    const kept = stem === undefined ? undefined : stems.get(stem);
    const other = kept === file ? undefined : kept;
    if (other !== undefined || outputs.has(file)) {
      const named = path.relative(outDir, other ?? file);
      const alike =
        other === undefined
          ? ''
          : ` and \`${path.relative(outDir, file)}\`, which an import names alike`;
      throw new ReactiveCompileError(
        `Two of what the compile writes are \`${named}\`${alike}: rename the module of the application's that takes the name.`,
        {
          fileName: path.relative(outDir, file),
          position: { character: 0, line: 0 },
        },
      );
    }
    outputs.set(file, text);
    if (!folds) {
      return;
    }
    folded.set(file.toLowerCase(), file);
    if (stem !== undefined) {
      stems.set(stem, file);
    }
  };
  return { outputs, put };
}

/**
 * Where an output at `from` imports a module the compile writes in its place, by its path from
 * there: the copy of a module of custom hooks (`copied`, by the hooks' files) — and, of a build of
 * the authority (`stubs`), the stub of a `'use server'` module. None for another module, which the
 * output imports as the source does.
 */
export function outputsOf(
  outDir: string,
  { copied, stubs }: { readonly copied: ReadonlySet<string>; readonly stubs: boolean },
): (from: string) => (target: ModuleClass) => string | undefined {
  return (from) => {
    return (target) => {
      return ((stubs && target.kind === 'operations') ||
        (target.file !== undefined && copied.has(target.file))) &&
        target.id !== undefined
        ? relativeSpecifier(from, path.join(outDir, target.id))
        : undefined;
    };
  };
}
