import { moduleResolutionsOf, type ModuleResolution } from '../compiler/module-resolutions.ts';

/** Paths observed by one compiler attempt; no source text crosses the dev process boundary. */
export interface CompileInputs {
  readonly reads: readonly string[];
  readonly resolutions: readonly ModuleResolution[];
}

interface CompileFailureOptions extends ErrorOptions {
  readonly inputs: CompileInputs;
}

/** Preserve the exact resolution observations attached to this compile's existing read log. */
export function observedInputs(reads: ReadonlyMap<string, string>): CompileInputs {
  return { reads: [...reads.keys()], resolutions: moduleResolutionsOf(reads) };
}

/** A refused attempt retains just enough input metadata for development to observe its repair. */
export class CompileFailureError extends Error {
  readonly inputs: CompileInputs;

  constructor(message: string, options: CompileFailureOptions) {
    super(message, options);
    this.name = 'CompileFailureError';
    this.inputs = options.inputs;
  }
}
