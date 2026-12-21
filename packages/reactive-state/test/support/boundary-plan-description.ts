import {
  type CallExpression,
  isCallExpression,
  isIdentifier,
  isJsxElement,
  isJsxSelfClosingElement,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import type { OwnedState } from '../../src/compiler/analyze.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  browserStatements,
  type Handed,
  handedTo,
  opensAt,
  ownedState,
  type PlanContext,
  type PublicInput,
  statementNode,
  type Unit,
  type UnitIndex,
  unitIndex,
} from '../../src/compiler/boundary-plan.ts';
import { slotChild } from '../../src/compiler/client-subtree.ts';
import { retainedClientProps } from '../../src/compiler/jsx-text-props.ts';
import { reads } from '../../src/compiler/sides.ts';
import { byCodeUnits } from '../../src/compiler/splice.ts';
import type { StateDeclaration } from '../../src/compiler/statements.ts';
import { isTypeNode } from '../../src/compiler/type-nodes.ts';
import {
  type BoundaryDescription,
  type ClientUnit,
  type Given,
  type PartContents,
  receivesOf,
  type ViewDescription,
} from './boundary-description.ts';
import { compact, distinct, stateBinding } from './boundary-syntax.ts';
import { STATE_HOOKS } from './boundary-unit.ts';

/**
 * What boundary a plan (`src/compiler/boundary-plan.ts`) stands for, in the yardstick's own terms
 * (`boundary-description.ts`), made of the plan and the component's source with nothing printed:
 * which code each unit runs — its statements and its JSX, but for the runs of the units it renders,
 * the element props it is handed, and the slots and sites the authority renders — and what the view
 * renders of its own. Of a plan of today's (`boundary-plan-adapters.ts`), it is what the yardstick
 * reads of what the compile wrote of it (`describeBoundary`). It lives beside the yardstick, whose
 * types it answers: a printer needs none of it.
 */

/** What a unit's code is read with: the plan, its index, the component, and React's names. */
interface Walk {
  readonly plan: BoundaryPlan;
  readonly index: UnitIndex;
  readonly context: PlanContext;
  /** The local names of React's state hooks the client imports (`useState`). */
  readonly stateHooks: ReadonlySet<string>;
  /** The local names React's module is imported under whole (`React.useState`). */
  readonly namespaces: ReadonlySet<string>;
  /** Each slot's node, which a unit renders as the slot (`slotOf`), with its name. */
  readonly slots: ReadonlyMap<Node, string>;
  /** Each site's element, which a unit renders as the site (`sites.of`), with its name. */
  readonly sites: ReadonlyMap<Node, string>;
  /** The units' names: an element of one of them renders the unit. */
  readonly units: ReadonlySet<string>;
}

/** What a walk of a unit's code finds. */
interface Found {
  readonly elements: string[];
  readonly natives: string[];
  readonly slots: string[];
  readonly sites: string[];
  readonly renders: string[];
  /** The units whose runs it renders, in the order it renders them. */
  readonly rendered: Unit[];
}

/** A node to walk, and whether it is an element prop its parent makes where it renders the unit. */
interface Step {
  readonly node: Node;
  readonly made: boolean;
}

/** What the client imports of React, of the component's imports the browser reads. */
function reactNames(context: PlanContext) {
  const stateHooks = new Set<string>();
  const namespaces = new Set<string>();
  for (const module of context.component.modules) {
    if (module.specifier !== 'react') continue;
    for (const binding of module.bindings) {
      const name = binding.name.text;
      if (binding.typeOnly || !context.sides.browser.values.has(name)) continue;
      if (binding.form !== 'named') namespaces.add(name);
      else if (STATE_HOOKS.has(binding.exported)) stateHooks.add(name);
    }
  }
  return { namespaces, stateHooks };
}

/** What `plan`'s code is read with. */
function walkOf(plan: BoundaryPlan, context: PlanContext): Walk {
  const { sides } = context;
  return {
    ...reactNames(context),
    context,
    index: unitIndex(plan),
    plan,
    sites: new Map(sides.sites.map((site) => [site.element, site.name])),
    slots: new Map(sides.slots.map((slot) => [slot.unit, slot.name])),
    units: new Set(plan.units.map((unit) => unit.name)),
  };
}

