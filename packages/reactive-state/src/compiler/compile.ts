import path from 'node:path';

import {
  type Identifier,
  isFunctionTypeNode,
  isIdentifier,
  isPropertySignatureDeclaration,
  isStringLiteral,
  isTypeLiteralNode,
} from 'typescript/ast';

import { analyzeComponent, type Component, type TopLevel } from './analyze.ts';
import { browserImportsAllowed } from './browser-build.ts';
import { clientConstantPlacement } from './client-constant-placement.ts';
import { clientRegions } from './client-regions.ts';
import { clientSubtree, fragmentSlotBoundary, returnedMarkup } from './client-subtree.ts';
import { clientHookSource } from './compiled-hook-imports.ts';
import { bindingsOf } from './component-bindings.ts';
import { ComponentDependencies } from './component-dependencies.ts';
import type { DatabaseExport } from './database-handle.ts';
import { directClientInput } from './direct-state-inputs.ts';
import type { CompiledComponent } from './emit-app.ts';
import { failIn, ReactiveCompileError } from './errors.ts';
import { fieldConstantPlacement } from './field-constant-placement.ts';
import { fieldFormInputs } from './field-form-inputs.ts';
import { fieldFormRegion } from './field-form-region.ts';
import { type Held, heldThroughHooks } from './hook-items.ts';
import type { HookModules } from './hooks.ts';
import { typeAtReads } from './inferred-capture-type.ts';
import { isRenderedChild } from './jsx.ts';
import type { Modules } from './modules.ts';
import { nativePlacement } from './no-authority-initials.ts';
import { projectClientInput } from './project-client-input.ts';
import { publicBoundaryPlan } from './public-boundaries.ts';
import { subscribeReadOnlyTail } from './read-only-tail.ts';
import { checkRenderInputs } from './render-inputs.ts';
import { resolveSides, type Sides } from './sides.ts';
import { literal } from './splice.ts';
import { functionOf } from './statements.ts';
import { constantType, propType, startedType, type TypeScope } from './types.ts';
import type { CaptureType } from './update.ts';
import { collectWrites, type Owner, updaterId, type Writes } from './updaters.ts';

/**
 * One component, compiled: read, its sides told apart, and what its setters write registered —
 * with the hooks it calls, which are read once for every component that calls them.
 */

export interface ComponentContext {
  readonly authority: boolean;
  readonly database: DatabaseExport | undefined;
  readonly modules: Modules;
  readonly hooks: HookModules;
  readonly regionRuntime?: (component: Component) => boolean;
  readonly reactJsx: boolean;
}

/**
 * The generated parent and its copied hooks must use the runtime whose render behavior we proved —
 * of a build of no `app` directory too, whose bundler a standalone compile cannot tell
 * (`browserImportsAllowed`).
 */
export function regionRuntimeFor(
  project: { readonly appDir?: string | undefined; readonly outDir: string },
  modules: Modules,
  config: string,
): (component: Component) => boolean {
  let ordinary: boolean | undefined;
  return ({ id, states }) => {
    ordinary ??= browserImportsAllowed(project);
    if (!ordinary) return false;
    const client = path.resolve(project.outDir, `${id}.client.tsx`);
    if (modules.projectedConfig(client) !== config) return false;
    const copies = new Set(
      states.flatMap((state) => (state.kind === 'hook' ? [state.hook.module] : [])),
    );
    if (copies.size === 0) return modules.usesPackageReact(config, client, client);
    for (const module of copies) {
      // A two-item tuple cannot have a projected hook copy: projection requires omitted items.
      const hook = path.resolve(project.outDir, module.id + path.extname(module.file));
      if (
        modules.projectedConfig(hook) !== config ||
        !modules.usesPackageReact(config, client, hook)
      )
        return false;
    }
    return true;
  };
}

