import type { ExpressionStatement, JsxChild, Node, VariableStatement } from 'typescript/ast';

import type { Component, OwnedState } from './analyze.ts';
import { bindingsOf } from './component-bindings.ts';
import type { DirectClientInput } from './direct-state-inputs.ts';
import type { ControlProp } from './independent-controls.ts';
import type { TextProp } from './jsx-text-props.ts';
import type { RetainedClientProps } from './project-client-input.ts';
import { readOnce } from './read-once.ts';
import { blockNodes } from './render-flow.ts';
import type { Sides } from './sides.ts';
import type { StateDeclaration } from './statements.ts';
import type { ViewDisplay } from './view-display.ts';

/**
 * A component's client boundary as one plan: the function components its client module declares —
 * a forest of units, each standing for a run of the component's JSX or for its whole return — which
 * unit runs each browser statement, by the statement itself, what the server view renders of its
 * own, and what each unit is handed (`handedTo`), derived of what each owns. The generic planner
 * draws it (`plan-boundary.ts`), and a compile prints it where it is no worse than today's plan and
 * renders as it (`emit-clients.ts`); today's planners answer other records, which
 * `boundary-plan-adapters.ts` writes into this one, for the two to be compared.
 */

/** The statement a client writes of its sites, `const sites = useSites(part);`: none of the source's. */
const SITES: unique symbol = Symbol('useSites');

/** A statement of the browser's, by itself: a state or a hook's call, a constant, an effect or `SITES`. */
export type BrowserStatement = OwnedState | ExpressionStatement | VariableStatement | typeof SITES;

/** One node of the component's JSX, or a run of one parent's children, in the order written. */
type JsxRun = readonly JsxChild[];

/** What the view or the host hands a unit the client module exports. */
export type PublicInput =
  | { readonly kind: 'none' }
  /** Props one by one, each a scalar, and the states map where `states` says. */
  | { readonly kind: 'scalars'; readonly props: readonly ControlProp[]; readonly states: boolean }
  | { readonly kind: 'states' }
  | { readonly kind: 'props-and-states' }
  /** The part, but for the props the view shows itself and, where `emptySlots`, its slots. */
  | {
      readonly kind: 'part';
      readonly withoutProps: readonly string[];
      readonly emptySlots: boolean;
    };

/**
 * How a unit takes an element prop its parent makes lazily: after its own statements, it makes each
 * JSX element of its run outside the prop's run (`first`), so that the elements are made in the
 * order written, then calls the function, keeps the nodes it made between renders by React's
 * `useMemo`, and holds them by `made`.
 */
interface Lazily {
  /** The name the client's module imports `useMemo` by. */
  readonly memo: string;
  /** The name it holds the nodes made by, each rendered as one of its elements. */
  readonly made: string;
  /** Each element the unit makes before it calls the function, with the name it holds it by. */
  readonly first: readonly { readonly node: JsxChild; readonly local: string }[];
}

/**
 * Inert JSX a unit's parent makes where it renders the unit, and hands it as a prop: the unit
 * renders the name it holds it by in its place. Lazy, the parent hands a function that makes the
 * run's nodes, declared by that name too, and the unit renders each node where it was written: the
 * field form's suffix is one today (`emit-publication-fields.ts`).
 */
export interface ElementProp {
  readonly run: JsxRun;
  readonly prop: string;
  readonly local: string;
  /** How the unit takes it, of one its parent makes lazily; none of one the parent makes inline. */
  readonly lazy: Lazily | undefined;
}

/** How the client module exports a unit, and what the view or the host hands it. */
interface Exported {
  /**
   * The names it is exported by, `default` of the default: a unit the view renders where it
   * resolves an application's own client is the default too (`declaredControls`).
   */
  readonly names: readonly string[];
  readonly input: PublicInput;
  /** How many empty children the view writes after it, keeping a slot's place among siblings. */
  readonly padding: number;
}

