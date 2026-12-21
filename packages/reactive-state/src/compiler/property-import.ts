import path from 'node:path';

import type { Modules } from './modules.ts';

/** An import the analysis followed: of `request`, in the module `from`, the file `file`. */
export interface PropertyResolution {
  readonly from: string;
  readonly request: string;
  readonly file: string;
}

/** The source reads whose runtime resolution a Next build must confirm for this consumer. */
export interface PropertyImportTrace {
  readonly files: Set<string>;
  readonly requests: Set<string>;
  /**
   * Each import the analysis followed, by its importer and request, of the module the bundle loads:
   * a reactive component's client output for its source, which the bundle never loads as itself.
   */
  readonly resolutions: Map<string, PropertyResolution>;
}

interface Tracing {
  readonly config: string;
  readonly root: string;
  readonly outDir: string;
  readonly copied: ReadonlySet<string>;
  readonly trace: PropertyImportTrace;
  /** A reactive component's imports are emitted at its generated client path. */
  readonly moved?: { readonly source: string; readonly output: string } | undefined;
}

const TRACING = new WeakMap<Modules, Tracing>();

export function tracePropertyImports<T>(modules: Modules, tracing: Tracing, read: () => T): T {
  TRACING.set(modules, tracing);
  try {
    return read();
  } finally {
    TRACING.delete(modules);
  }
}

function inDirectory(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function applicationFile(tracing: Tracing, file: string): boolean {
  return (
    inDirectory(tracing.root, file) &&
    !inDirectory(tracing.outDir, file) &&
    !path.relative(tracing.root, file).split(path.sep).includes('node_modules')
  );
}

function directSource(
  modules: Modules,
  config: string,
  {
    importer,
    specifier,
    file,
  }: { readonly importer: string; readonly specifier: string; readonly file: string },
): boolean {
  if (/^\.\.?\//u.test(specifier)) {
    const named = path.resolve(path.dirname(importer), specifier);
    if (named !== file && named !== file.slice(0, -path.extname(file).length)) return false;
  } else if (!modules.allowsHookHelper(config, specifier, file)) return false;
  return true;
}

/** A fixed TypeScript source import with the same target in the compiler and the client. */
export function propertyImport(
  modules: Modules,
  importer: string,
  specifier: string,
): string | undefined {
  const tracing = TRACING.get(modules);
  const config = modules.projectedConfig(importer);
  if (config === undefined || (tracing !== undefined && tracing.config !== config))
    return undefined;
  // Never analyze stale generated code or record a lookup that the next compile's own writes change.
  if (
    tracing !== undefined &&
    specifier.startsWith('.') &&
    inDirectory(tracing.outDir, path.resolve(path.dirname(importer), specifier))
  )
    return undefined;
  const file = modules.resolve(specifier, importer);
  if (
    file === undefined ||
    !/\.tsx?$/u.test(file) ||
    file.endsWith('.d.ts') ||
    modules.projectedConfig(file) !== config
  )
    return undefined;
  if (
    tracing !== undefined &&
    (!applicationFile(tracing, file) ||
      (tracing.moved?.source === importer &&
        (tracing.copied.has(file) || modules.resolve(specifier, tracing.moved.output) !== file)))
  )
    return undefined;
  if (!directSource(modules, config, { importer, specifier, file })) return undefined;
  if (tracing !== undefined) traced(tracing, { file, importer, specifier });
  return file;
}

/**
 * The import `specifier` of `importer`, resolved to `file`, added to what `tracing` traces: of the
 * module the bundle loads, a moved component's client output for its source.
 */
function traced(
  tracing: Tracing,
  {
    file,
    importer,
    specifier,
  }: { readonly file: string; readonly importer: string; readonly specifier: string },
): void {
  tracing.trace.files.add(file);
  tracing.trace.requests.add(specifier);
  const from = tracing.moved?.source === importer ? tracing.moved.output : importer;
  tracing.trace.resolutions.set(`${from}\0${specifier}`, { file, from, request: specifier });
}
