import type { Identifier, Node } from 'typescript/ast';

import type { Component, OwnedState, Prop } from './analyze.ts';
import {
  below,
  codeUnit,
  holds,
  type LegalityContext,
  type PlanReading,
  standsIn,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import { handedTo, type PlanContext, type Unit } from './boundary-plan.ts';
import { bindingsOf } from './component-bindings.ts';
import { ComponentDependencies, implicitOwner } from './component-dependencies.ts';
import { readOnce } from './read-once.ts';

/**
 * The hygiene of a plan (`boundary-legality.ts`): each free read of a unit's code — its statements,
 * its JSX, the element props it makes for the units it renders — names, by its binding
 * (`ComponentBindings`), something the unit runs itself, is handed or imports: a prop of what the
 * view or the host hands it, or of the part; the value of a state a unit above it holds; an import.
 * What the authority evaluates — a state's input it subscribes to, a slot, a site — is no code of
 * the unit's. So does each read in a type (`typeof total`), which no dependency follows: of a
 * prop, one the plan names the type of in its place too (`Lowering.typeOnly`); of a state's value
 * a unit above holds, only where the unit reads it as a value too, which hands it (`handedTo`) —
 * a client declares no value it is not handed. And each statement a site sends a value of — the
 * client writes it at the site, read of no name there (`ComponentDependencies`) — the unit that
 * renders the site runs, or is handed its state's value. And a unit whose code may observe its
 * scope as a whole — a direct `eval`, which reads a name of a string no binding tells
 * (`eval('pinned')`), `arguments`, `this`, `with`, a read of `part` of no binding
 * (`hasOpaqueScope`) — is the plan's only unit: beside another, it would read what the other runs,
 * or a prop its own code does not name, which one of several units is not given.
 */

/** The nodes no unit's code holds, though a unit's run does: what the authority evaluates of it. */
function authorityNodes(context: PlanContext): ReadonlySet<Node> {
  const { sides } = context;
  const nodes: Node[] = [
    ...sides.slots.map((slot) => slot.unit),
    ...sides.sites.map((site) => site.element),
  ];
  const evaluated = new Set<OwnedState>(sides.evaluated.map((each) => each.state));
  for (const state of context.component.states) {
    if (state.kind === 'hook') {
      nodes.push(...state.call.arguments.filter((_, at) => state.hook.feeds.has(at)));
    } else if (evaluated.has(state)) nodes.push(...state.call.arguments);
  }
  return new Set(nodes);
}

/** Whether `unit` is handed the prop of `name`: by the view or the host, or of the part. */
function handedProp(reading: PlanReading, unit: Unit, name: string): boolean {
  const input = unit.exported?.input;
  if (input === undefined) {
    const { context, plan } = reading;
    return handedTo(plan, unit, context).some((each) => each.kind === 'part');
  }
  switch (input.kind) {
    case 'part': {
      return !input.withoutProps.includes(name);
    }
    case 'props-and-states': {
      return true;
    }
    case 'scalars': {
      return input.props.some((prop) => prop.name === name);
    }
    case 'none':
    case 'states': {
      return false;
    }
  }
}

/** A read of the component's code, of no node the authority evaluates. */
interface ScopeRead {
  readonly binding: Identifier;
  readonly read: Node;
  /** The statement or the prop that defines the binding. */
  readonly definition: Node;
  /** The prop it names; none of what a statement declares. */
  readonly prop: Prop | undefined;
  /** Whether it stands in a type. */
  readonly type: boolean;
  /** Whether the binding is a state's value. */
  readonly value: boolean;
}

/** Each read of `context`'s component's code, in its values and then in its types. */
const scopeReads = readOnce((context: LegalityContext): readonly ScopeRead[] => {
  const { component } = context;
  const evaluated = authorityNodes(context);
  const { bindingAt, definitions, typeAt } = bindingsOf(component);
  const values = new Set<Node>(
    component.states.flatMap((state) => (state.kind === 'state' ? [state.value] : [])),
  );
  const props = new Map<Node, Prop>(component.props.map((prop) => [prop.element, prop]));
  const readsIn = (reads: ReadonlyMap<Node, Identifier>, type: boolean): readonly ScopeRead[] => {
    return [...reads].flatMap(([read, binding]) => {
      const definition = definitions.get(binding);
      if (definition === undefined || standsIn(evaluated, read)) return [];
      const prop = props.get(definition);
      return [{ binding, definition, prop, read, type, value: values.has(binding) }];
    });
  };
  return [...readsIn(bindingAt, false), ...readsIn(typeAt, true)];
});

/** What a read names beside its binding: what a unit is handed of it, beside what it runs. */
interface Named {
  /** Whether it is a state's value the unit is handed by a unit above, which holds it. */
  readonly handed: boolean;
  /** Whether it is a prop the plan names the type of in its place (`Lowering.typeOnly`). */
  readonly typed: boolean;
}

/** Why `unit` may not read what `read` names; none where it may. */
function unhanded(
  reading: PlanReading,
  unit: Unit,
  { binding, definition, prop }: ScopeRead,
  { handed, typed }: Named,
): string | undefined {
  if (prop !== undefined) {
    return typed || handedProp(reading, unit, prop.name)
      ? undefined
      : `reads \`${prop.name}\`, a prop it is not handed`;
  }
  const name = binding.text;
  const owner = codeUnit(reading, definition);
  if (owner === unit.id) return undefined;
  if (owner === undefined) return `reads \`${name}\`, which no unit runs`;
  if (handed && below(reading, unit.id, owner)) return undefined;
  return `reads \`${name}\`, which unit ${String(owner)} runs and does not hand it`;
}

/** Whether `node` declares a state's value, which a unit below the one that runs it is handed. */
function declaresValue(component: Component, node: Node): boolean {
  return component.states.some((state) => state.kind === 'state' && state.statement === node);
}

/** The dependencies of a component, of which a check reads what its sites send. */
const dependenciesOf = readOnce(
  ({ component, sides }: LegalityContext) => new ComponentDependencies(component, sides),
);

/**
 * The violations of the values each site sends, of the unit that renders it: each statement they
 * reach, run by it, or of a state's value a unit above it holds.
 */
function sentViolations(reading: PlanReading): readonly Violation[] {
  const { component, sides } = reading.context;
  if (sides.sites.length === 0) return [];
  const graph = dependenciesOf(reading.context);
  const found: Violation[] = [];
  for (const site of sides.sites) {
    const at = codeUnit(reading, site.element);
    if (at === undefined) continue;
    for (const sent of graph.dependenciesOf(site.element, 'browser')) {
      const owner = reading.index.statements.get(sent);
      if (owner === undefined || owner === at) continue;
      if (declaresValue(component, sent) && below(reading, at, owner)) continue;
      const reason = `sends a value of what unit ${String(owner)} runs and does not hand it`;
      found.push(violationOf('hygiene', at, site.element, reason));
    }
  }
  return found;
}

/**
 * The nodes of `context`'s component that may observe the scope they stand in as a whole — a read
 * of `eval` or `part` that names no binding, `arguments`, `this`, `with` (`hasOpaqueScope`'s) — but
 * for what the authority evaluates, which is no unit's code.
 */
export function scopeObservers(context: PlanContext): readonly Node[] {
  const { component } = context;
  const { implicit } = bindingsOf(component);
  const evaluated = authorityNodes(context);
  const found: Node[] = [];
  const pending: Node[] = [...(component.declaration.body?.statements ?? [])];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const observes = implicit.has(node) || implicitOwner(node);
    if (observes && !standsIn(evaluated, node)) found.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/**
 * The nodes of `context`'s component that may observe the scope they stand in (`scopeObservers`).
 */
const observersOf = readOnce((context: LegalityContext) => scopeObservers(context));

/**
 * Whether `unit` is handed the value `binding` of a state holds, by the unit above that holds it: a
 * value its code reads, not in a type alone (`handedTo`).
 */
function readsValue(reading: PlanReading, unit: Unit, binding: Identifier): boolean {
  const reads = bindingsOf(reading.context.component).reads.get(binding) ?? [];
  return [...reads].some((read) => below(reading, codeUnit(reading, read), unit.id));
}

/**
 * The violations of a scope parted: each unit whose code may observe its scope as a whole
 * (`scopeObservers`), of a plan of more units than it.
 */
function partedViolations(reading: PlanReading): readonly Violation[] {
  if (reading.plan.units.length < 2) return [];
  const found = new Map<number, Violation>();
  for (const node of observersOf(reading.context)) {
    const unit = codeUnit(reading, node);
    if (unit === undefined || found.has(unit)) continue;
    const reason = 'may observe its scope as a whole, which other units part';
    found.set(unit, violationOf('hygiene', unit, node, reason));
  }
  return [...found.values()];
}

/** The violations of the plan's hygiene. */
export function scopeViolations(reading: PlanReading): readonly Violation[] {
  const typed = [
    ...reading.plan.lowering.typeOnly.keys(),
    ...(reading.context.sides.browser.queries?.keys() ?? []),
  ];
  const found: Violation[] = [];
  for (const each of scopeReads(reading.context)) {
    const { binding, read, type, value } = each;
    const at = codeUnit(reading, read);
    const unit = at === undefined ? undefined : reading.plan.units[at];
    if (unit === undefined) continue;
    const wrong = unhanded(reading, unit, each, {
      handed: value && (!type || readsValue(reading, unit, binding)),
      typed: type && typed.some((query) => holds(query, read)),
    });
    if (wrong !== undefined)
      found.push(violationOf('hygiene', at, read, type ? `${wrong}, in a type` : wrong));
  }
  return [...found, ...sentViolations(reading), ...partedViolations(reading)];
}
