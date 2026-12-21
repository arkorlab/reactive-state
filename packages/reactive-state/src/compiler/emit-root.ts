import path from 'node:path';

import { isTypeLiteralNode } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { type CompiledComponent, GENERATED_ELEMENTS, NEXT, relativeSpecifier } from './emit-app.ts';
import { header } from './emit-authority.ts';
import { type PrefetchLife, prefetchParts } from './emit-host.ts';
import { fenceImport, KEPT_FENCE, KEPT_IMPORTS, keptBody } from './emit-kept.ts';
import { importDeclarations } from './imports.ts';
import { SHARED_CHILD, SHELL_OUTER } from './shared-child.ts';
import { literal, unusedName } from './splice.ts';
import { typeNames } from './type-names.ts';

/**
 * What a compile writes of each component's root entry (`<id>.root.tsx`), which a page reaches when
 * it imports the component.
 */

/**
 * Where a root is written, and what of the build it renders with: the route it is registered by,
 * where it is one's, the private cache it renders inside for a link's prefetch to carry it, where it
 * does, and whether any component of the build is shared (`shares`) — the cached component of the
 * shared children (`shared-child.tsx`) is written, and imported, then alone.
 */
export interface RootPlace {
  readonly file: string;
  readonly outDir: string;
  /** The route the root is registered by, whose guards are run wherever it renders. */
  readonly route?: string | undefined;
  /** The registered route's sharing decision, kept separate from shared children. */
  readonly sharedRoute?: boolean | undefined;
  /** The private cache the root renders inside, for a link's prefetch to carry it, where it does. */
  readonly prefetch?: PrefetchLife | undefined;
  /**
   * Of a build whose roots the deployment's cache keeps (`--prefetch-cache remote`), whether it
   * keeps this one (`rootRemote`): either way, the root hands its page the build's `expire` and
   * `forget`.
   */
  readonly remote?: { readonly kept: boolean } | undefined;
  readonly shares: boolean;
  readonly projected: boolean;
  /** Whether the route is a shell's (`ShellRegistration`): its root renders with its cached component. */
  readonly shell?: boolean | undefined;
}

/** What a root renders with of the cached component of the shared children. */
interface SharedElements {
  readonly imports: readonly string[];
  readonly given: string;
}

/** The root of a build that shares nothing, or that the deployment's cache keeps whole, as it is. */
const NO_SHARED: SharedElements = { given: 'elements', imports: [] };

/**
 * What a root renders with of the cached component of the shared children, where the build shares
 * any component: its import — under a name that neither the root's own nor a type its props name
 * takes, as the application may name either `SharedChild` — and the elements handed in with it.
 */
function sharedElements(
  names: { readonly component: string; readonly types: ReadonlySet<string> },
  { file, outDir, shares, shell = false, projected }: RootPlace,
): SharedElements {
  const taken = (name: string): boolean => name === names.component || names.types.has(name);
  const given: string[] = [];
  const imports: string[] = [];
  const add = (exported: string, key: string, module: string): void => {
    const local = unusedName(exported, taken);
    const specifier = relativeSpecifier(file, path.join(outDir, module));
    const named = local === exported ? local : `${exported} as ${local}`;
    given.push(`${key}: ${local}`);
    imports.push(`import { ${named} } from ${specifier};`);
  };
  if (shares) {
    add('SharedChild', 'sharedChild', SHARED_CHILD);
  }
  if (shell) {
    add('ShellOuter', 'shellOuter', SHELL_OUTER);
  }
  if (given.length === 0) return NO_SHARED;
  if (projected) {
    const local = unusedName('withSharedElements', taken);
    const named = local === 'withSharedElements' ? local : `withSharedElements as ${local}`;
    imports.push(`import { ${named} } from '${GENERATED_ELEMENTS}';`);
    const memo = unusedName('sharedElements$', taken);
    imports.push('', `let ${memo}: typeof elements | undefined;`);
    return { given: `elements: ${memo} ??= ${local}(elements, { ${given.join(', ')} })`, imports };
  }
  return { given: `elements: { ...elements, ${given.join(', ')} }`, imports };
}

/** The generated field for a registered route the compile proved unshared. */
function sharedRouteHint(sharedRoute: boolean | undefined): string {
  return sharedRoute === false ? 'sharedRoute: false, ' : '';
}

/**
 * The type of the props a page renders a component's root with, of a component of a parameter: the
 * type literal its parameter writes without the props it types as nodes, or the type its parameter
 * names without those TypeScript types as nodes, nor those the compile read as nodes (`RootProps`).
 */
function rootPropsType(component: Component, named: boolean): string {
  const annotation =
    component.propsType?.getText(component.sourceFile) ?? 'Readonly<Record<string, unknown>>';
  const nodes = component.props.filter((prop) => prop.node).map((prop) => literal(prop.name));
  if (named) {
    const read = nodes.length === 0 ? '' : `, ${nodes.join(' | ')}`;
    return `RootProps<${annotation}${read}>`;
  }
  return nodes.length === 0 ? annotation : `Omit<${annotation}, ${nodes.join(' | ')}>`;
}

