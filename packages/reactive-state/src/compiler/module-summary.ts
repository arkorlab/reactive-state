import type { SourceFile } from 'typescript/ast';

import { type Imported, loadsOf, requiredOf, staticImportsOf } from './imported-modules.ts';
import {
  type Dependency,
  dependenciesOf,
  type Directive,
  directiveOf,
  holdsRunTime,
} from './module-dependencies.ts';
import { type StateHolder, stateHoldersOf } from './module-state.ts';

/**
 * What one module's own syntax says of it, read of its parse and of nothing else: no other file is
 * resolved, read or parsed for it. Each member is read as it is first asked, by the function that
 * answers it alone, and once a parse — so that what reads a module through its summary reads what
 * it read of the module's syntax before, when it read it. The extractions stay each its own: what
 * classifies a module (`dependencies`) counts an import of types alone and a load in code of the
 * browser's alone, which what `Reach` follows (`imports`, `loads`, `required`) leaves out.
 */

/** What one module's own syntax says of it (see above). */
export interface ModuleSummary {
  /** The directive it opens with, `'use server'` or `'use client'`, if it does (`directiveOf`). */
  readonly directive: Directive | undefined;
  /**
   * Each module it imports or exports from, and whether it brings types alone: of its declarations
   * first, then what it loads as it runs by a literal (`dependenciesOf`).
   */
  readonly dependencies: readonly Dependency[];
  /** Whether it holds what makes it no module that runs anywhere alike (`holdsRunTime`). */
  readonly holdsRunTime: boolean;
  /** What it imports or re-exports at run time, with the names it brings (`staticImportsOf`). */
  readonly imports: readonly Imported[];
  /** What it loads by a literal `import()`, but in code of the browser's alone (`loadsOf`). */
  readonly loads: readonly Imported[];
  /** What it loads by a literal `require()`, but in code of the browser's alone (`requiredOf`). */
  readonly required: readonly string[];
  /** What of its top level may hold state, in statement order (`stateHoldersOf`). */
  readonly state: readonly StateHolder[];
}

/** Each parse's summary, made as it is first asked for. */
const SUMMARIES = new WeakMap<SourceFile, ModuleSummary>();

/** What `make` answers, made as it is first asked for, and kept. */
function once<T>(make: () => T): () => T {
  let made: { readonly value: T } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
}

/** The summary of `sourceFile`, each member made as it is first read (see above). */
function summarized(sourceFile: SourceFile): ModuleSummary {
  const directive = once(() => directiveOf(sourceFile));
  const dependencies = once(() => dependenciesOf(sourceFile));
  const runTime = once(() => holdsRunTime(sourceFile));
  const imports = once(() => staticImportsOf(sourceFile));
  const loads = once(() => loadsOf(sourceFile));
  const required = once(() => requiredOf(sourceFile));
  const state = once(() => stateHoldersOf(sourceFile));
  return {
    get dependencies() {
      return dependencies();
    },
    get directive() {
      return directive();
    },
    get holdsRunTime() {
      return runTime();
    },
    get imports() {
      return imports();
    },
    get loads() {
      return loads();
    },
    get required() {
      return required();
    },
    get state() {
      return state();
    },
  };
}

/** What `sourceFile`'s own syntax says of its module (`ModuleSummary`), made once a parse. */
export function moduleSummary(sourceFile: SourceFile): ModuleSummary {
  let summary = SUMMARIES.get(sourceFile);
  if (summary === undefined) {
    summary = summarized(sourceFile);
    SUMMARIES.set(sourceFile, summary);
  }
  return summary;
}
