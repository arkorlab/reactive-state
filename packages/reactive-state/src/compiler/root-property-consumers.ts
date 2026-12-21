import path from 'node:path';

import type { PropertyPaths } from '../program.ts';
import { type Branch, branchOf } from '../runtime/property-selection.ts';
import { componentPropertyReads, modulePropertyReads } from './client-property-reads.ts';
import { copiedHookImport } from './compiled-hook-imports.ts';
import type { CompiledComponent } from './emit-app.ts';
import type { HookModule } from './hooks.ts';
import type { Modules } from './modules.ts';
import { include, ordinarySources, trace } from './property-consumers.ts';
import {
  type PropertyImportTrace,
  type PropertyResolution,
  propertyImport,
  tracePropertyImports,
} from './property-import.ts';
import type { Ref } from './sides.ts';
import { byCodeUnits } from './splice.ts';

/**
 * What the Client Components of each root of a build that runs no authority read of their props,
 * where the compile proves it (the property analysis, `client-property-reads.ts`): the component's own
 * client, of its client part's props, and each Client Component its server part renders, of the
 * props the root's copy of the server part hands it. A root hands the rest of each prop nowhere,
 * once its framework's build checked that the bundle resolves what the compile read as it did:
 * the files the analysis read, and the requests it resolved, of each root that reads less than
 * whole props (`imports`).
 *
 * Of the authority's build (`property-consumers.ts`), it differs in what the bundle imports the
 * clients by: each root, in place of the generated registry (`elements.ts`), so each root's
 * configuration is checked as the registry's is, and a Client Component the server part renders is
 * resolved as the root imports it — as the component does, but the copy of a module of custom hooks,
 * which is the compile's own and read of no source, and so handed whole.
 */

/** What a root's Client Components read, which a root of none is not named of. */
export interface RootReadsOf {
  /** What the component's client, or its view, reads of each prop of its part. */
  readonly props?: PropertyPaths | undefined;
  /** What each Client Component the server part renders reads, by the name the root imports it by. */
  readonly elements: ReadonlyMap<string, PropertyPaths>;
}

export interface RootPropertyConsumers {
  /** The directory the files of `imports` are named from: the application's root. */
  readonly root: string;
  /** What each root reads, by its component's id. */
  readonly reads: ReadonlyMap<string, RootReadsOf>;
  /** What the bundle must resolve as the compile did, of every root that reads any. */
  readonly imports: {
    readonly files: readonly string[];
    readonly requests: readonly string[];
    /** Each import the analysis followed, by the module the bundle loads, named as `files` are. */
    readonly resolutions: readonly PropertyResolution[];
  };
}

interface Project {
  /** The configuration the JSX is compiled by. */
  readonly config: string;
  /** The application's root. */
  readonly root: string;
  readonly outDir: string;
}

/** What a consumer's analysis reads, and where. */
interface Scope {
  readonly root: string;
  readonly config: string;
  readonly outDir: string;
  readonly copied: ReadonlySet<string>;
}

/**
 * Whether `branch` may leave a member out: a field of a record, or of each item of a list — not a
 * value read whole, nor a list read of its items and of members of its own beside, which a root
 * hands whole as the authority's projection does (`picked`).
 */
function narrowing(branch: Branch): boolean {
  if (branch.size === 0) return false;
  const each = branch.get(null);
  if (each === undefined) return true;
  return branch.size === 1 && narrowing(each);
}

/**
 * Whether `paths` leave any member of a prop out, which alone is worth the root's naming its build:
 * a client that reads its props whole reads what it is handed now.
 */
function narrows(paths: PropertyPaths): boolean {
  return Object.values(paths).some((each) => narrowing(branchOf(each)));
}