/** Whether `call` calls React's state hook: `useState(…)`, `React.useReducer(…)`. */
function callsReactState(call: CallExpression, walk: Walk): boolean {
  const { expression } = call;
  if (isIdentifier(expression)) return walk.stateHooks.has(expression.text);
  return (
    isPropertyAccessExpression(expression) &&
    isIdentifier(expression.expression) &&
    walk.namespaces.has(expression.expression.text) &&
    STATE_HOOKS.has(expression.name.text)
  );
}

/** The tag `node` writes, of an element; none of another node. */
function tagOf(node: Node): Node | undefined {
  if (isJsxElement(node)) return node.openingElement.tagName;
  return isJsxSelfClosingElement(node) ? node.tagName : undefined;
}

/** The children of `node` a walk visits, in the order written: none of a type's. */
function walked(node: Node): readonly Node[] {
  const children: Node[] = [];
  node.forEachChild((child) => {
    if (!isTypeNode(child)) children.push(child);
  });
  return children;
}

/** What `node`, written in a unit, adds: an element, a unit it renders, a state of React's. */
function record(node: Node, walk: Walk, found: Found): void {
  const { fileName, sourceFile } = walk.context.component;
  const tag = tagOf(node);
  if (tag !== undefined) {
    const text = compact(tag, sourceFile);
    (walk.units.has(text) ? found.renders : found.elements).push(text);
  } else if (isCallExpression(node) && callsReactState(node, walk)) {
    found.natives.push(stateBinding(node, fileName));
  }
}

/**
 * Where the walk of `unit`'s code stops at `node`, what it walks next: nothing at an element prop
 * handed to it, which it renders by the name it holds it by, at a slot or a site, and at another
 * unit's run but where the run opens, which it renders there with the element props it makes for
 * it; none where it does not stop.
 */
function stopsAt(node: Node, unit: Unit, walk: Walk, found: Found): readonly Node[] | undefined {
  if (walk.index.elements.get(node) === unit) return [];
  const ran = walk.index.runs.get(node);
  if (ran !== undefined && ran !== unit) {
    if (!opensAt(ran, node)) return [];
    found.renders.push(ran.name);
    found.rendered.push(ran);
    return ran.elements.flatMap((prop) => prop.run);
  }
  const slot = walk.slots.get(node);
  if (slot !== undefined) found.slots.push(slot);
  const site = walk.sites.get(node);
  if (site !== undefined) found.sites.push(site);
  return slot === undefined && site === undefined ? undefined : [];
}

/** Walks the code of `unit` under `roots`, in the order it is written, into `found`. */
function walkCode(roots: readonly Node[], unit: Unit, walk: Walk, found: Found): void {
  const steps: Step[] = roots.toReversed().map((node) => ({ made: false, node }));
  for (let step = steps.pop(); step !== undefined; step = steps.pop()) {
    const { made, node } = step;
    const next = made ? undefined : stopsAt(node, unit, walk, found);
    if (next !== undefined) {
      steps.push(...next.toReversed().map((each) => ({ made: true, node: each })));
      continue;
    }
    record(node, walk, found);
    steps.push(
      ...walked(node)
        .toReversed()
        .map((child) => ({ made: false, node: child })),
    );
  }
}

/** The keys the part carries of `state`. */
function keysOf(state: OwnedState, context: PlanContext): readonly string[] {
  return context.sides.evaluated.filter((each) => each.state === state).map((each) => each.key);
}

/** The binding a client declares a state the browser starts by, as the yardstick names it. */
function bindingOf(state: StateDeclaration, context: PlanContext): string {
  const { component, sides } = context;
  for (const identifier of [state.value, state.setter]) {
    if (identifier !== undefined && reads(sides.browser, identifier.text)) return identifier.text;
  }
  throw new Error(`${component.fileName}: a state of no binding the plan's description knows`);
}

/** What the statements a unit runs declare and subscribe to. */
interface Declared {
  readonly subscribes: string[];
  readonly locals: string[];
}

/** What `statement`, run in `unit`, declares and subscribes to, and the code it writes as written. */
function readStatement(
  statement: BrowserStatement,
  unit: Unit,
  walk: Walk,
  found: Declared & Found,
): void {
  const state = ownedState(statement);
  const node = statementNode(statement);
  if (state === undefined) {
    if (node !== undefined) walkCode([node], unit, walk, found);
    return;
  }
  const { context } = walk;
  if (state.kind === 'hook') {
    for (const [at, argument] of state.call.arguments.entries()) {
      const fed = state.hook.feeds.get(at);
      if (fed === undefined) walkCode([argument], unit, walk, found);
      else found.subscribes.push(`${state.prefix}${fed}`);
    }
    return;
  }
  const keys = keysOf(state, context);
  if (keys.length > 0) {
    found.subscribes.push(...keys);
    return;
  }
  const lowered = walk.plan.lowering.native.includes(state);
  (lowered ? found.natives : found.locals).push(bindingOf(state, context));
  walkCode(state.call.arguments, unit, walk, found);
}

