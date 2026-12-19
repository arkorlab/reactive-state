import { isJsxExpression, type JsxChild } from 'typescript/ast';

import type { BoundaryPlan, PlanContext, PublicInput } from './boundary-plan.ts';
import { returnedMarkup, slotChild } from './client-subtree.ts';
import { carriedProps } from './part-entries.ts';
import {
  type ChildCost,
  importsCost,
  markupCost,
  PADDING_COST,
  referenceCost,
  scalarsCost,
  SLOT_COST,
  slotReferences,
} from './public-flight-cost.ts';

/**
 * What a plan of a component's boundary costs in the Flight of the response that renders it: its
 * fixed bytes, as the model of `public-flight-cost.ts` estimates them, and the opaque values it
 * sends, whose sizes no compile knows — each prop the part carries (`carriedProps`), and the states
 * map. Of no view, the reference to the client the host renders, handed what the host registers it
 * with; of a view, its markup, a reference of each unit it renders handed its input, a reference
 * of each slot it renders, the empty children that keep a slot's place, an import row of each
 * named export past the first, and each prop it shows as text. A private unit costs none of it: the
 * client renders it. A map is sent once however many references are handed it, as Flight writes
 * an object once; a string handed one by one, and a prop shown as text, at each place. A plan is no
 * worse than another where its fixed bytes are no more and it sends no opaque value more often
 * (`noWorse`): no boundary sends more than today's.
 */

/** What a plan's Flight costs: its fixed bytes, and how often it sends each opaque value. */
export interface Wire {
  readonly fixed: number;
  readonly opaque: ReadonlyMap<string, number>;
}

/** The opaque value of the states map, and of a prop, `name`. */
const STATES = 'states';
const propValue = (name: string): string => `prop:${name}`;

/** What a plan's Flight is gathered into, as its references are read. */
interface Gathered {
  fixed: number;
  /** The opaque values each map sends, once whatever hands it. */
  readonly maps: Set<string>;
  /** How often each opaque value is sent at a place of its own. */
  readonly placed: Map<string, number>;
}

/** Has `gathered` hold a reference handed `input`, of `context`'s component. */
function handed(gathered: Gathered, input: PublicInput, context: PlanContext): void {
  const { component, sides } = context;
  const carried = carriedProps(component, sides).map((prop) => prop.name);
  const states = sides.evaluated.length > 0;
  const mapped = (names: readonly string[], withStates: boolean): void => {
    for (const name of names) gathered.maps.add(propValue(name));
    if (withStates && states) gathered.maps.add(STATES);
  };
  switch (input.kind) {
    case 'none': {
      gathered.fixed += referenceCost({});
      return;
    }
    case 'scalars': {
      gathered.fixed += scalarsCost(input.props, input.states);
      for (const prop of input.props) {
        if (prop.type !== 'string') continue;
        const key = propValue(prop.name);
        gathered.placed.set(key, (gathered.placed.get(key) ?? 0) + 1);
      }
      mapped([], input.states);
      return;
    }
    case 'states': {
      gathered.fixed += referenceCost({ states: {} });
      mapped([], true);
      return;
    }
    case 'props-and-states': {
      gathered.fixed += referenceCost({ props: {}, states: {} });
      mapped(carried, true);
      return;
    }
    case 'part': {
      const slots = slotReferences(input.emptySlots ? [] : sides.slots.map((slot) => slot.name));
      gathered.fixed += referenceCost({ part: { props: {}, slots, states: {} } });
      const without = new Set(input.withoutProps);
      mapped(
        carried.filter((name) => !without.has(name)),
        true,
      );
    }
  }
}

/** The wire of `gathered`. */
function wireOf(gathered: Gathered): Wire {
  const opaque = new Map(gathered.placed);
  for (const key of gathered.maps) opaque.set(key, (opaque.get(key) ?? 0) + 1);
  return { fixed: gathered.fixed, opaque };
}

/** What a plan costs where no model reads its fixed bytes. */
const UNBOUNDED: Wire = { fixed: Infinity, opaque: new Map() };

/** What `plan`'s Flight costs (as above); of fixed bytes without bound where no model reads them. */
export function planWire(plan: BoundaryPlan, context: PlanContext): Wire {
  const gathered: Gathered = { fixed: 0, maps: new Set(), placed: new Map() };
  if (plan.view !== undefined) return viewWire(plan, context, gathered);
  const input = plan.units.find((unit) => unit.parent === undefined)?.exported?.input;
  if (input === undefined) return UNBOUNDED;
  handed(gathered, input, context);
  return wireOf(gathered);
}

/** Charge only the representative exit, once per displayed prop or computed value. */
function shownText(
  view: NonNullable<BoundaryPlan['view']>,
  root: JsxChild,
  replacements: Map<JsxChild, ChildCost>,
  gathered: Gathered,
): void {
  for (const prop of view.textProps) {
    for (const read of prop.reads) {
      if (!isJsxExpression(read.parent) || read.pos < root.pos || read.end > root.end) continue;
      replacements.set(read.parent, 0);
      const key = propValue(prop.name);
      gathered.placed.set(key, (gathered.placed.get(key) ?? 0) + 1);
    }
  }
  if (view.display) {
    for (const [read, bytes] of view.display.text) {
      if (isJsxExpression(read.parent)) replacements.set(read.parent, bytes);
    }
  }
}

/** What the Flight of `plan`, a plan of a view, costs. */
function viewWire(plan: BoundaryPlan, context: PlanContext, gathered: Gathered): Wire {
  const { component, sides } = context;
  const shown = plan.units.filter((unit) => unit.parent === undefined);
  const root = returnedMarkup(component);
  if (root === undefined || plan.view === undefined) return UNBOUNDED;
  const replacements = new Map<JsxChild, ChildCost>();
  for (const slot of sides.slots) {
    const child = slotChild(slot);
    if (child !== undefined) replacements.set(child, SLOT_COST);
  }
  shownText(plan.view, root, replacements, gathered);
  for (const unit of shown) {
    if (unit.at === 'return' || unit.exported === undefined) return UNBOUNDED;
    const [first, ...rest] = unit.at;
    if (first === undefined) return UNBOUNDED;
    const before = gathered.fixed;
    handed(gathered, unit.exported.input, context);
    for (const node of rest) replacements.set(node, undefined);
    replacements.set(first, gathered.fixed - before + PADDING_COST * unit.exported.padding);
    gathered.fixed = before;
  }
  gathered.fixed = markupCost(root, replacements) + importsCost(shown.length);
  return wireOf(gathered);
}

/** Whether `a` sends no opaque value more often than `b`. */
function sendsNoMore(a: Wire, b: Wire): boolean {
  for (const [key, count] of a.opaque) if (count > (b.opaque.get(key) ?? 0)) return false;
  return true;
}

/** Whether `a` is no worse than `b`: no more fixed bytes, and no opaque value sent more often. */
export function noWorse(a: Wire, b: Wire): boolean {
  return a.fixed <= b.fixed && sendsNoMore(a, b);
}

/** Whether `ours` beats `theirs`: no worse, and not as `theirs` is (less of one or the other). */
export function beats(ours: Wire, theirs: Wire): boolean {
  return noWorse(ours, theirs) && !noWorse(theirs, ours);
}