export function compileComponent(file: string, context: ComponentContext): CompiledComponent {
  const { hooks, modules } = context;
  const parsed = modules.parse(file, true);
  const fail = failIn(parsed.sourceFile, parsed.name);
  const id =
    modules.idOf(file, 'component') ?? fail("A component is in the compile's source directory.");
  const original = analyzeComponent({
    allowFileDeclarations: !context.authority,
    classify: (specifier) => modules.targetOf(specifier, file),
    fail,
    fileName: parsed.name,
    hookOf: (binding) => hooks.hookOf(binding),
    id,
    sourceFile: parsed.sourceFile,
  });
  const native = context.authority ? undefined : nativePlacement(original);
  if (native?.kind === 'initial') return compileParts(native.component, file, context);

  // Preserve every accepted split. If inference cannot compile the whole component, including
  // its setters and captures, report the same diagnostic as the original split.
  try {
    return compileParts(original, file, context);
  } catch (originalError) {
    if (!(originalError instanceof ReactiveCompileError) || original.render === undefined) {
      throw originalError;
    }
    try {
      const placed =
        native?.component ??
        fieldConstantPlacement(clientConstantPlacement(original), context.database);
      if (placed !== original) return compileParts(placed, file, context);
    } catch (error) {
      if (!(error instanceof ReactiveCompileError)) throw error;
    }
    throw originalError;
  }
}

function compileParts(
  component: Component,
  file: string,
  context: ComponentContext,
): CompiledComponent {
  const sides = resolveSides({ component, file, modules: context.modules });
  checkKeys(sides, component);
  const writes = collectWrites(ownerOf(component, sides));
  checkRenderInputs(component, sides, writes);
  const written = new Set(
    [...writes.updaters.values()].flatMap((registered) => [...registered.keys]),
  );
  const writable = sides.evaluated.map((state) => state.key).filter((key) => written.has(key));
  for (const module of component.modules) {
    for (const binding of module.bindings) {
      const name = binding.name.text;
      if (
        binding.typeOnly ||
        (!sides.browser.values.has(name) &&
          sides.file?.browser.values.has(name) !== true &&
          !sides.refs.modules.has(name))
      )
        continue;
      const source = clientHookSource(binding, context.modules);
      if (source !== undefined) context.hooks.moduleOf(source);
    }
  }
  // The old comparison plan cannot place effects or control dependencies.
  // In either case compare the generic search with the unsplit client.
  const useShapes =
    context.reactJsx && component.effects.length === 0 && component.render?.controls.length === 0;
  const plan = useShapes
    ? planBoundaries(component, sides, writes, context)
    : { subtree: undefined, regions: undefined };
  return {
    component,
    directInput: useShapes ? directClientInput(component, sides, plan.subtree) : undefined,
    sides,
    ...plan,
    updaters: writes.updaters,
    writable,
    writes,
  };
}

/** Local-only owners and the existing single-state splits retain their original admission. */
function needsRegionRuntime(sides: Sides): boolean {
  const [entry] = sides.evaluated;
  if (entry === undefined) return false;
  if (sides.evaluated.length > 1 || sides.sites.length > 1 || entry.state.kind === 'hook')
    return true;
  // A single direct state could already stay with its seed prop, or with a site reading its literal.
  if (sides.sites.length === 0) return !isIdentifier(entry.input);
  return isIdentifier(entry.input);
}

