import path from 'node:path';

import type { PropertyPaths, PropertyReads } from '../program.ts';
import { componentPropertyReads, modulePropertyReads } from './client-property-reads.ts';
import { copiedHookImport } from './compiled-hook-imports.ts';
import type { AppInput } from './emit-app.ts';
import type { Manifest } from './manifest.ts';
import type { Modules } from './modules.ts';
import { appProjectDir } from './project-jsx.ts';
import { plainHookSource } from './projected-hook-expression.ts';
import {
  type PropertyImportTrace,
  propertyImport,
  tracePropertyImports,
} from './property-import.ts';
import type { Ref } from './sides.ts';
import { byCodeUnits } from './splice.ts';

export interface PropertyConsumers {
  readonly directory: string;
  readonly reads: PropertyReads;
  readonly imports: NonNullable<Manifest['propertyImports']>;
}

interface Project {
  readonly config: string;
  readonly appDir: string;
  readonly outDir: string;
}

/** A trace of no file and no request yet. */
export function trace(): PropertyImportTrace {
  return { files: new Set(), requests: new Set(), resolutions: new Map() };
}

/** `used`, a consumer's trace, added to `all`, the build's. */
export function include(all: PropertyImportTrace, used: PropertyImportTrace): void {
  for (const file of used.files) all.files.add(file);
  for (const request of used.requests) all.requests.add(request);
  for (const [key, resolution] of used.resolutions) all.resolutions.set(key, resolution);
}

/** Whether `paths` select anything, of files that are each a plain source the client runs. */
export function ordinarySources(
  modules: Modules,
  used: PropertyImportTrace,
  paths: PropertyPaths | undefined,
): paths is PropertyPaths {
  return (
    paths !== undefined &&
    Object.keys(paths).length > 0 &&
    [...used.files].every((file) => plainHookSource(modules.parse(file, false).sourceFile))
  );
}

/** The components the host renders by reference, by `<specifier>#<export>`. */
export function moduleRefs(
  input: Pick<AppInput, 'components' | 'hooks'>,
): ReadonlyMap<string, Ref> {
  const modules = new Map<string, Ref>();
  const copied = new Map(input.hooks.map((hook) => [hook.file, hook.id]));
  for (const { component, sides } of input.components) {
    for (const [name, ref] of sides.refs.modules) {
      const entry = component.names.get(name);
      const binding = entry?.kind === 'import' ? entry.binding : undefined;
      const origin = binding === undefined ? undefined : copiedHookImport(binding);
      const file = origin?.target.file ?? binding?.module.target.file;
      const id = file === undefined ? undefined : copied.get(file);
      modules.set(
        `${ref.module}#${ref.name}`,
        id === undefined ? ref : { name: origin?.exported ?? ref.name, module: `./${id}` },
      );
    }
  }
  return modules;
}

/** Resolve the actual elements.ts import, which can differ from the application's own import. */
function registeredModule(modules: Modules, elements: string, ref: Ref): PropertyPaths | undefined {
  const file = propertyImport(modules, elements, ref.module);
  return file !== undefined && modules.kindOf(file) === 'client'
    ? modulePropertyReads(modules, file, ref.name)
    : undefined;
}

/** Compute each reachable consumer's mask once, using only the exports the host registers. */
export function propertyConsumers(
  input: Pick<AppInput, 'components' | 'hooks'>,
  modules: Modules,
  project: Project,
): PropertyConsumers | undefined {
  const { config, outDir } = project;
  const root = appProjectDir(project.appDir);
  const elements = path.join(outDir, 'elements.ts');
  if (modules.projectedConfig(elements, true) !== config) return undefined;
  const clients = new Map<string, PropertyPaths>();
  const consumers = new Map<string, PropertyPaths>();
  const all = trace();
  const scope = { root, config, outDir, copied: new Set(input.hooks.map(({ file }) => file)) };
  for (const [key, ref] of moduleRefs(input)) {
    const used = trace();
    const paths = tracePropertyImports(modules, { ...scope, trace: used }, () =>
      registeredModule(modules, elements, ref),
    );
    if (ordinarySources(modules, used, paths)) {
      consumers.set(key, paths);
      include(all, used);
    }
  }
  for (const { component, sides, writes } of input.components) {
    if (component.render === undefined) continue;
    const source = component.sourceFile.fileName;
    const output = path.join(outDir, `${component.id}.client.tsx`);
    if (modules.projectedConfig(source) !== config || modules.projectedConfig(output) !== config)
      continue;
    const used = trace();
    const paths = tracePropertyImports(
      modules,
      { ...scope, trace: used, moved: { source, output } },
      () => componentPropertyReads(modules, component, sides, writes),
    );
    used.files.add(source);
    if (!ordinarySources(modules, used, paths)) continue;
    clients.set(component.id, paths);
    include(all, used);
    all.files.add(output);
    all.requests.add(`./${component.id}.client`);
    all.requests.add(`./${component.id}.client.tsx`);
    // A server view, when selected, also reads props and imports the client at its explicit path.
    all.requests.add(`./${component.id}.view.tsx`);
    all.requests.add(`./${path.basename(component.id)}.client.tsx`);
  }
  if (consumers.size === 0 && clients.size === 0) return undefined;
  all.files.add(elements);
  const files = [...all.files].map((file) => path.relative(root, file).split(path.sep).join('/'));
  return {
    directory: path.relative(root, outDir).split(path.sep).join('/'),
    reads: {
      ...(clients.size > 0 && { clients: Object.fromEntries(clients) }),
      ...(consumers.size > 0 && { modules: Object.fromEntries(consumers) }),
    },
    imports: {
      files: files.toSorted(byCodeUnits),
      requests: [...all.requests].toSorted(byCodeUnits),
    },
  };
}

/** Only views that survived the output collision checks will be loaded by Next. */
export function writtenPropertyImports(
  plan: PropertyConsumers,
  outDir: string,
  outputs: ReadonlyMap<string, string>,
): NonNullable<Manifest['propertyImports']> {
  const views = Object.keys(plan.reads.clients ?? {}).map((id) => `${id}.view.tsx`);
  const files = views
    .filter((name) => outputs.has(path.join(outDir, name)))
    .map((name) => path.posix.join(plan.directory, name));
  return { ...plan.imports, files: [...plan.imports.files, ...files].toSorted(byCodeUnits) };
}