/** What the view or the host hands an exported unit, of the props the part carries. */
function givenOf(input: PublicInput, partProps: readonly string[]): Given {
  switch (input.kind) {
    case 'none': {
      return { props: [], slots: false, states: false };
    }
    case 'scalars': {
      return { props: input.props.map((prop) => prop.name), slots: false, states: input.states };
    }
    case 'states': {
      return { props: [], slots: false, states: true };
    }
    case 'props-and-states': {
      return { props: 'all', slots: false, states: true };
    }
    case 'part': {
      const { withoutProps } = input;
      const props =
        withoutProps.length === 0
          ? 'all'
          : partProps.filter((prop) => !withoutProps.includes(prop));
      return { props, slots: !input.emptySlots, states: true };
    }
  }
}

/** What a private unit takes of what it is handed, as `ClientUnit['receives']` spells it. */
function takenOf(handed: Handed, context: PlanContext): readonly string[] {
  switch (handed.kind) {
    case 'element': {
      return [handed.prop.lazy ? 'render' : 'element'];
    }
    case 'states': {
      return [handed.kind];
    }
    case 'input':
    case 'value': {
      return keysOf(handed.state, context).map((key) => `${handed.kind}:${key}`);
    }
    case 'part': {
      return ['props', 'slots', 'states'];
    }
    case 'public': {
      return [];
    }
  }
}

/** The props the part carries: those the browser reads, by name. */
function partOf({ component, sides }: PlanContext): PartContents {
  return {
    props: component.props
      .filter((prop) => reads(sides.browser, prop.local.text))
      .map((prop) => prop.name),
    sites: sides.sites.map((site) => site.name),
    slots: sides.slots.map((slot) => slot.name),
    states: sides.evaluated.map((state) => state.key),
  };
}

/** The props an exported unit handed `input` reads of the part, and those handed one by one. */
function propsOf(input: PublicInput, given: Given, walk: Walk): readonly string[] {
  const { component, sides } = walk.context;
  const read =
    input.kind === 'scalars'
      ? []
      : retainedClientProps(component, sides.browser, walk.plan.view?.textProps).values;
  const named = given.props === 'all' ? [] : given.props;
  return distinct([...read.map((prop) => prop.name), ...named]);
}

/**
 * The states whose inputs `unit` resolves and hands to the units it renders: of each, in the order
 * it renders them, the inputs it is handed, in the order the states are declared.
 */
function resolvedBy(unit: Unit, rendered: readonly Unit[], walk: Walk): readonly string[] {
  const { context, plan } = walk;
  const states = browserStatements(context.component, context.sides).flatMap((statement) => {
    const state = ownedState(statement);
    return state !== undefined && plan.resolver.get(state) === unit.id ? [state] : [];
  });
  return rendered.flatMap((child) => {
    const inputs = new Set(
      handedTo(plan, child, context).flatMap((each) => (each.kind === 'input' ? [each.state] : [])),
    );
    return states.flatMap((state) => (inputs.has(state) ? keysOf(state, context) : []));
  });
}

/** How the yardstick names the way a unit is exported. */
function exportedAs(unit: Unit): ClientUnit['exported'] {
  if (unit.exported === undefined) return undefined;
  return unit.exported.names.includes('default') ? 'default' : 'named';
}

/** The component's return, which a unit of the whole return writes. */
function returnOf({ component }: PlanContext): readonly Node[] {
  return component.render?.statements ?? [];
}