/** A function component of the client module. */
export interface Unit {
  /** Its place in the plan's list of units, which its children's `parent` and `owner` name it by. */
  readonly id: number;
  /** The name the module declares it by. */
  readonly name: string;
  /** The unit that renders it; none of a unit the view or the host renders. */
  readonly parent: number | undefined;
  /** The JSX it stands for where its parent, or the view, renders it: a run, or the whole return. */
  readonly at: JsxRun | 'return';
  /** Corresponding runs, in source exit order. The view mounts this unit only once. */
  readonly positions?: readonly JsxRun[];
  /** The unit that executes the controls substitutes its own run at each result. */
  readonly flow?: ReadonlyMap<Node, JsxRun>;
  readonly exported: Exported | undefined;
  /** The element props it takes, which its parent makes. */
  readonly elements: readonly ElementProp[];
  /**
   * Runs of its own JSX it renders as one Fragment each, at one place among their siblings, as
   * React counts them for `useId`: a row's read-only tail is one today (`readOnlyTail`).
   */
  readonly fragments: readonly JsxRun[];
}

/**
 * What the view renders of its own: the props it shows as text, and whether it resolves an
 * application's own client before its own.
 */
interface ViewPart {
  readonly display?: ViewDisplay;
  readonly textProps: readonly TextProp[];
  readonly resolveRegistered: boolean;
}

/**
 * What the client writes otherwise than the component wrote it: the states it declares with React's
 * own `useState`, and the types it names in place of props it is no longer handed.
 */
interface Lowering {
  readonly native: readonly StateDeclaration[];
  readonly typeOnly: RetainedClientProps['typeOnly'];
}

/** A component's client boundary. */
export interface BoundaryPlan {
  /** The narrower input the host registers the entry with; none where it hands the part. */
  readonly direct: DirectClientInput | undefined;
  /** What the server view renders of its own; none where the host renders the client itself. */
  readonly view: ViewPart | undefined;
  /** The units, in the order the client module declares them. */
  readonly units: readonly Unit[];
  /** The unit that runs each browser statement: each statement once. */
  readonly owner: ReadonlyMap<BrowserStatement, number>;
  /** A state whose input an ancestor of its owner resolves, with that ancestor. */
  readonly resolver: ReadonlyMap<OwnedState, number>;
  readonly lowering: Lowering;
}

/** What a plan is read with: the component it is of, and its sides. */
export interface PlanContext {
  readonly component: Component;
  readonly sides: Sides;
}

/** What a unit is handed, derived of what it and the units around it own (`handedTo`). */
export type Handed =
  /** Of an exported unit: what the view or the host hands it. */
  | { readonly kind: 'public'; readonly input: PublicInput }
  /** A state's input, which an ancestor resolved, of a state the unit or a descendant owns. */
  | { readonly kind: 'input'; readonly state: OwnedState }
  /** The states map, of a private unit that resolves a state it owns itself. */
  | { readonly kind: 'states' }
  /** The part, of a private unit that renders a slot or a site. */
  | { readonly kind: 'part' }
  /** A state's value, which an ancestor holds, read in the unit's code or a descendant's. */
  | { readonly kind: 'value'; readonly state: StateDeclaration }
  | { readonly kind: 'element'; readonly prop: ElementProp };

/**
 * The browser statements of `component`, in the order a client writes them: the source's, and
 * `SITES` after the last state.
 */
export function browserStatements(component: Component, sides: Sides): readonly BrowserStatement[] {
  const placed: { readonly statement: BrowserStatement; readonly at: number }[] =
    component.states.map((state) => ({ at: state.statement.pos, statement: state }));
  if (sides.sites.length > 0) {
    placed.push({ at: component.states.at(-1)?.statement.end ?? 0, statement: SITES });
  }
  for (const effect of component.effects) placed.push({ at: effect.pos, statement: effect });
  for (const constant of component.constants) {
    if (!sides.dropped.has(constant)) placed.push({ at: constant.pos, statement: constant });
  }
  return placed.toSorted((a, b) => a.at - b.at).map(({ statement }) => statement);
}

/** Whether `statement` is a state or a hook's call, which the analysis made, not a syntax node. */
function isOwned(
  statement: OwnedState | ExpressionStatement | VariableStatement,
): statement is OwnedState {
  return typeof statement.kind === 'string';
}

/** The state or the hook's call a browser statement is; none of a constant, effect or `SITES`. */
export function ownedState(statement: BrowserStatement): OwnedState | undefined {
  return statement !== SITES && isOwned(statement) ? statement : undefined;
}

/** The node a browser statement stands at: none of `SITES`. */
export function statementNode(
  statement: BrowserStatement,
): VariableStatement | ExpressionStatement | undefined {
  if (statement === SITES) return undefined;
  return isOwned(statement) ? statement.statement : statement;
}

