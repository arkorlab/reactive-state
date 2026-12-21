import { isJsxElement, isJsxFragment, type JsxChild, type Node } from 'typescript/ast';

import type { Component } from './analyze.ts';
import { anchored } from './boundary-legality-admission.ts';
import { opaqueElement } from './boundary-legality-positions.ts';
import { runHolds } from './boundary-legality-reading.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  browserStatements,
  type Unit,
} from './boundary-plan.ts';
import { slotChild } from './client-subtree.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import type { ClientInput } from './emit-client.ts';
import { type TextProp, withViewText } from './jsx-text-props.ts';
import { isJsx, isRenderedChild } from './jsx.ts';
import type { Group, Range } from './plan-boundary-cut.ts';
import {
  cutInputs,
  PART,
  type ViewSlots,
  WHOLE_PART,
  type WholeInput,
} from './plan-boundary-inputs.ts';
import type { RenderLayout } from './plan-boundary-layout.ts';
import { bounded } from './public-boundaries.ts';
import { unusedName } from './splice.ts';
import type { StateDeclaration } from './statements.ts';
import type { ViewDisplay } from './view-display.ts';

/**
 * The plans the generic planner draws (`plan-boundary.ts`), written as plans of the boundary
 * (`boundary-plan.ts`): of a cut, a unit the view renders of each run (`plan-boundary-cut.ts`),
 * which runs every statement of its groups — and the first unit those of no node — and is handed
 * what `plan-boundary-inputs.ts` asks today's narrowing of; after a run of more rendered nodes than
 * one beside a slot the view renders, the view writes as many empty children as keep the slot at its
 * place among its parent's children, as today's view does (`emptySiblings`). Of the whole return,
 * one unit the host renders, handed the part, or what the host registers it with. The states a
 * client may declare with React's own `useState` (`nativeLocalStates`) it declares so where a
 * subscription of their unit keeps them current (`anchored`).
 */

/** What the plans of a component are written of. */
export interface Drawing {
  readonly input: ClientInput;
  readonly graph: ComponentDependencies;
  readonly groups: readonly Group[];
  readonly layout?: RenderLayout | undefined;
  readonly display?: ViewDisplay;
  /** The props the view may show as text (`textPropCandidates`). */
  readonly texts: readonly TextProp[];
  /** The local states a client of one unit would declare with React's `useState`. */
  readonly native: readonly StateDeclaration[];
  /** The returned root a cut is drawn in; none of a return a cut is not drawn of. */
  readonly root?: Node | undefined;
}

/** The names the view renders the units of a cut of more than one by: as the controls' are. */
const NAMES = ['FirstControl', 'SecondControl'] as const;

/** A plan of `units` of the whole return or of runs, with no state lowered yet. */
function planOf(
  units: readonly Unit[],
  owner: ReadonlyMap<BrowserStatement, number>,
  view: BoundaryPlan['view'],
  typeOnly: BoundaryPlan['lowering']['typeOnly'] = new Map(),
): BoundaryPlan {
  const lowering = { native: [], typeOnly };
  return { direct: undefined, lowering, owner, resolver: new Map(), units, view };
}

/**
 * `plan`, with each state of `drawing.native` its unit keeps current declared with React's own: the
 * private units ask it again of the statements they move (`plan-boundary-private.ts`).
 */
export function lowered(
  plan: BoundaryPlan,
  drawing: Pick<Drawing, 'input' | 'native'>,
): BoundaryPlan {
  const { input, native } = drawing;
  const kept = anchored(plan, input);
  const states = native.filter((state) => kept(state));
  return { ...plan, lowering: { ...plan.lowering, native: states } };
}

/**
 * The plan of the whole return: one unit the host renders, handed `handed` — the part, unless
 * said — which runs every browser statement; of `native` the states it declares with React's own
 * `useState`.
 */
export function wholePlan(
  drawing: Pick<Drawing, 'input' | 'native'>,
  handed: WholeInput = PART,
): BoundaryPlan {
  const { component, sides } = drawing.input;
  const unit: Unit = {
    at: 'return',
    elements: [],
    exported: { input: handed.input, names: ['default'], padding: 0 },
    fragments: [],
    id: 0,
    name: component.name,
    parent: undefined,
  };
  const owner = new Map<BrowserStatement, number>();
  for (const statement of browserStatements(component, sides)) owner.set(statement, 0);
  return lowered({ ...planOf([unit], owner, undefined), direct: handed.direct }, drawing);
}