/** What `component`'s own client reads of its part's props, with what that read. */
function clientReads(
  modules: Modules,
  compiled: CompiledComponent,
  scope: Scope,
): { readonly paths: PropertyPaths; readonly used: PropertyImportTrace } | undefined {
  const { component, sides, writes } = compiled;
  if (component.render === undefined) return undefined;
  const source = component.sourceFile.fileName;
  const output = path.join(scope.outDir, `${component.id}.client.tsx`);
  if (
    modules.projectedConfig(source) !== scope.config ||
    modules.projectedConfig(output) !== scope.config
  )
    return undefined;
  const used = trace();
  const paths = tracePropertyImports(
    modules,
    { ...scope, trace: used, moved: { source, output } },
    () => componentPropertyReads(modules, component, sides, writes),
  );
  used.files.add(source);
  if (!ordinarySources(modules, used, paths) || !narrows(paths)) return undefined;
  const name = path.basename(component.id);
  used.files.add(output);
  // The root may import the client by its stem, its explicit path, or both.
  for (const request of [`./${name}.client`, `./${name}.client.tsx`]) {
    used.requests.add(request);
  }
  return { paths, used };
}

/** What the Client Component the root imports as `ref` reads of its props, with what that read. */
function elementReads(
  modules: Modules,
  compiled: CompiledComponent,
  read: { readonly name: string; readonly ref: Ref; readonly root: string },
  scope: Scope,
): { readonly paths: PropertyPaths; readonly used: PropertyImportTrace } | undefined {
  const entry = compiled.component.names.get(read.name);
  const binding = entry?.kind === 'import' ? entry.binding : undefined;
  if (binding === undefined || copiedHookImport(binding) !== undefined) return undefined;
  const { specifier } = binding.module;
  const used = trace();
  const paths = tracePropertyImports(modules, { ...scope, trace: used }, () => {
    const file = propertyImport(modules, read.root, specifier);
    // A module of custom hooks the root imports the compile's copy of, which no source is read of.
    return file !== undefined && !scope.copied.has(file) && modules.kindOf(file) === 'client'
      ? modulePropertyReads(modules, file, read.ref.name)
      : undefined;
  });
  return ordinarySources(modules, used, paths) && narrows(paths) ? { paths, used } : undefined;
}

/** Resolutions in the order of their importers, then of their requests. */
export function byResolution(left: PropertyResolution, right: PropertyResolution): number {
  return byCodeUnits(left.from, right.from) || byCodeUnits(left.request, right.request);
}

/** What each root of `components` reads, where the compile proves any; none where no root does. */
export function rootPropertyConsumers(
  components: readonly CompiledComponent[],
  hooks: readonly HookModule[],
  modules: Modules,
  project: Project,
): RootPropertyConsumers | undefined {
  const { config, outDir, root } = project;
  const scope = { config, copied: new Set(hooks.map(({ file }) => file)), outDir, root };
  const reads = new Map<string, RootReadsOf>();
  const all = trace();
  for (const compiled of components) {
    const file = path.join(outDir, `${compiled.component.id}.root.tsx`);
    // Of no alias of the runtime the root renders its clients with, the server half's among it.
    if (modules.projectedConfig(file, true) !== config) continue;
    const client = clientReads(modules, compiled, scope);
    const elements = new Map<string, PropertyPaths>();
    for (const [name, ref] of compiled.sides.refs.modules) {
      const element = elementReads(modules, compiled, { name, ref, root: file }, scope);
      if (element === undefined) continue;
      elements.set(name, element.paths);
      include(all, element.used);
    }
    if (client === undefined && elements.size === 0) continue;
    if (client !== undefined) include(all, client.used);
    all.files.add(file);
    reads.set(compiled.component.id, { elements, props: client?.paths });
  }
  if (reads.size === 0) return undefined;
  const named = (file: string): string => path.relative(root, file).split(path.sep).join('/');
  const resolutions: PropertyResolution[] = [];
  for (const { file, from, request } of all.resolutions.values()) {
    resolutions.push({ file: named(file), from: named(from), request });
  }
  return {
    imports: {
      files: [...all.files].map((file) => named(file)).toSorted(byCodeUnits),
      requests: [...all.requests].toSorted(byCodeUnits),
      resolutions: resolutions.toSorted(byResolution),
    },
    reads,
    root,
  };
}