/** Choose the Flight input first, then plan private state owners inside the selected client. */
function planBoundaries(
  component: Component,
  sides: Sides,
  writes: Writes,
  { database, regionRuntime }: ComponentContext,
) {
  // The input and private-owner proofs share one index if either needs it.
  let graph: ComponentDependencies | undefined;
  const getGraph = (): ComponentDependencies =>
    (graph ??= new ComponentDependencies(component, sides, writes));
  let verified: boolean | undefined;
  const verifyRuntime = (): boolean => (verified ??= regionRuntime?.(component) === true);
  const regionsOf = (cut: CompiledComponent['subtree']) => {
    const regions = clientRegions(component, sides, cut, { getGraph, verifyRuntime });
    if (regions !== undefined && needsRegionRuntime(sides) && !verifyRuntime()) return;
    return regions;
  };
  let subtree = clientSubtree(component, sides, { database, getGraph });
  let resolveClient = false;
  if (subtree === undefined) {
    const plan = fixedSlotPlan(component, sides, getGraph, regionsOf);
    if (plan !== undefined) return plan;
    // Moving a public boundary can pull a private hook back into the parent and make a
    // previously independent update render its siblings. Keep the proven private layout.
    const regions = regionsOf(undefined);
    if (regions !== undefined) return { subtree, regions };
    const root = returnedMarkup(component);
    if (root !== undefined) subtree = publicBoundaryPlan(component, sides, root, getGraph);
    if (subtree === undefined) return { subtree, regions };
    resolveClient = true;
  } else if (subtree.kind === 'private' && subtree.tail !== undefined) {
    subtree = {
      kind: 'private',
      tail: subscribeReadOnlyTail(component, sides, subtree.tail, { database, getGraph }),
    };
  } else if (subtree.kind === 'siblings' && fieldFormInputs(component, sides, subtree, database)) {
    const fieldForm = fieldFormRegion(component, sides, subtree.children, getGraph);
    subtree = { ...subtree, input: 'props-and-states', ...(fieldForm && { fieldForm }) };
  } else {
    subtree = projectClientInput(component, sides, subtree, getGraph);
  }
  return { subtree, regions: regionsOf(subtree), resolveClient };
}

/** Move the fixed slot to the shell only when its adjacent client drops the whole part from Flight.
 * For a sibling span each rendered child must have its own proven, updating private owner. */
function fixedSlotPlan(
  component: Component,
  sides: Sides,
  getGraph: () => ComponentDependencies,
  regionsOf: (subtree: CompiledComponent['subtree']) => CompiledComponent['regions'],
) {
  const candidate = fragmentSlotBoundary(component, sides);
  if (candidate === undefined) return;
  const subtree = projectClientInput(component, sides, candidate, getGraph);
  if ((subtree?.kind !== 'element' && subtree?.kind !== 'siblings') || subtree.input !== 'none')
    return;
  const regions = regionsOf(subtree);
  if (subtree.kind === 'siblings') {
    const children = subtree.children.filter(isRenderedChild);
    if (
      regions?.length !== children.length ||
      regions.some(
        (region, index) =>
          region.children.length !== 1 || region.children.at(0) !== children[index],
      )
    )
      return;
    return { subtree: { ...subtree, emptySiblings: children.length - 1 }, regions };
  }
  return { subtree, regions };
}

/** Refuses two states of one key: two hooks of one name, called by one component. */
function checkKeys(sides: Sides, component: Component): void {
  const seen = new Set<string>();
  for (const state of sides.evaluated) {
    if (seen.has(state.key)) {
      component.fail(
        `Two states of the component are keyed \`${state.key}\`: each hook a component calls is named by a name of its own.`,
        state.state.statement,
      );
    }
    seen.add(state.key);
  }
}

/**
 * The component's browser part, as what its setters write is read from it: the setters of the states
 * the authority starts. A local state's setter is React's, which the page alone applies, whatever it
 * is called with, and registers nothing; it is called from a handler alone all the same.
 */
