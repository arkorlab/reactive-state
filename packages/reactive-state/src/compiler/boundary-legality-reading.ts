import {
  type Expression,
  isJsxElement,
  isJsxFragment,
  isSourceFile,
  type Node,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  ownedState,
  type PlanContext,
  statementNode,
  type UnitIndex,
  unitIndex,
  unitNodes,
  unitOf,
  within,
} from './boundary-plan.ts';
import { unwrapped } from './bounded.ts';
import type { DatabaseExport } from './database-handle.ts';
import { readOnce } from './read-once.ts';
import { hooksCalled } from './render-hooks.ts';

/**
 * What the checks of a plan's legality (`boundary-legality.ts`) share: what a check is named, what
 * it reports, what a plan is checked with, and how a plan is read — where each node's code runs,
 * what each unit's JSX is, and which statements call hooks.
 */

/** Each check of a plan, by the concern it holds. */
export type LegalityCheck =
  | 'admission'
  | 'bounds'
  | 'effects'
  | 'fields'
  | 'flight'
  | 'hygiene'
  | 'inertness'
  | 'partition'
  | 'positions'
  | 'printing'
  | 'registration'
  | 'renders'
  | 'sites'
  | 'subscriptions'
  | 'view';

/** What a check finds illegal of a plan: the unit, the node and why. */
export interface Violation {
  readonly check: LegalityCheck;
  /** The unit it is of; none of the view's, or of the plan as a whole. */
  readonly unit: number | undefined;
  /** The node it stands at; none of what no node stands for. */
  readonly node: Node | undefined;
  readonly reason: string;
  /**
   * The other unit of a violation two units make together: the one `unit` subscribes apart from
   * (`apartViolations`), the one whose render skips `unit`'s work (`inertnessViolations`).
   */
  readonly beside?: number | undefined;
}

/** What a plan is checked with: the component and its sides, and what the build decides of it. */
export interface LegalityContext extends PlanContext {
  /** The application's database, which tells a row's columns apart (`rowFieldInputs`). */
  readonly database: DatabaseExport | undefined;
  /** Whether the client may import React's own package (`ClientInput.packageReact`). */
  readonly packageReact: boolean;
  /** Whether the build proved the runtime a moved state renders with (`regionRuntimeFor`). */
  readonly regionRuntime: boolean;
  /**
   * What a node reads that nothing tracks — the clock, chance, a global of the host's — as what answers
   * the readings says it (`Readings.boundaries`), which no module of the pipeline imports: the build
   * hands it. Asked of no type, which runs nothing.
   */
  readonly untracked: (node: Node) => string | undefined;
}

/** A plan as the checks read it, with its index. */
export interface PlanReading {
  readonly plan: BoundaryPlan;
  readonly context: LegalityContext;
  readonly index: UnitIndex;
}

/** `plan`, read with `context`. */
export function readingOf(plan: BoundaryPlan, context: LegalityContext): PlanReading {
  return { context, index: unitIndex(plan), plan };
}

/** A violation of `check`. */
export function violationOf(
  check: LegalityCheck,
  unit: number | undefined,
  node: Node | undefined,
  reason: string,
): Violation {
  return { check, node, reason, unit };
}

/** The unit whose code holds `node`; none of the view's, or of the server part's. */
export function codeUnit(reading: PlanReading, node: Node): number | undefined {
  return unitOf(reading.plan, reading.index, node, reading.context.component);
}

/** Whether `inner` is the unit `outer` or stands below it. */
export function below(reading: PlanReading, inner: number | undefined, outer: number): boolean {
  return within(reading.plan, inner, outer);
}

/** All results the component may render, in source order. */
export const returnedRoots = readOnce((component: Component): readonly Expression[] => {
  return (
    component.render?.exits.flatMap(({ expression }) =>
      expression === undefined ? [] : [unwrapped(expression)],
    ) ?? []
  );
});

/** The view's representative exit. A cut across exits has the same host at every exit. */
export function returnedRoot(component: Component): Expression | undefined {
  return returnedRoots(component)[0];
}

/** The nodes `unit` stands for: its run, or of the whole return, the JSX returned. */
export function nodesOf(reading: PlanReading, unit: number): readonly Node[] {
  const body = reading.plan.units[unit];
  return body ? unitNodes(reading.context.component, reading.plan, body) : [];
}

/** Whether `inner` is `outer` or one of its descendants, by the syntax tree's parents. */
export function holds(outer: Node, inner: Node): boolean {
  for (let at = inner; at !== outer; at = at.parent) {
    if (isSourceFile(at)) return false;
  }
  return true;
}

/** Whether `node`, or what it stands in, is one of `nodes`. */
export function standsIn(nodes: ReadonlySet<Node>, node: Node): boolean {
  if (nodes.size === 0) return false;
  for (let at = node; !isSourceFile(at); at = at.parent) if (nodes.has(at)) return true;
  return false;
}

/** The place of each child of an element or a fragment among its children: none of another node. */
export const placesIn = readOnce((parent: Node): ReadonlyMap<Node, number> => {
  if (!isJsxElement(parent) && !isJsxFragment(parent)) return new Map();
  return new Map([...parent.children].map((child, at) => [child, at]));
});

/** The place in `places` of `node`, or of what it stands in: none where none of them holds it. */
export function placeOf(places: ReadonlyMap<Node, number>, node: Node): number | undefined {
  for (let at = node; !isSourceFile(at); at = at.parent) {
    const place = places.get(at);
    if (place !== undefined) return place;
  }
  return undefined;
}

/** Whether a node of `run` holds `node`. */
export function runHolds(run: readonly Node[], node: Node): boolean {
  return run.some((each) => holds(each, node));
}

/**
 * Whether a browser statement calls a hook: a state, a custom hook's call, the sites' (`SITES`), or
 * a constant that calls one.
 */
export function callsHook(statement: BrowserStatement): boolean {
  const node = statementNode(statement);
  return node === undefined || ownedState(statement) !== undefined || hooksCalled(node).length > 0;
}

/**
 * The browser statements each unit of a plan runs, by the unit, in the order the plan holds them.
 */
export const statementsByUnit = readOnce(
  (plan: BoundaryPlan): ReadonlyMap<number, readonly BrowserStatement[]> => {
    const owned = new Map<number, BrowserStatement[]>();
    for (const [statement, unit] of plan.owner) {
      const known = owned.get(unit);
      if (known === undefined) owned.set(unit, [statement]);
      else known.push(statement);
    }
    return owned;
  },
);

/** The browser statements `unit` of `reading`'s plan runs. */
export function ownedBy(reading: PlanReading, unit: number): readonly BrowserStatement[] {
  return statementsByUnit(reading.plan).get(unit) ?? [];
}
