/** Which custom hooks can share a private copy across their callers and where the compiler emits it. */

import path from 'node:path';

import { browserImportsAllowed } from './browser-build.ts';
import type { CompiledComponent } from './emit-app.ts';
import { emitHookFile } from './emit-hooks.ts';
import { hookResultDemands } from './hook-result-demands.ts';
import type { HookDefinition } from './hooks.ts';
import type { ModuleClass, Modules } from './modules.ts';
import { type ProjectedHookBody, projectedHookBody } from './projected-hook-body.ts';
import { projectedHookImports } from './projected-hook-imports.ts';
import { viewFiles } from './view-files.ts';

interface Demand {
  readonly keys: ReadonlySet<string> | undefined;
  readonly callers: Set<string>;
}

function sameKeys(left: ReadonlySet<string>, right: ReadonlySet<string> | undefined): boolean {
  if (right?.size !== left.size) return false;
  for (const key of left) {
    if (!right.has(key)) return false;
  }
  return true;
}

/** Only a uniform demand across the emitted clients can share a single smaller copy. */
function demandsOf(components: readonly CompiledComponent[]): ReadonlyMap<HookDefinition, Demand> {
  const demands = new Map<HookDefinition, Demand>();
  for (const { component, sides } of components) {
    for (const [call, keys] of hookResultDemands(component, sides)) {
      const hook = call.hook;
      const previous = demands.get(hook);
      if (previous === undefined) {
        demands.set(hook, { keys, callers: new Set([component.id]) });
      } else if (previous.keys !== undefined) {
        previous.callers.add(component.id);
        if (!sameKeys(previous.keys, keys))
          demands.set(hook, { keys: undefined, callers: previous.callers });
      }
    }
  }
  return demands;
}

export interface HookProjections {
  readonly bodies: ReadonlyMap<HookDefinition, ProjectedHookBody>;
  readonly occupied: Readonly<Record<string, boolean>>;
}

/** The browser dependencies of an optional sibling are checked at its actual output path. */
export function hookProjections(
  components: readonly CompiledComponent[],
  modules: Modules,
  {
    srcDir,
    outDir,
    config,
    project,
  }: {
    srcDir: string;
    outDir: string;
    config: string;
    project: { readonly appDir?: string | undefined };
  },
): HookProjections {
  const demands = [...demandsOf(components)].filter(
    ([hook, { keys }]) => keys?.size === 2 && keys.size < hook.items.size,
  );
  if (demands.length === 0 || !browserImportsAllowed(project))
    return { bodies: new Map(), occupied: {} };
  const occupied = viewFiles(
    outDir,
    demands.map(([hook]) => `${hook.module.id}.projected`),
  );
  const bodies = new Map<HookDefinition, ProjectedHookBody>();
  for (const [hook, { keys, callers }] of demands) {
    const stem = `${hook.module.id}.projected`;
    if (keys === undefined || occupied[stem] === true) continue;
    const extension = path.extname(hook.module.file);
    const original = path.join(outDir, hook.module.id + extension);
    const projected = path.join(outDir, stem + extension);
    const body = projectedHookBody(
      hook,
      keys,
      (_specifier, file) => modules.parse(file, false).sourceFile,
    );
    if (body === undefined) continue;
    const imports = projectedHookImports({
      hook,
      modules,
      srcDir,
      outDir,
      config,
      original,
      projected,
      callers: [...callers].map((id) => {
        return {
          source: path.join(srcDir, `${id}.reactive.tsx`),
          output: path.join(outDir, `${id}.client.tsx`),
        };
      }),
    });
    if (
      imports !== undefined &&
      hook.module.modules.every((dependency) => {
        return (
          !body.omittedImports.has(dependency.declaration) ||
          (dependency.target.file !== undefined &&
            imports.helperSource(dependency.specifier, dependency.target.file) !== undefined)
        );
      })
    )
      bodies.set(hook, body);
  }
  return { bodies, occupied };
}

/** Ordinary output stems, including directories, take priority over an optional private hook. */
export function emitProjectedHooks(
  {
    projections,
    outDir,
    previous,
    runtimeModule,
  }: {
    projections: HookProjections;
    outDir: string;
    previous: ReadonlyMap<string, string> | undefined;
    /** The framework's browser half each copy imports, where not `REACT` (`ClientInput`). */
    runtimeModule?: string | undefined;
  },
  occupied: ReadonlySet<string>,
  put: (file: string, text: string) => void,
  outputOf: (file: string) => (target: ModuleClass) => string | undefined,
): ReadonlyMap<HookDefinition, string> {
  const emitted = new Map<HookDefinition, string>();
  for (const [hook, body] of projections.bodies) {
    const stem = path.join(outDir, `${hook.module.id}.projected`);
    if (occupied.has(stem.toLowerCase())) continue;
    const file = stem + path.extname(hook.module.file);
    const options = { projection: body, runtimeModule };
    put(file, previous?.get(file) ?? emitHookFile(hook.module, file, outputOf(file), options));
    emitted.set(hook, file);
  }
  return emitted;
}