function ownerOf(component: Component, sides: Sides): Owner {
  const evaluated = new Set(sides.evaluated.map((state) => state.key));
  const held = heldThroughHooks(component.states);
  for (const entry of sides.evaluated) {
    if (entry.kind !== 'subscription') continue;
    const { state, key } = entry;
    if (state.kind === 'state' && state.setter !== undefined) {
      const set = updaterId(component.id, key, 'set');
      const setter = { key, set, site: key, type: undefined };
      held.setters.set(
        state.setter.text,
        entry.lookup === 'local' ? { ...setter, local: true } : setter,
      );
    }
  }
  const typing: Typing = {
    component,
    evaluated,
    scope: { names: component.names, sourceFile: component.sourceFile },
  };
  return {
    bindings: bindingsOf(component),
    captureType: (identifier, reads) => {
      return (
        captureType(identifier, typing, reads) ??
        component.fail(
          `\`${identifier.text}\` is captured by an update, which the authority types by the value's type: annotate it with one of the component's own imports or of the language's — \`const step: number = …\`.`,
          identifier,
        )
      );
    },
    declaration: component.declaration,
    declared: component.declared,
    declaring: component.declaring,
    fail: component.fail,
    holdsFunction: (identifier) => holdsFunction(identifier, component, held),
    id: component.id,
    items: new Map(),
    names: component.names,
    reads: sides.browser.values,
    setters: held.setters,
    sites: held.sites,
    sourceFile: component.sourceFile,
    writing: held.writing,
  };
}

interface Typing {
  readonly component: Component;
  readonly evaluated: ReadonlySet<string>;
  readonly scope: TypeScope;
}

/** The type of a value of the component's an update captures, as the authority's program writes it. */
function captureType(
  identifier: Identifier,
  typing: Typing,
  reads: readonly Identifier[],
): CaptureType | undefined {
  const declared = declaredCapture(identifier, typing);
  // A closure can narrow its inputs independently of the render block containing it.
  if (declared !== undefined)
    return { type: typeAtReads(reads, 'refinement', declared) ?? declared };
  // A client binding can become portable after narrowing at the use. Moving a
  // server constant for display cannot turn it into a client declaration.
  const { component } = typing;
  const { bindingAt, definitions } = bindingsOf(component);
  const name = bindingAt.get(identifier);
  const definition = name && definitions.get(name);
  if (!definition || !component.firstClient || definition.pos < component.firstClient.pos) return;
  const local = component.render?.controls.includes(definition);
  const inferred = typeAtReads(reads, local === true ? 'capture' : 'narrowedCapture');
  return inferred === undefined ? undefined : { type: inferred, checkAtCall: true };
}

/** A use without a narrower type keeps the type of the original binding. */
function declaredCapture(identifier: Identifier, typing: Typing): string | undefined {
  const { component, evaluated, scope } = typing;
  const entry: TopLevel | undefined = component.names.get(identifier.text);
  if (entry?.kind === 'prop') {
    return propType(component.propsType, entry.prop.name, scope);
  }
  if (entry?.kind === 'state') {
    const key = entry.state.value.text;
    return evaluated.has(key) ? `States[${literal(key)}]` : startedType(entry.state, scope);
  }
  if (entry?.kind === 'hooked') {
    const item = entry.call.hook.items.get(entry.item);
    const value = item?.value;
    const key = value === undefined ? undefined : `${entry.call.prefix}${value}`;
    return key !== undefined && evaluated.has(key) ? `States[${literal(key)}]` : item?.nativeType;
  }
  return entry?.kind === 'constant'
    ? constantType(entry.declaration, identifier.text, scope)
    : undefined;
}

/** Whether a name of the component's holds a function, which an update captures none of. */
function holdsFunction(identifier: Identifier, component: Component, held: Held): boolean {
  if (held.setters.has(identifier.text) || held.writing.has(identifier.text)) {
    return true;
  }
  const entry = component.names.get(identifier.text);
  if (entry?.kind === 'constant') {
    return functionOf(entry.declaration) !== undefined;
  }
  const { propsType } = component;
  if (propsType !== undefined && entry?.kind === 'prop' && isTypeLiteralNode(propsType)) {
    const member = propsType.members.find((each) => {
      return (
        isPropertySignatureDeclaration(each) &&
        (isIdentifier(each.name) || isStringLiteral(each.name)) &&
        each.name.text === entry.prop.name
      );
    });
    return (
      member !== undefined &&
      isPropertySignatureDeclaration(member) &&
      member.type !== undefined &&
      isFunctionTypeNode(member.type)
    );
  }
  return entry?.kind === 'setter';
}
