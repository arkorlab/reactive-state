import path from 'node:path';

import { browserOnlyIn } from './browser-only.ts';
import type { ImportBinding } from './imports.ts';
import { heldRequireIn } from './load-specifiers.ts';
import { middlewareEvaluatedImports } from './middleware-import-evaluation.ts';
import type { MiddlewareParts, Part } from './middleware-parts.ts';
import type { MiddlewareNames } from './middleware-reads.ts';
import { COMPUTED_IMPORT, runtimeModuleSpecifiers } from './middleware-runtime-imports.ts';
import type { Modules } from './modules.ts';
import { isScript } from './typescript.ts';

/** Runtime dependencies whose identity would be evaluated in both extracted runtimes. */

/** A path below a `node_modules` directory, written with either separator. */
const NODE_MODULES = /[/\\]node_modules[/\\]/u;

interface RuntimeReading {
  readonly modules: Modules;
  readonly contextTypes: ReadonlySet<string> | undefined;
}

/** What a walk of one part's modules holds: the middleware it started of, the modules, the files it has read. */
interface Reached {
  readonly names: MiddlewareNames;
  readonly modules: Modules;
  readonly walked: Set<string>;
}

/** A module reached: its file, where it is the application's, the file that names it, and its specifier. */
interface Reaching {
  readonly file: string | undefined;
  readonly from: string;
  readonly specifier: string;
}

/** Selected runtime imports and their runtime dependencies, with each identity read once. */
function importedBy(
  part: Part | undefined,
  names: MiddlewareNames,
  reading: RuntimeReading,
): ReadonlyMap<string, ImportBinding> {
  const imported = new Map<string, ImportBinding>();
  const walked = new Set<string>();
  const { modules } = reading;
  for (const binding of middlewareEvaluatedImports(part, names, reading.contextTypes)) {
    includeModule(imported, binding, { modules, names, walked });
  }
  return imported;
}

/**
 * What names a module: its file, where the application's own; and of a package's, or a built-in's,
 * the files its specifier resolves to — a package's `exports` may name one file by two specifiers,
 * `state` and `state/state` — and the specifier itself, `process` and `node:process` among them
 * (`Modules.identities`). One computed under a name stands for itself.
 */
function identitiesOf(next: Reaching, modules: Modules): readonly string[] {
  if (next.file !== undefined) return [next.file];
  return next.specifier === COMPUTED_IMPORT
    ? [next.specifier]
    : modules.identities(next.specifier, next.from, 'authority');
}

/**
 * The files whose imports are read where `next` is reached: its own, where it is the application's;
 * and of a `#` import of the application's package, which names the files of it that it resolves to,
 * as a package's `exports` names another's.
 */
function filesOf(next: Reaching, identities: readonly string[]): readonly string[] {
  if (next.file !== undefined) return [next.file];
  return next.specifier.startsWith('#')
    ? identities.filter((each) => path.isAbsolute(each) && !NODE_MODULES.test(each))
    : [];
}

/** What the file `file` loads: each module named by its imports, reached from it. */
function importsOf(file: string, modules: Modules): readonly Reaching[] {
  const { sourceFile } = modules.parse(file, false);
  return runtimeModuleSpecifiers(sourceFile, modules.summaryOf(sourceFile)).map((specifier) => {
    return {
      file: specifier === COMPUTED_IMPORT ? undefined : modules.resolve(specifier, file),
      from: file,
      specifier,
    };
  });
}

/**
 * Refuses `file`, which the middleware reaches by `binding`, where its code, outside the browser's
 * alone, reads `require` otherwise than to call it (`heldRequireIn`): it may load any module, the
 * other part's among them.
 */
function checkHeldRequire(file: string, binding: ImportBinding, reached: Reached): void {
  const { modules, names } = reached;
  const { sourceFile } = modules.parse(file, false);
  if (heldRequireIn(sourceFile, browserOnlyIn(sourceFile)) !== undefined) {
    names.fail(
      `The runtime import \`${binding.name.text}\` may reach a dependency evaluated by both the guard and the envelope: \`${modules.nameOf(file)}\` reads \`require\` otherwise than to call it, so it may load any module. Load the module by \`require('./x')\` or an \`import\`.`,
      binding.name,
    );
  }
}

/**
 * Every reachable runtime module retains the selected middleware binding for its diagnostic. A
 * module is reached under each of its identities, and its imports are read once, `walked`, whichever
 * name reaches it first: a file a `#` import named is read when a path names it later too.
 */
function includeModule(
  imported: Map<string, ImportBinding>,
  binding: ImportBinding,
  reached: Reached,
): void {
  const { modules, names, walked } = reached;
  const from = names.sourceFile.fileName;
  const pending: Reaching[] = [
    { file: binding.module.target.file, from, specifier: binding.module.specifier },
  ];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const identities = identitiesOf(next, modules);
    for (const identity of identities) {
      if (!imported.has(identity)) imported.set(identity, binding);
    }
    for (const file of filesOf(next, identities)) {
      if (walked.has(file) || !isScript(file)) continue;
      walked.add(file);
      checkHeldRequire(file, binding, reached);
      pending.push(...importsOf(file, modules));
    }
  }
}

/** A shared runtime dependency cannot carry what the authority guard changes into the host envelope. */
export function checkSharedImports(
  parts: MiddlewareParts,
  names: MiddlewareNames,
  reading: RuntimeReading,
): void {
  const guarded = importedBy(parts.guard, names, reading);
  if (guarded.size === 0) return;
  const host = [
    { part: parts.before, reading },
    { part: parts.after, reading: { ...reading, contextTypes: undefined } },
  ];
  for (const { part, reading: selected } of host) {
    const imported = importedBy(part, names, selected);
    for (const [identity, binding] of imported) {
      if (guarded.has(identity)) {
        names.fail(
          `The runtime import \`${binding.name.text}\` reaches a dependency evaluated by both the guard and the envelope: its module is evaluated separately in the authority and host, so imported state cannot carry what the guard changes into the envelope. Keep that runtime dependency on one side alone.`,
          binding.name,
        );
      }
    }
  }
}
