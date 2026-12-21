import path from 'node:path';

import {
  type Identifier,
  isComputedPropertyName,
  isIdentifier,
  isShorthandPropertyAssignment,
  isTypeQueryNode,
  type Node,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { type CompiledComponent, relativeSpecifier } from './emit-app.ts';
import { header } from './emit-authority.ts';
import { named, type ViewNames, type ViewText } from './emit-view.ts';
import { fileLines } from './file-parts.ts';
import { type ImportBinding, importDeclarations, type ImportLine } from './imports.ts';
import { localTypeBinding } from './local-type-aliases.ts';
import { NO_AUTHORITY_SERVER } from './no-authority-runtime.ts';
import { pathsLiteral } from './object-literals.ts';
import { objectOf, partEntries, propsParameter } from './part-entries.ts';
import type { RootReadsOf } from './root-property-consumers.ts';
import { freeReads, referenceOf } from './scope.ts';
import type { Sides } from './sides.ts';
import {
  literal,
  type Rewrite,
  specifierLiteral,
  splicedFrom,
  textOf,
  unusedName,
} from './splice.ts';
import { framedChecked } from './type-checker.ts';
import { typeNames } from './type-names.ts';

/**
 * A component's root entry (`<id>.root.tsx`) of a build that runs no authority (`authority:
 * false`): a Server Component, which the application's framework renders — Next.js, or another of
 * React Server Components — that runs the component's server part as the application wrote it, its
 * JSX React's own. A component with state answers its client part there
 * (`clientPart`), which the root hands its Client Component, or the view around it
 * (`renderPart`); its states' type (`States`), which the client reads, is the root's, as it is the
 * program's of a build of the authority. A component of none is its server part alone.
 *
 * It imports what the server part reads as the component imports it, but a reactive component it
 * renders, which it imports by that component's own root — the framework renders it as any Server
 * Component, of the props it is given.
 *
 * Where the compile proved what its Client Components read of their props
 * (`root-property-consumers.ts`), it says so, of its build (`RootReads`): `renderPart` keeps the
 * props of the client part to what its client reads, and of each Client Component the server part
 * renders to what that one reads — and a root of no state hands what the server part answered to
 * `renderTree`, which does the latter — where the framework's build checked the build.
 */

/** What a root's Client Components read, of its build, which the root says. */
interface BuildReads extends RootReadsOf {
  readonly build: string;
}

/** The module of the framework a root of no authority renders its client part with. */
const NO_AUTHORITY = NO_AUTHORITY_SERVER;

/** The module the type of a component's states is imported from. */
const PROGRAM = '@arkorlab/reactive-state/program';

/** Keep the original source text in the root and the original module in the client. */
export function asWritten(): undefined {
  // No replacement.
}

/**
 * The framework's module whose reads the authority alone answers, as it renders a component or runs
 * a server operation: anywhere else, each throws.
 */
const AUTHORITY_SERVER = '@arkorlab/reactive-state/server';

/** Why a root does not import of `AUTHORITY_SERVER`. */
const AUTHORITY_ONLY =
  "is read in the authority alone, and a build that runs no authority (`--no-authority`) has none: the application's framework renders the component, where it throws. Read the request with the framework's own functions (Next.js's `cookies()` and `headers()`), or build with the authority.";

export interface NoAuthorityRootPlace {
  readonly file: string;
  readonly outDir: string;
  /** The view of the static JSX around the client, where the plan has one. */
  readonly view: ViewText | undefined;
  /** What its Client Components read, where the compile proved any. */
  readonly reads?: BuildReads | undefined;
}

/** The names a root declares or imports of its own, apart from every name of the component's. */
interface RootNames {
  readonly clientPart: string;
  readonly renderPart: string;
  readonly renderTree: string;
  readonly rootReads: string;
  readonly reads: string;
  readonly statesOf: string;
  readonly evaluate: string;
  readonly nativeInitial: string | undefined;
  readonly client: string;
  readonly selected: string;
  readonly aliases: ReadonlyMap<string, string>;
  readonly rewrite: Rewrite;
}

/**
 * The names a root gives what it declares or imports itself, none of them a name of the component's
 * — its imports, its declarations anywhere in its file, its own — nor `States`, which the root
 * exports, nor `props`, its parameter.
 */
function rootNames(component: Component, view: ViewText | undefined, seeded: boolean): RootNames {
  const chosen = new Set([component.name, 'props', 'States']);
  const source = view === undefined && !seeded ? component.declared : sourceNames(component);
  const free = (wanted: string): string => {
    const name = unusedName(
      wanted,
      (each) => chosen.has(each) || component.names.has(each) || source.has(each),
    );
    chosen.add(name);
    return name;
  };
  const aliases = new Map<string, string>();
  if ((seeded || view?.usesGlobalThis === true) && moduleBinding(component, 'globalThis')) {
    aliases.set('globalThis', free('globalThis'));
  }
  return {
    aliases,
    rewrite: rootRewrite(component, aliases),
    clientPart: free('clientPart'),
    client: free('Client'),
    selected: free('Selected'),
    evaluate: free('evaluate'),
    nativeInitial: seeded ? free('nativeInitial') : undefined,
    reads: free('reads'),
    renderPart: free('renderPart'),
    renderTree: free('renderTree'),
    rootReads: free('RootReads'),
    statesOf: free('StatesOf'),
  };
}

/** Reserve ambient reads as well as declarations for all names introduced by an inline view. */
const SOURCE_NAMES = new WeakMap<Component, ReadonlySet<string>>();

function sourceNames(component: Component): ReadonlySet<string> {
  const known = SOURCE_NAMES.get(component);
  if (known !== undefined) return known;
  const names = new Set(component.declared);
  const visit = (node: Node): void => {
    if (isIdentifier(node)) names.add(node.text);
    node.forEachChild(visit);
  };
  visit(component.fileDeclarations ? component.sourceFile : component.declaration);
  SOURCE_NAMES.set(component, names);
  return names;
}

/** Imports and the component itself share the view's scope. Locals of evaluate do not. */
function moduleBinding(component: Component, name: string): boolean {
  return (
    component.name === name ||
    component.names.get(name)?.kind === 'import' ||
    component.names.get(name)?.kind === 'file'
  );
}

export function rootViewNames(component: Component): ViewNames {
  function taken(name: string): boolean {
    return component.names.has(name) || sourceNames(component).has(name);
  }
  return {
    local: (name) => unusedName(name, taken),
    builtin: (name) => (moduleBinding(component, name) ? `globalThis.${name}` : name),
  };
}

/** Distinguish a named re-export of a namespace from the implicit global namespace. */
function symbolOf(name: Identifier): number | undefined {
  const checked = framedChecked(name);
  return checked?.checker.getSymbolAtLocation(checked.node)?.id;
}

/** A local type parameter or the language's global namespace can share a module binding's spelling. */
function refersToBinding(name: Identifier, node: Node, binding: Identifier): boolean {
  const declared = symbolOf(binding);
  const reference = symbolOf(name);
  if (declared !== undefined && reference !== undefined) return reference === declared;
  // A syntax-only compile can still tell a value read from a local type parameter.
  return isTypeQueryNode(node) || isComputedPropertyName(node) || localTypeBinding(name) === null;
}

/**
 * Only a module binding of globalThis alongside a shadowed built-in needs an alias. Read the
 * references without revalidating the component's discarded annotations. An ordinary value
 * import leaves the global namespace available to types such as globalThis.Error.
 */
function rootRewrite(component: Component, aliases: ReadonlyMap<string, string>): Rewrite {
  const local = aliases.get('globalThis');
  if (local === undefined) return asWritten;
  const replacements = new Map<Node, string>();
  const reads = [...freeReads(component.declaration)];
  if (component.fileDeclarations) {
    for (const entry of component.fileDeclarations.values()) reads.push(...entry.reads);
  }
  for (const read of reads) {
    if (read.text !== 'globalThis') continue;
    const shorthand = isShorthandPropertyAssignment(read.parent) && read.parent.name === read;
    replacements.set(read, shorthand ? `globalThis: ${local}` : local);
  }
  const binding = component.names.get('globalThis');
  const declaration =
    binding?.kind === 'import' ? binding.binding.name : component.declaration.name;
  if (declaration !== undefined) {
    const visit = (node: Node): void => {
      const reference = referenceOf(node);
      if (reference?.text === 'globalThis' && refersToBinding(reference, node, declaration)) {
        replacements.set(reference, local);
      }
      node.forEachChild(visit);
    };
    visit(component.fileDeclarations ? component.sourceFile : component.declaration);
  }
  return (node) => replacements.get(node);
}

/** Keep the selected component at module scope, including any registered client override. */
function rootClient(view: ViewText | undefined, names: RootNames, stem: string) {
  if (view === undefined) {
    return {
      imports: [`import ${names.client} from ${specifierLiteral(stem)};`],
      lines: [],
      entry: names.client,
    };
  }
  const lines = [view.declaration, ''];
  if (view.registration === undefined) return { imports: view.imports, lines, entry: view.name };
  lines.push(`const ${names.selected} = ${view.registration};`, '');
  return { imports: view.imports, lines, entry: names.selected };
}

/** An import the root needs at runtime or for its types. */
interface RootImport {
  readonly binding: ImportBinding;
  readonly value: boolean;
}

/** The component's imports its root imports: what the server part reads, and the props' types. */
function rootImports(component: Component, sides: Sides): RootImport[] {
  const { refs } = sides;
  const types = typeNames(component.propsType);
  const imports: RootImport[] = [];
  const bindings = component.modules.flatMap((module) => module.bindings);
  for (const binding of bindings) {
    const name = binding.name.text;
    const referenced =
      refs.components.has(name) || refs.modules.has(name) || refs.actions.has(name);
    const value =
      !binding.typeOnly &&
      (referenced ||
        sides.authority.values.has(name) ||
        sides.file?.authority.imports.values.has(name) === true);
    if (
      value ||
      sides.authority.types.has(name) ||
      sides.file?.authority.imports.types.has(name) === true ||
      types.has(name)
    ) {
      imports.push({ binding, value });
    }
  }
  return imports;
}

/** Request helpers in the framework's server entry run only in the authority. */
export function refuseAuthorityImports({ component, sides }: CompiledComponent): void {
  for (const { binding, value } of rootImports(component, sides)) {
    if (value && binding.module.specifier === AUTHORITY_SERVER) {
      component.fail(
        `\`${binding.name.text}\` of \`${AUTHORITY_SERVER}\` ${AUTHORITY_ONLY}`,
        binding.name,
      );
    }
  }
}

/** Resolve reactive components to their generated roots. Keep ordinary imports as written. */
function importsOf(component: Component, sides: Sides, place: NoAuthorityRootPlace): ImportLine[] {
  return rootImports(component, sides).map(({ binding, value }) => {
    const { target } = binding.module;
    const root =
      value && target.kind === 'component' && target.id !== undefined
        ? relativeSpecifier(place.file, path.join(place.outDir, `${target.id}.root.tsx`))
        : undefined;
    return { binding, from: root ?? binding.module.written, typeOnly: !value };
  });
}

/**
 * Check the selected value before it can enter the part. In particular never inspect an object
 * for fields, enumerate it, or let React treat a returned function as a lazy initializer.
 */
function initialGuard(name: string | undefined): readonly string[] {
  if (name === undefined) return [];
  return [
    `function ${name}<T>(value: T, key: string): T {`,
    '  if (value === null || typeof value === "string" || typeof value === "boolean" ||',
    '      (typeof value === "number" && globalThis.Number.isFinite(value))) return value;',
    '  throw new globalThis.TypeError("The initial value of useState for " + key + " must be a string, finite number, boolean or null.");',
    '}',
    '',
  ];
}

/** The server part, as the component writes it, and its client part, answered as the root's. */
function evaluateBody(compiled: CompiledComponent, names: RootNames): readonly string[] {
  const { component, sides } = compiled;
  const { sourceFile } = component;
  const server = component.server
    .map((statement) => splicedFrom(statement, statement.pos, sourceFile, names.rewrite))
    .join('')
    .replace(/^\n+/u, '');
  const lines = server === '' ? [] : [server];
  if (component.render === undefined) {
    return lines;
  }
  const { indent, inner, props, slots, states } = partEntries(
    component,
    sides,
    names.rewrite,
    names.nativeInitial,
  );
  return [
    ...lines,
    `${indent}return ${names.clientPart}({`,
    `${inner}props: ${objectOf(props, inner)},`,
    `${inner}states: ${objectOf(states, inner)},`,
    `${inner}slots: ${objectOf(slots, inner)},`,
    `${indent}});`,
  ];
}

/** `reads`, as the root's constant of them writes them. */
function readsLiteral(reads: BuildReads, names: RootNames): string {
  const entries = [`build: ${literal(reads.build)}`];
  if (reads.props !== undefined) {
    entries.push(`props: ${pathsLiteral(reads.props)}`);
  }
  if (reads.elements.size > 0) {
    const elements = [...reads.elements].map(
      ([name, paths]) => `[${names.aliases.get(name) ?? name}, ${pathsLiteral(paths)}]`,
    );
    entries.push(`elements: [${elements.join(', ')}]`);
  }
  return `{ ${entries.join(', ')} }`;
}

/** The declaration of the constant of `reads` a root names `names.reads`, none of none. */
function readsLines(reads: BuildReads | undefined, names: RootNames): readonly string[] {
  return reads === undefined
    ? []
    : [`const ${names.reads}: ${names.rootReads} = ${readsLiteral(reads, names)};`, ''];
}

/** How a root calls `evaluate` of the props it is given, and what it types them by. */
interface Evaluation {
  readonly given: string;
  readonly answered: string;
}

function evaluation(component: Component, names: RootNames): Evaluation {
  const typed =
    component.propsType === undefined
      ? `Parameters<typeof ${names.evaluate}>[0]`
      : textOf(component.propsType, component.sourceFile, names.rewrite);
  const given = component.parameter === undefined ? '' : `props: ${typed}`;
  const awaited = component.isAsync ? 'await ' : '';
  const answered = `${awaited}${names.evaluate}(${component.parameter === undefined ? '' : 'props'})`;
  return { answered, given };
}

/**
 * The root of a component of no state: its server part alone; or, where a Client Component it
 * renders reads less than whole props, its server part as `evaluate`, whose answer the root hands
 * `renderTree`.
 */
function serverRoot(
  compiled: CompiledComponent,
  parts: { readonly imports: readonly string[]; readonly parameter: string },
  names: RootNames,
  reads: BuildReads | undefined,
): string {
  const { component } = compiled;
  const asynchronous = component.isAsync ? 'async ' : '';
  const body = evaluateBody(compiled, names);
  if (reads === undefined || reads.elements.size === 0) {
    return [
      header(`${component.id}.reactive.tsx`),
      ...parts.imports,
      ...fileLines(compiled.sides.file?.authority, names.rewrite),
      '',
      `export default ${asynchronous}function ${component.name}(${parts.parameter}) {`,
      ...body,
      '}',
      '',
    ].join('\n');
  }
  const { answered, given } = evaluation(component, names);
  return [
    header(`${component.id}.reactive.tsx`),
    `import { ${named('renderTree', names.renderTree)}, type ${named('RootReads', names.rootReads)} } from '${NO_AUTHORITY}';`,
    ...parts.imports,
    ...fileLines(compiled.sides.file?.authority, names.rewrite),
    '',
    `${asynchronous}function ${names.evaluate}(${parts.parameter}) {`,
    ...body,
    '}',
    '',
    ...readsLines(reads, names),
    `export default ${asynchronous}function ${component.name}(${given}) {`,
    `  return ${names.renderTree}(${answered}, ${names.reads});`,
    '}',
    '',
  ].join('\n');
}

/** A component's root entry, of a build that runs no authority, as `place` says it is written. */
export function emitNoAuthorityRoot(
  compiled: CompiledComponent,
  place: NoAuthorityRootPlace,
): string {
  const { component, sides } = compiled;
  const { reads } = place;
  const names = rootNames(component, place.view, sides.initials.size > 0);
  const imports = importDeclarations(
    importsOf(component, sides, place).map((line) => {
      const local = names.aliases.get(line.binding.name.text);
      return local === undefined ? line : { ...line, local };
    }),
  );
  // Of a component of no parameter, none: the root calls `evaluate` itself, and the name the
  // authority's program gives the props it is handed (`_props`) may be one the server part declares.
  const parameter =
    component.parameter === undefined ? '' : propsParameter(component, sides, names.rewrite);
  if (component.render === undefined) {
    return serverRoot(compiled, { imports, parameter }, names, reads);
  }
  const asynchronous = component.isAsync ? 'async ' : '';
  const body = evaluateBody(compiled, names);
  const name = component.id.slice(component.id.lastIndexOf('/') + 1);
  const client = rootClient(place.view, names, `./${name}.client`);
  const { answered, given } = evaluation(component, names);
  const runtime = [
    named('clientPart', names.clientPart),
    named('renderPart', names.renderPart),
    ...(reads === undefined ? [] : [`type ${named('RootReads', names.rootReads)}`]),
  ];
  return [
    header(`${component.id}.reactive.tsx`),
    `import { ${runtime.join(', ')} } from '${NO_AUTHORITY}';`,
    `import type { ${named('StatesOf', names.statesOf)} } from '${PROGRAM}';`,
    ...imports,
    ...client.imports,
    ...fileLines(sides.file?.authority, names.rewrite),
    '',
    ...initialGuard(names.nativeInitial),
    `${asynchronous}function ${names.evaluate}(${parameter}) {`,
    ...body,
    '}',
    '',
    ...client.lines,
    `export type States = ${names.statesOf}<typeof ${names.evaluate}>;`,
    '',
    ...readsLines(reads, names),
    `export default ${asynchronous}function ${names.aliases.get(component.name) ?? component.name}(${given}) {`,
    `  return ${names.renderPart}(${[client.entry, literal(component.id), answered, ...(reads === undefined ? [] : [names.reads])].join(', ')});`,
    '}',
    '',
  ].join('\n');
}
