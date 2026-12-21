import {
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxSelfClosingElement,
  type JsxAttributes,
  type JsxElement,
  type JsxSelfClosingElement,
  type Node,
} from 'typescript/ast';

import type { Component, OwnedState } from './analyze.ts';
import {
  codeUnit,
  type PlanReading,
  returnedRoots,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import { type BoundaryPlan, type PlanContext, statementNode, within } from './boundary-plan.ts';
import { bindingsOf } from './component-bindings.ts';
import { importedControl } from './controlled-fields.ts';
import { stateSource } from './plan-boundary-claim.ts';
import { readOnce } from './read-once.ts';
import type { StateDeclaration } from './statements.ts';

/**
 * The controlled fields and the admission of a plan (`boundary-legality.ts`): every controlled
 * field — a host React restores the value of after a form's reset, or an imported control
 * (`importedControl`), given its value or its check — rendered by one unit, which runs the
 * statements each value reads; and what the build admits of a unit: the runtime a moved state
 * renders with, beside a state the authority evaluates (`regionRuntimeFor`), React's own package
 * for a lowered state, which a subscription of its unit keeps current.
 */

/**
 * The hosts whose value React restores after a form's reset, as their value or check controls it.
 */
const CONTROLLED_HOSTS: ReadonlySet<string> = new Set(['input', 'select', 'textarea']);

/** The attributes that control a field's value. */
const CONTROLLING: ReadonlySet<string> = new Set(['checked', 'value']);

/** The expressions `attributes` control a field's value with. */
function controls(attributes: JsxAttributes): readonly Node[] {
  return attributes.properties.flatMap((attribute) => {
    if (!isJsxAttribute(attribute) || !isIdentifier(attribute.name)) return [];
    const { initializer } = attribute;
    const value =
      initializer !== undefined && isJsxExpression(initializer)
        ? initializer.expression
        : undefined;
    return value !== undefined && CONTROLLING.has(attribute.name.text) ? [value] : [];
  });
}

/**
 * What controls `node`'s value, of a controlled field of `component`'s; none of another node. The
 * generic planner asks it too, to keep the fields together (`plan-boundary-cut.ts`).
 */
export function fieldValues(node: Node, component: Component): readonly Node[] {
  if (!isJsxElement(node) && !isJsxSelfClosingElement(node)) return [];
  const opening: JsxElement['openingElement'] | JsxSelfClosingElement = isJsxElement(node)
    ? node.openingElement
    : node;
  const tag = opening.tagName;
  const host = isIdentifier(tag) && CONTROLLED_HOSTS.has(tag.text);
  const control = isJsxSelfClosingElement(node) && importedControl(node, component);
  return host || control ? controls(opening.attributes) : [];
}

/**
 * The violations of a controlled field's unit, `unit`, that some state's change renders not: each
 * state of the component's (`stateSource`) its unit or a unit above it runs, so that whatever
 * renders again renders the fields again, which restores what a native form reset took of them
 * (the package README, "Form fields … stay with their original owner").
 */
function restoredViolations(reading: PlanReading, unit: number | undefined): readonly Violation[] {
  if (unit === undefined) return [];
  const { plan } = reading;
  const found: Violation[] = [];
  for (const [statement, owner] of plan.owner) {
    if (!stateSource(statement) || within(plan, unit, owner)) continue;
    const reason = `renders no field again as a state of unit ${String(owner)} changes`;
    found.push(violationOf('fields', unit, statementNode(statement), reason));
  }
  return found;
}

/** A read of what a statement or a prop of the component's defines. */
interface FieldRead {
  readonly read: Node;
  readonly definition: Node;
}

/** A controlled field of the component's JSX, and what the values that control it read. */
interface ControlledField {
  readonly node: Node;
  readonly reads: readonly FieldRead[];
}

/** The reads of `value`, of `component`'s code. */
function readsIn(value: Node, component: Component): readonly FieldRead[] {
  const { bindingAt, definitions } = bindingsOf(component);
  const found: FieldRead[] = [];
  const pending = [value];
  for (let read = pending.pop(); read !== undefined; read = pending.pop()) {
    const binding = isIdentifier(read) ? bindingAt.get(read) : undefined;
    const definition = binding && definitions.get(binding);
    if (definition !== undefined) found.push({ definition, read });
    read.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** A field mounted on any exit must be restored on a sibling update after a reset. */
const fieldsIn = readOnce((component: Component): readonly ControlledField[] => {
  const found: ControlledField[] = [];
  const pending: Node[] = [...returnedRoots(component)];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    node.forEachChild((child) => {
      pending.push(child);
    });
    const values = fieldValues(node, component);
    if (values.length === 0) continue;
    found.push({ node, reads: values.flatMap((value) => readsIn(value, component)) });
  }
  return found;
});

/** The violations of the controlled fields. */
export function fieldsViolations(reading: PlanReading): readonly Violation[] {
  const found: Violation[] = [];
  let unit: number | undefined;
  for (const { node, reads } of fieldsIn(reading.context.component)) {
    const at = codeUnit(reading, node);
    unit ??= at;
    if (at !== unit)
      found.push(violationOf('fields', at, node, `is a field apart from unit ${String(unit)}’s`));
    for (const { definition, read } of reads) {
      const owner = reading.index.statements.get(definition);
      if (owner === undefined || owner === at) continue;
      found.push(
        violationOf('fields', at, read, `controls a field of what unit ${String(owner)} runs`),
      );
    }
  }
  return [...found, ...restoredViolations(reading, unit)];
}

/**
 * The violations of the runtime a moved state renders with: beside a state the authority evaluates,
 * none moves but with React's own `useState` and the framework's hooks, which the build proves
 * (`regionRuntimeFor`) — a `react` the application maps to a module of its own may observe its
 * caller. Of some shapes of one such state today's planners ask no proof (`needsRegionRuntime`),
 * and the compile writes their plan of them in a build that has none.
 */
function runtimeViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  if (context.regionRuntime || context.sides.evaluated.length === 0) return [];
  const moved = new Set<number>();
  for (const [, unit] of plan.owner) if (plan.units[unit]?.parent !== undefined) moved.add(unit);
  return [...moved].map((unit) =>
    violationOf('admission', unit, undefined, 'runs a moved statement on a runtime not proved'),
  );
}

/**
 * Whether each state `plan` declares with React's own `useState` is kept current in it: the unit
 * that owns the state subscribes to a state declared before it, or calls the hook declared right
 * after it. The generic planner asks it of the states it lowers (`plan-boundary-units.ts`).
 */
export function anchored(
  plan: BoundaryPlan,
  context: PlanContext,
): (state: StateDeclaration) => boolean {
  const { component, sides } = context;
  const places = new Map<OwnedState, number>();
  /** Of each unit, the place of the first state it subscribes to. */
  const first = new Map<number | undefined, number>();
  for (const [at, state] of component.states.entries()) {
    const unit = plan.owner.get(state);
    places.set(state, at);
    if (sides.subscriptions.has(state) && !first.has(unit)) first.set(unit, at);
  }
  return (state) => {
    const at = places.get(state) ?? -1;
    const unit = plan.owner.get(state);
    if ((first.get(unit) ?? at) < at) return true;
    const next = component.states[at + 1];
    return next?.kind === 'hook' && plan.owner.get(next) === unit;
  };
}

/** The violations of the states the client declares with React's own `useState`. */
function loweringViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  const found: Violation[] = [];
  if (plan.lowering.native.length === 0) return found;
  const kept = anchored(plan, context);
  for (const state of plan.lowering.native) {
    const unit = plan.owner.get(state);
    if (!kept(state) || !context.packageReact || !context.sides.local.has(state)) {
      found.push(
        violationOf('admission', unit, state.statement, 'is lowered, though nothing admits it'),
      );
    }
  }
  return found;
}

/** The violations of what the build admits of the plan. */
export function admissionViolations(reading: PlanReading): readonly Violation[] {
  return [...runtimeViolations(reading), ...loweringViolations(reading)];
}