/**
 * The unit that runs each browser statement: of each range, the statements of its groups; the
 * first, those of a group no range holds.
 */
function ownerOf(drawing: Drawing, ranges: readonly Range[]): Map<BrowserStatement, number> {
  const { component, sides } = drawing.input;
  const units = new Map<number, number>();
  for (const [at, range] of ranges.entries())
    for (const group of range.groups) units.set(group, at);
  const groups = new Map<BrowserStatement, number>();
  for (const [at, group] of drawing.groups.entries()) {
    for (const statement of group.statements) groups.set(statement, at);
  }
  const owner = new Map<BrowserStatement, number>();
  for (const statement of browserStatements(component, sides)) {
    owner.set(statement, units.get(groups.get(statement) ?? -1) ?? 0);
  }
  return owner;
}

/** The slots the view renders, of `runs`: those no run holds, each at its JSX child. */
export function viewSlotsOf(drawing: Drawing, runs: readonly (readonly JsxChild[])[]): ViewSlots {
  return drawing.input.sides.slots.flatMap((slot) => {
    const child = slotChild(slot);
    if (child === undefined || runs.some((run) => runHolds(run, slot.unit))) return [];
    return [{ child, name: slot.name }];
  });
}

/**
 * The props the view shows as text, of `runs`: each read no run or slot holds, as `withViewText`
 * keeps them of one run, asked of each run in turn.
 */
function textPropsOf(
  drawing: Drawing,
  runs: readonly (readonly JsxChild[])[],
  slots: ViewSlots,
): readonly TextProp[] {
  let props = drawing.texts;
  for (const children of runs) {
    if (props.length === 0) break;
    props = withViewText({ children, kind: 'siblings', slots }, props)?.textProps ?? [];
  }
  return props;
}

/**
 * The name the module declares a unit of a cut of `count` by, and the names it exports it by: the
 * first, where the view resolves the application's own client (`resolves`), by `default` too, which
 * the view compares that client with.
 */
function namesOf(component: Component, count: number, at: number, resolves: boolean) {
  if (count === 1) return { name: component.name, names: ['default'] };
  const name = NAMES[at] ?? `Control${String(at + 1)}`;
  const names = resolves && at === 0 ? ['default', name] : [name];
  return { name: unusedName(name, (taken) => component.declared.has(taken)), names };
}

/** The children of the element or the fragment whose children `run` is of. */
function siblingsOf(run: readonly JsxChild[]): readonly Node[] {
  const parent = run[0]?.parent;
  return parent !== undefined && (isJsxElement(parent) || isJsxFragment(parent))
    ? parent.children
    : [];
}

/**
 * Whether `run` holds a node whose place React counts for `useId` (`positionsViolations`): an
 * element of no intrinsic tag, a site among them, or a slot.
 */