/** What a root's entry imports of this package's `./next`. */
function rootImports(named: boolean, kept: boolean): string {
  const imported = [
    ...(kept ? ['keptRootTag', 'keptSessionOf', 'keptUserTag'] : []),
    'renderRoot',
    ...(kept ? ['requestSession'] : []),
    ...(named ? ['type RootProps'] : []),
  ];
  return `import { ${imported.join(', ')} } from '${NEXT}';`;
}

/** The names a kept root's entry gives its functions, and the build's fence it imports. */
interface KeptNames {
  readonly kept: string;
  readonly asks: string;
  readonly fence: string;
}

/** What a root's entry is made of, beside what its component says: how it is kept and rendered. */
interface RootParts {
  /** The private cache the root renders inside, where the deployment does not keep it. */
  readonly cached: ReturnType<typeof prefetchParts>;
  /** Whether the deployment's cache keeps the root, whose lifetime the prefetch's is. */
  readonly life: PrefetchLife | undefined;
  readonly named: boolean;
  /** The cached component of the shared children the root renders with, where it does. */
  readonly shared: SharedElements;
  /** The names of a kept root's entry, of which its import of the build's fence is one. */
  readonly kept?: KeptNames | undefined;
}

/** A root's entry up to its default export: its imports. */
function rootHead(compiled: CompiledComponent, place: RootPlace, parts: RootParts): string[] {
  const { file, outDir, remote } = place;
  const { component } = compiled;
  const { cached, kept, life, named, shared } = parts;
  const types = typeNames(component.propsType);
  const lines = component.modules.flatMap((module) => {
    const typed = module.bindings.filter((binding) => types.has(binding.name.text));
    return typed.map((binding) => ({ binding, from: module.written, typeOnly: true }));
  });
  const elements = relativeSpecifier(file, path.join(outDir, 'elements'));
  const serverFunctions = relativeSpecifier(file, path.join(outDir, 'server-functions'));
  const expiring = remote === undefined ? '' : 'expire, forget, ';
  const fence =
    kept === undefined
      ? []
      : [fenceImport(kept.fence, relativeSpecifier(file, path.join(outDir, KEPT_FENCE)))];
  return [
    header(`${component.id}.reactive.tsx`),
    ...(life === undefined ? cached.imports : KEPT_IMPORTS),
    rootImports(named, life !== undefined),
    ...importDeclarations(lines),
    `import { elements } from ${elements};`,
    ...fence,
    `import { ${expiring}update, view } from ${serverFunctions};`,
    ...shared.imports,
    '',
  ];
}

/**
 * The names a kept root's entry gives its functions, and the build's fence it imports, apart from
 * the names its component takes — its own, and those of the types its props name — and each other.
 */
function keptNames(taken: (name: string) => boolean): KeptNames {
  const kept = unusedName('kept', taken);
  const asks = unusedName('keptSession', (name) => taken(name) || name === kept);
  const fence = unusedName('keptFence', (name) => taken(name) || name === kept || name === asks);
  return { asks, fence, kept };
}

/**
 * A component's root entry (`<id>.root.tsx`): what a page renders it as, through the authority. A
 * page renders a root with its JSON props alone: the props that hold nodes are none of its own —
 * those its parameter's type literal types as nodes, or, where its parameter names the type of its
 * props, which the compile does not read, those TypeScript types as nodes (`RootProps`). A root
 * the deployment's cache keeps renders inside a function of its entry's own, and reads its user's
 * fence of the build's one function, which its entry imports (`emit-kept.ts`).
 */
export function emitRoot(compiled: CompiledComponent, place: RootPlace): string {
  const { prefetch, remote, route } = place;
  const { component } = compiled;
  const types = typeNames(component.propsType);
  const named = component.propsType !== undefined && !isTypeLiteralNode(component.propsType);
  const typed = component.parameter === undefined ? undefined : rootPropsType(component, named);
  const life = remote?.kept === true ? prefetch : undefined;
  // A root the deployment's cache keeps is rendered whole inside it: its shared children render
  // where they stand, as `renderRoot` renders them where the build hands no cached component.
  const shared =
    life === undefined ? sharedElements({ component: component.name, types }, place) : NO_SHARED;
  const cached = prefetchParts(life === undefined ? prefetch : undefined);
  const kept =
    life === undefined
      ? undefined
      : keptNames((name) => name === component.name || types.has(name));
  const head = rootHead(compiled, place, { cached, kept, life, named, shared });
  if (life !== undefined && kept !== undefined) {
    const root = { ...kept, id: literal(component.id), life, name: component.name, props: typed };
    return [...head, ...keptBody(root)].join('\n');
  }
  const parameter = typed === undefined ? '' : `props: ${typed}`;
  const props = typed === undefined ? 'props: {}' : 'props';
  // The route a root is registered by, whose guards are run wherever it renders.
  const eligibility = sharedRouteHint(place.sharedRoute);
  const routed = route === undefined ? '' : `route: ${literal(route)}, ${eligibility}`;
  const expiring = remote === undefined ? '' : 'expire, forget, ';
  return [
    ...head,
    `export default async function ${component.name}(${parameter}) {`,
    ...cached.body,
    `  return renderRoot({ component: ${literal(component.id)}, ${shared.given}, ${props}, ${routed}${cached.field}${expiring}update, view });`,
    '}',
    '',
  ].join('\n');
}