/** Where each node of a plan's units stands, by the nodes themselves. */
export interface UnitIndex {
  /** Each node of each unit's run, with the unit. */
  readonly runs: ReadonlyMap<Node, Unit>;
  /** Each node of each element prop, with the unit it is handed to. */
  readonly elements: ReadonlyMap<Node, Unit>;
  /** The node of each browser statement, with the unit that runs it. */
  readonly statements: ReadonlyMap<Node, number>;
  /** The unit that stands for the whole return; none where the view writes it. */
  readonly returned: number | undefined;
  readonly control: number | undefined;
}

/** One run per source occurrence of a mounted unit, each at the same tree position. */
export function positionsOf(unit: Unit): readonly JsxRun[] {
  return unit.positions ?? (unit.at === 'return' ? [] : [unit.at]);
}

/** The index of `plan`'s units, as `unitIndex` keeps it. */
function indexOf(plan: BoundaryPlan): UnitIndex {
  const runs = new Map<Node, Unit>();
  const elements = new Map<Node, Unit>();
  for (const unit of plan.units) {
    for (const run of positionsOf(unit)) for (const node of run) runs.set(node, unit);
    for (const prop of unit.elements) for (const node of prop.run) elements.set(node, unit);
  }
  const statements = new Map<Node, number>();
  for (const [statement, unit] of plan.owner) {
    const node = statementNode(statement);
    if (node !== undefined) statements.set(node, unit);
  }
  return {
    elements,
    returned: plan.units.find((unit) => unit.at === 'return')?.id,
    runs,
    statements,
    control: plan.units.find((unit) => unit.flow)?.id,
  };
}

/** The index of a plan's units. */
export const unitIndex = readOnce(indexOf);

const controlNodes = readOnce(
  (render: NonNullable<Component['render']>) => new Set(render.controls),
);

/**
 * The unit whose code holds `node`, of the component's body: of the statement that holds it, the run,
 * or the element prop its parent makes; none of the view's.
 */
export function unitOf(
  plan: BoundaryPlan,
  index: UnitIndex,
  node: Node,
  component: Component,
): number | undefined {
  const body: Node | undefined = component.declaration.body;
  const render = component.render;
  const moved: ReadonlySet<Node> | undefined = plan.view?.display?.statements;
  const controls = render && plan.view && controlNodes(render);
  for (let at: Node = node; at !== component.declaration; at = at.parent) {
    if (moved?.has(at) === true) return undefined;
    const handed = index.elements.get(at);
    if (handed !== undefined) return handed.parent;
    const ran = index.runs.get(at) ?? plan.units[index.statements.get(at) ?? -1];
    if (ran !== undefined) return ran.id;
    if (controls?.has(at) === true) return index.control;
    if (at.parent === body && at.pos >= (render?.statements[0]?.pos ?? Infinity)) {
      return index.returned;
    }
  }
  return undefined;
}

/** The original nodes a unit prints, accounting for the projection of each result. */
export function unitNodes(component: Component, plan: BoundaryPlan, unit: Unit): readonly Node[] {
  if (unit.at !== 'return' && !unit.flow) return unit.at;
  const moved: ReadonlySet<Node> | undefined = plan.view?.display?.statements;
  const nodes = component.render?.blocks.flatMap((block) => blockNodes(block, unit.flow)) ?? [];
  return moved ? nodes.filter((node) => !moved.has(node)) : nodes;
}

/** Whether `unit`'s run opens at `node`. */
export function opensAt(unit: Unit, node: Node): boolean {
  if (unit.at === 'return') return false;
  const [first]: readonly Node[] = unit.at;
  return first === node;
}

/** `unit` and each unit above it, nearest first. */
function lineOf(plan: BoundaryPlan, unit: number | undefined): readonly number[] {
  const line: number[] = [];
  for (let at = unit; at !== undefined; at = plan.units[at]?.parent) line.push(at);
  return line;
}

/** Whether `inner` is `outer` or stands below it. */
export function within(plan: BoundaryPlan, inner: number | undefined, outer: number): boolean {
  for (let at = inner; at !== undefined; at = plan.units[at]?.parent) if (at === outer) return true;
  return false;
}

/** The units from `inner` up to `outer`, which is none of them: none where `outer` is not above. */
function upTo(
  plan: BoundaryPlan,
  inner: number | undefined,
  outer: number | undefined,
): readonly number[] {
  const line = lineOf(plan, inner);
  return outer === undefined ? [] : line.slice(0, Math.max(0, line.indexOf(outer)));
}