function holdsOpaque(drawing: Drawing, run: readonly JsxChild[]): boolean {
  if (drawing.input.sides.slots.some((slot) => runHolds(run, slot.unit))) return true;
  const pending: Node[] = [...run];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (opaqueElement(node)) return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/**
 * The empty children the view writes after the unit of `run` (`emptySiblings`): of a run of more
 * rendered nodes than one beside a slot the view renders among its parent's children, one fewer than
 * it renders, which keep the slot at its place — where nothing of the run has a place of its own to
 * keep, which the unit's Fragment would move all the same; else none.
 */
function paddingOf(drawing: Drawing, run: readonly JsxChild[], slots: ViewSlots): number {
  const rendered = run.filter((node) => isRenderedChild(node)).length;
  if (rendered < 2 || holdsOpaque(drawing, run)) return 0;
  const besides = siblingsOf(run).filter((node) => run.every((each) => each !== node));
  return slots.some(({ child }) => runHolds(besides, child)) ? rendered - 1 : 0;
}

/** Each unit has the same place on all exits. One of them also owns the controls. */
type Projected = Pick<Unit, 'positions' | 'flow'>;

/**
 * React unwraps one unkeyed Fragment at the top of a return or as the sole child of a
 * host. In a sibling slot or beneath another Fragment its boundary can instead be
 * observable on the next render. Only an intrinsic element provably keeps its identity
 * in either context. A dynamic tag can itself denote a Fragment.
 */
function standalone(child: JsxChild, varying: boolean): boolean {
  if (!isJsx(child)) return false;
  if (!varying || (!isJsxFragment(child) && !opaqueElement(child))) return true;
  const { parent } = child;
  return (
    isJsxElement(parent) &&
    !opaqueElement(parent) &&
    parent.children.every((sibling) => sibling === child || !isRenderedChild(sibling))
  );
}

/** A run of siblings is emitted together, retaining the original reconciliation context. */
function printable(
  children: readonly JsxChild[],
  display: ViewDisplay | undefined,
  varying: boolean,
): boolean {
  const [first] = children;
  if (!first || (children.length === 1 && !standalone(first, varying))) return false;
  return !display || [...display.reads].every((read) => !runHolds(children, read));
}

/** Reject a cut that would have to choose between distinct runs more than once. */
export function projectedRuns(
  { input, layout, display }: Drawing,
  ranges: readonly Range[],
): readonly Projected[] | undefined {
  const render = input.component.render;
  if (!layout || !render) return;
  const varying = ranges.flatMap(({ run }, at) => (layout.stable(run) ? [] : [at]));
  if (varying.length > 1) return;
  const control = varying[0] ?? 0;
  const units: Projected[] = [];
  for (const [at, { run }] of ranges.entries()) {
    const positions = layout.positions(run);
    if (!positions) return;
    const flow = new Map<Node, readonly JsxChild[]>();
    for (const [id, children] of positions.entries()) {
      const root = layout.roots[id];
      if (!root || !printable(children, display, varying[0] === at)) return;
      flow.set(root, children);
    }
    units.push({
      ...(positions.length > 1 && { positions }),
      ...(render.controls.length > 0 && control === at && { flow }),
    });
  }
  return units;
}

/**
 * The plan of a cut of `ranges`, in the order written: a unit the view renders of each, which runs
 * the statements of its groups — the first, those of no range — and is handed what it reads
 * (`cutInputs`), padded where a slot beside it would move (`paddingOf`). Its view resolves the
 * application's own client of the component before its own (`resolveRegistered`) — the host would
 * render that client, of the client's stem, were there no view — of a component within the bound
 * of nodes (`bounded`).
 */
export function cutPlan(
  drawing: Drawing,
  ranges: readonly Range[],
  projected: readonly Projected[],
): BoundaryPlan {
  const { component } = drawing.input;
  const owner = ownerOf(drawing, ranges);
  const { display } = drawing;
  if (display) for (const moved of display.statements) owner.delete(moved);
  const runs = ranges.map((range) => range.run);
  const slots = viewSlotsOf(drawing, runs);
  const positions = projected.flatMap((unit, id) => unit.positions ?? [runs[id] ?? []]);
  const textProps = [...textPropsOf(drawing, positions, slots), ...(display?.inputs ?? [])];
  const read = runs.map((run, id) => {
    const statements: BrowserStatement[] = [];
    for (const [statement, at] of owner) if (at === id) statements.push(statement);
    const flow = projected[id]?.flow;
    const moved: ReadonlySet<Node> | undefined = display?.statements;
    const extra = flow
      ? [
          ...(component.render?.controls.filter((node) => moved?.has(node) !== true) ?? []),
          ...(projected[id]?.positions?.slice(1).flat() ?? []),
        ]
      : [];
    return { run, slots, statements, textProps, extra };
  });
  const { inputs, typeOnly } = cutInputs(drawing, read);
  const resolveRegistered = bounded(component);
  const units = runs.map((run, id): Unit => {
    const { name, names } = namesOf(component, runs.length, id, resolveRegistered);
    const input = inputs[id] ?? WHOLE_PART;
    const exported = { input, names, padding: paddingOf(drawing, run, slots) };
    return {
      ...projected[id],
      at: run,
      elements: [],
      exported,
      fragments: [],
      id,
      name,
      parent: undefined,
    };
  });
  const view = { resolveRegistered, textProps, ...(display && { display }) };
  return lowered(planOf(units, owner, view, typeOnly), drawing);
}
