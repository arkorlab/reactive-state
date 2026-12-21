import {
  type BoundaryPlan,
  browserStatements,
  type PublicInput,
  type Unit,
  unitNodes,
} from './boundary-plan.ts';
import { carriedProps } from './part-entries.ts';
import {
  type ClaimReading,
  elementsIn,
  stateSource,
  statementNodes,
  textIn,
} from './plan-boundary-claim.ts';
import { maximumCost } from './render-flow.ts';

/**
 * What a plan of the generic planner (`plan-boundary.ts`) costs, of its units, private ones too, as
 * the yardstick measures a boundary (`test/support/boundary-metrics.ts`): what crosses to the
 * browser — the props, of a map those the part carries (`carriedProps`), and whether a whole map of
 * them does; the states map — how many elements of the return its clients write, and how many
 * characters of its static text, which a view would keep out of the browser's module; and of each
 * state, how many elements its change renders again. A plan is chosen of those no other is better
 * than in every measure and worse in none (`dominates`).
 */

/** What a plan costs. */
export interface PlanMeasures {
  /** How many props cross. */
  readonly props: number;
  /** Whether a whole map of them crosses. */
  readonly whole: boolean;
  /** Whether the states map crosses. */
  readonly states: boolean;
  /** How many elements of the return its clients write. */
  readonly jsx: number;
  /** How many characters of the return's static text its clients write, as React renders them. */
  readonly text: number;
  /**
   * Of each state of the browser's, in the order written, how many elements its change renders
   * again: of the unit that runs it, and of each unit below it.
   */
  readonly extent: readonly number[];
  /** Per state in the same order, the number of generated component bodies run on one update. */
  readonly renders: readonly number[];
}

/** What crosses of `input`, of a component whose part carries the props named `carried`. */
function crossing(input: PublicInput, carried: readonly string[]) {
  switch (input.kind) {
    case 'none': {
      return { props: 0, states: false, whole: false };
    }
    case 'scalars': {
      return { props: input.props.length, states: input.states, whole: false };
    }
    case 'states': {
      return { props: 0, states: true, whole: false };
    }
    case 'props-and-states': {
      return { props: carried.length, states: true, whole: true };
    }
    case 'part': {
      const props = carried.filter((name) => !input.withoutProps.includes(name)).length;
      return { props, states: true, whole: true };
    }
  }
}

/** All code is sent once. On one render only a path through that code executes. */
export function renderedElements(claims: ClaimReading, unit: Unit): number {
  if (unit.at !== 'return' && !unit.flow) return elementsIn(claims, unit.at);
  const { render } = claims.component;
  return render ? maximumCost(render, (nodes) => elementsIn(claims, nodes), unit.flow) : 0;
}

/**
 * How many elements a render of each unit of `plan` writes: of its run, and of the statements it
 * and each unit below it run — but the element props its parent makes, which it renders as made.
 */
function renderedBy(claims: ClaimReading, plan: BoundaryPlan): ReadonlyMap<number, number> {
  const rendered = new Map<number, number>();
  const add = (unit: number, count: number): void => {
    rendered.set(unit, (rendered.get(unit) ?? 0) + count);
  };
  for (const unit of plan.units) {
    const { elements, id } = unit;
    add(id, renderedElements(claims, unit));
    for (const { run } of elements) add(id, -elementsIn(claims, run));
  }
  for (const [statement, owner] of plan.owner) {
    const count = elementsIn(claims, statementNodes([statement]));
    if (count === 0) continue;
    for (let at: number | undefined = owner; at !== undefined; at = plan.units[at]?.parent) {
      add(at, count);
    }
  }
  return rendered;
}

/**
 * A shared private body replaces a copy in each exit of its controlling parent.
 * Its eager element props still appear at every call. A private parent already
 * prints only one copy of the body.
 */
function sharedCopies(claims: ClaimReading, parent: Unit | undefined, unit: Unit) {
  let jsx = 0;
  let text = 0;
  if (unit.positions && (parent?.flow || parent?.at === 'return')) {
    for (const copy of unit.positions.slice(1)) {
      jsx += elementsIn(claims, copy);
      text += textIn(claims, copy);
      for (const { run, lazy } of unit.elements) {
        if (lazy) continue;
        jsx -= elementsIn(claims, run);
        text -= textIn(claims, run);
      }
    }
  }
  return { jsx, text };
}

/** What `plan` costs, read with `claims`. */
export function measuresOf(claims: ClaimReading, plan: BoundaryPlan): PlanMeasures {
  const { component, sides } = claims;
  const carried = carriedProps(component, sides).map((prop) => prop.name);
  let [props, whole, states, jsx, text] = [0, false, false, 0, 0];
  for (const unit of plan.units) {
    if (unit.parent !== undefined) {
      const shared = sharedCopies(claims, plan.units[unit.parent], unit);
      jsx -= shared.jsx;
      text -= shared.text;
      continue;
    }
    const run = unitNodes(component, plan, unit);
    jsx += elementsIn(claims, run);
    text += textIn(claims, run);
    if (unit.exported === undefined) continue;
    const crossed = crossing(unit.exported.input, carried);
    props += crossed.props;
    whole ||= crossed.whole;
    states ||= crossed.states;
  }
  // Each private unit is mounted once below its parent. Count subscriptions at their
  // owner, never at the unit that only resolves a descriptor. No profiling at runtime.
  const calls = new Map<number, number>();
  for (const unit of plan.units) {
    for (let at: number | undefined = unit.id; at !== undefined; at = plan.units[at]?.parent) {
      calls.set(at, (calls.get(at) ?? 0) + 1);
    }
  }
  const renders: number[] = [];
  const extent: number[] = [];
  const rendered = renderedBy(claims, plan);
  for (const statement of browserStatements(component, sides)) {
    const owner = plan.owner.get(statement);
    if (owner !== undefined && stateSource(statement)) {
      extent.push(rendered.get(owner) ?? 0);
      renders.push(calls.get(owner) ?? 0);
    }
  }
  return { extent, jsx, props, renders, states, text, whole };
}

/** Each measure of `measures`, in one order, each a number: the less, the better. */
function vectorOf(measures: PlanMeasures): readonly number[] {
  const { extent, jsx, props, states, text, whole } = measures;
  return [props, Number(whole), Number(states), jsx, text, ...extent];
}

/** Whether `a` is better than `b` in a measure, and worse in none. */
export function dominates(a: PlanMeasures, b: PlanMeasures, countCalls = true): boolean {
  const vector = (m: PlanMeasures) => (countCalls ? [...vectorOf(m), ...m.renders] : vectorOf(m));
  const [ours, theirs] = [vector(a), vector(b)];
  if (ours.length !== theirs.length) return false;
  let better = false;
  for (const [at, value] of ours.entries()) {
    const other = theirs[at] ?? value;
    if (value > other) return false;
    if (value < other) better = true;
  }
  return better;
}

/** Whether `a` is worse than `b` on the original gates. Invocation counts rank admitted plans. */
export function noWorseMeasures(a: PlanMeasures, b: PlanMeasures): boolean {
  const [ours, theirs] = [vectorOf(a), vectorOf(b)];
  return ours.length === theirs.length && ours.every((value, at) => value <= (theirs[at] ?? value));
}