/** What a plan's units are handed beside their inputs and their elements, by the units. */
interface HandedParts {
  /** The units that render a slot or a site, which a private one is handed the part for. */
  readonly part: ReadonlySet<number | undefined>;
  /** The units that resolve a state they own of the part themselves. */
  readonly states: ReadonlySet<number | undefined>;
  /** The states whose input a unit above resolves, and the unit or one below it owns. */
  readonly inputs: ReadonlyMap<number, readonly Handed[]>;
  /** The states whose value a unit above holds, and the unit's code or one's below it reads. */
  readonly values: ReadonlyMap<number, readonly Handed[]>;
}

/** Has `table` hold `handed` of each of `units`. */
function handTo(table: Map<number, Handed[]>, units: Iterable<number>, handed: Handed): void {
  for (const unit of units) {
    const known = table.get(unit);
    if (known === undefined) table.set(unit, [handed]);
    else known.push(handed);
  }
}

/** The states' inputs the units of `plan` are handed. */
function inputsIn(plan: BoundaryPlan): ReadonlyMap<number, readonly Handed[]> {
  const inputs = new Map<number, Handed[]>();
  for (const [state, resolver] of plan.resolver) {
    handTo(inputs, upTo(plan, plan.owner.get(state), resolver), { kind: 'input', state });
  }
  return inputs;
}

/** The states' values the units of `plan` are handed. */
function valuesIn(plan: BoundaryPlan, { component }: PlanContext) {
  const { reads } = bindingsOf(component);
  const index = unitIndex(plan);
  const values = new Map<number, Handed[]>();
  for (const state of component.states) {
    if (state.kind !== 'state') continue;
    const owner = plan.owner.get(state);
    const units = [...(reads.get(state.value) ?? [])].flatMap((read) => {
      const reader = unitOf(plan, index, read, component);
      return [...upTo(plan, reader, owner)];
    });
    handTo(values, new Set(units), { kind: 'value', state });
  }
  return values;
}

/** What the units of `plan`, of `context`'s component, are handed beside inputs and elements. */
function handedIn(plan: BoundaryPlan, context: PlanContext): HandedParts {
  const { component, sides } = context;
  const index = unitIndex(plan);
  const slotted = sides.slots.map((slot) => unitOf(plan, index, slot.unit, component));
  const part = new Set([...slotted, plan.owner.get(SITES)]);
  const states = new Set<number | undefined>();
  for (const { state } of sides.evaluated) {
    const [owner, resolver] = [plan.owner.get(state), plan.resolver.get(state)];
    if (resolver === undefined || resolver === owner) states.add(owner);
  }
  return { inputs: inputsIn(plan), part, states, values: valuesIn(plan, context) };
}

/** What each plan's units are handed (`handedIn`), with the sides it was read with. */
const HANDED = new WeakMap<BoundaryPlan, { readonly sides: Sides; readonly parts: HandedParts }>();

/** What the units of `plan` are handed (`handedIn`), read once of the plan. */
function partsOf(plan: BoundaryPlan, context: PlanContext): HandedParts {
  const known = HANDED.get(plan);
  if (known?.sides === context.sides) return known.parts;
  const parts = handedIn(plan, context);
  HANDED.set(plan, { parts, sides: context.sides });
  return parts;
}

/**
 * What `unit` is handed: of an exported unit, its input; each element prop it takes; each state's
 * input an ancestor resolves for it or a descendant; each state's value an ancestor holds that its
 * code or a descendant's reads; and, of a private unit, the part where it renders a slot or a site,
 * else the states map where it resolves a state of its own.
 */
export function handedTo(plan: BoundaryPlan, unit: Unit, context: PlanContext): readonly Handed[] {
  const { inputs, part, states, values } = partsOf(plan, context);
  const handed: Handed[] = [];
  if (unit.exported !== undefined) handed.push({ input: unit.exported.input, kind: 'public' });
  else if (part.has(unit.id)) handed.push({ kind: 'part' });
  else if (states.has(unit.id)) handed.push({ kind: 'states' });
  handed.push(...unit.elements.map((prop) => ({ kind: 'element', prop }) as const));
  return [...handed, ...(inputs.get(unit.id) ?? []), ...(values.get(unit.id) ?? [])];
}