/** What `unit` is, as the yardstick reads it of what a printer would write of it. */
function describeUnit(unit: Unit, walk: Walk, part: PartContents): ClientUnit {
  const { context, plan } = walk;
  const found = {
    elements: [],
    locals: [],
    natives: [],
    rendered: [],
    renders: [],
    sites: [],
    slots: [],
  };
  const declared: Declared & Found = { ...found, subscribes: [] };
  for (const statement of browserStatements(context.component, context.sides)) {
    if (plan.owner.get(statement) === unit.id) readStatement(statement, unit, walk, declared);
  }
  walkCode(unit.at === 'return' ? returnOf(context) : unit.at, unit, walk, declared);
  const subscribes = distinct(declared.subscribes);
  const input = unit.exported?.input;
  const given = input === undefined ? undefined : givenOf(input, part.props);
  const handed = handedTo(plan, unit, context).flatMap((each) => takenOf(each, context));
  return {
    elements: declared.elements,
    exported: exportedAs(unit),
    locals: declared.locals,
    name: unit.name,
    natives: declared.natives,
    props: input === undefined || given === undefined ? [] : propsOf(input, given, walk),
    receives: given === undefined ? handed.toSorted(byCodeUnits) : receivesOf(given),
    renders: distinct(declared.renders),
    resolves: distinct(resolvedBy(unit, declared.rendered, walk)).filter(
      (key) => !subscribes.includes(key),
    ),
    sites: declared.sites,
    slots: declared.slots,
    subscribes,
  };
}

/** Each node of the runs of the units the view renders, with the unit. */
function viewRuns(plan: BoundaryPlan): ReadonlyMap<Node, Unit> {
  const runs = new Map<Node, Unit>();
  for (const unit of plan.units) {
    if (unit.parent === undefined && unit.at !== 'return') {
      for (const node of unit.at) runs.set(node, unit);
    }
  }
  return runs;
}

/** What the view's walk reads with, and what it finds. */
interface ViewReading {
  readonly runs: ReadonlyMap<Node, Unit>;
  /** Each read of a prop the view shows as text, with the prop's name. */
  readonly shown: ReadonlyMap<Node, string>;
  /** Each slot's child, which the view renders as the slot, with its name. */
  readonly slots: ReadonlyMap<Node, string>;
  readonly part: PartContents;
  readonly found: {
    readonly clients: ViewDescription['clients'][number][];
    readonly elements: string[];
    readonly props: string[];
    readonly slots: string[];
  };
}

/**
 * Whether the view's walk stops at `node`: a unit's run, which it renders where the run opens; a
 * slot; a prop it shows as text.
 */
function viewStops(node: Node, reading: ViewReading): boolean {
  const { found } = reading;
  const ran = reading.runs.get(node);
  if (ran !== undefined) {
    if (ran.exported !== undefined && opensAt(ran, node)) {
      found.clients.push({
        given: givenOf(ran.exported.input, reading.part.props),
        unit: ran.name,
      });
    }
    return true;
  }
  const slot = reading.slots.get(node);
  if (slot !== undefined) found.slots.push(slot);
  const prop = reading.shown.get(node);
  if (prop !== undefined) found.props.push(prop);
  return slot !== undefined || prop !== undefined;
}

/** What the view renders of its own, and each unit it renders with what it hands it. */
function describeView(walk: Walk, part: PartContents): ViewDescription | undefined {
  const { context, plan } = walk;
  const { component, sides } = context;
  const returned = component.render?.exits[0];
  if (returned === undefined || plan.view === undefined) return undefined;
  const shown = new Map<Node, string>();
  for (const prop of plan.view.textProps) for (const read of prop.reads) shown.set(read, prop.name);
  const reading: ViewReading = {
    found: { clients: [], elements: [], props: [], slots: [] },
    part,
    runs: viewRuns(plan),
    shown,
    slots: new Map(sides.slots.map((slot) => [slotChild(slot) ?? slot.unit, slot.name])),
  };
  const steps: Node[] = [returned];
  for (let node = steps.pop(); node !== undefined; node = steps.pop()) {
    if (viewStops(node, reading)) continue;
    const tag = tagOf(node);
    if (tag !== undefined) reading.found.elements.push(compact(tag, component.sourceFile));
    steps.push(...walked(node).toReversed());
  }
  return reading.found;
}

/** The boundary `plan` stands for, of the component and the sides `context` holds. */
export function describePlan(plan: BoundaryPlan, context: PlanContext): BoundaryDescription {
  const part = partOf(context);
  const walk = walkOf(plan, context);
  const root = plan.units.find((unit) => unit.parent === undefined)?.exported;
  return {
    component: context.component.id,
    direct: plan.direct,
    entry: plan.view === undefined ? 'client' : 'view',
    host:
      root !== undefined && plan.view === undefined ? givenOf(root.input, part.props) : undefined,
    part,
    units: plan.units.map((unit) => describeUnit(unit, walk, part)),
    view: describeView(walk, part),
  };
}
