import { isJsxElement, isJsxFragment, isSourceFile, type Node } from 'typescript/ast';

import {
  below,
  callsHook,
  holds,
  type LegalityContext,
  nodesOf,
  ownedBy,
  placesIn,
  type PlanReading,
  returnedRoot,
  runHolds,
  standsIn,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import {
  type BoundaryPlan,
  type BrowserStatement,
  browserStatements,
  statementNode,
  type Unit,
} from './boundary-plan.ts';
import { isRenderedChild } from './jsx.ts';
import { readOnce } from './read-once.ts';

/**
 * The partition and the tree of a plan (`boundary-legality.ts`): each browser statement run by one
 * unit, once; the units a tree, the roots exported, the whole return a root's only where the host
 * renders the client; each run a run of one parent's children inside the return, nested in its
 * parent's and overlapping no other; each element prop inside the run of the unit it is handed to;
 * and a unit that calls a hook mounted unconditionally.
 */

/** A violation of the partition or the tree. */
function broken(unit: number | undefined, node: Node | undefined, reason: string): Violation {
  return violationOf('partition', unit, node, reason);
}

/** What is wrong of `unit`'s place in the list and of its parent; none where nothing is. */
function placeOf(plan: BoundaryPlan, unit: Unit, at: number): string | undefined {
  if (unit.id !== at) return `is listed at ${String(at)} but numbered ${String(unit.id)}`;
  const { parent } = unit;
  if (parent !== undefined && (parent === at || plan.units[parent] === undefined)) {
    return `names no unit of the plan as its parent (${String(parent)})`;
  }
  if ((parent === undefined) !== (unit.exported !== undefined)) {
    return 'is exported though rendered by a unit, or rendered by none though not exported';
  }
  return undefined;
}

/** Whether the parents of `plan`'s units, followed up, reach a root from each. */
function acyclic(plan: BoundaryPlan): boolean {
  return plan.units.every((unit) => {
    let at: number | undefined = unit.id;
    let steps = 0;
    while (at !== undefined) {
      if (steps > plan.units.length) return false;
      steps += 1;
      at = plan.units[at]?.parent;
    }
    return true;
  });
}

/**
 * The violations of the units' list: ids, parents, roots, the whole return. None of them read, the
 * plan cannot be read further, and the other checks are not run of it.
 */
export function unitsViolations(plan: BoundaryPlan): readonly Violation[] {
  const found: Violation[] = [];
  for (const [at, unit] of plan.units.entries()) {
    const wrong = placeOf(plan, unit, at);
    if (wrong !== undefined) found.push(broken(at, undefined, wrong));
  }
  if (found.length === 0 && !acyclic(plan)) found.push(broken(undefined, undefined, 'cycles'));
  const roots = plan.units.filter((unit) => unit.parent === undefined);
  if (roots.length === 0) found.push(broken(undefined, undefined, 'has no unit rendered first'));
  for (const unit of plan.units) {
    const whole = unit.parent === undefined && plan.view === undefined;
    if ((unit.at === 'return') !== whole) {
      const wrong = whole ? 'a run, the host rendering it' : 'the whole return, not the host’s';
      found.push(broken(unit.id, undefined, `stands for ${wrong}`));
    }
  }
  if (plan.view === undefined && roots.length > 1) {
    found.push(broken(undefined, undefined, 'has more roots than one, though the host renders it'));
  }
  return found;
}

/** The browser statements of `context`'s component. */
const expectedOf = readOnce(
  ({ component, sides }: LegalityContext): ReadonlySet<BrowserStatement> =>
    new Set(browserStatements(component, sides)),
);

/** The violations of the owner: each browser statement owned, once, by a unit of the plan. */
function ownerViolations({ context, plan }: PlanReading): readonly Violation[] {
  const found: Violation[] = [];
  const expected = expectedOf(context);
  const moved: ReadonlySet<Node> | undefined = plan.view?.display?.statements;
  const seen = new Map<Node | undefined, number>();
  for (const [statement, unit] of plan.owner) {
    const node = statementNode(statement);
    if (!expected.has(statement) || (node && moved?.has(node) === true)) {
      found.push(broken(unit, node, 'owns what is no browser statement of the component'));
    }
    if (plan.units[unit] === undefined) {
      found.push(broken(unit, node, 'is no unit of the plan, though it owns a statement'));
    }
    const other = seen.get(node);
    if (other !== undefined) found.push(broken(unit, node, `owns what unit ${String(other)} owns`));
    seen.set(node, unit);
  }
  for (const statement of expected) {
    const node = statementNode(statement);
    if (!plan.owner.has(statement) && !(node && moved?.has(node) === true)) {
      found.push(broken(undefined, statementNode(statement), 'is a statement no unit runs'));
    }
  }
  return found;
}

/**
 * Whether `run` is a run of one parent's children, in the order written, of one node at least: none
 * skipped between two of them but what renders nothing (`isRenderedChild`), as a lazy element prop
 * leaves out the whitespace between its elements.
 */
function oneRun(run: readonly Node[]): boolean {
  const [first] = run;
  if (first === undefined) return false;
  const { parent } = first;
  if (!isJsxElement(parent) && !isJsxFragment(parent)) return run.length === 1;
  const places = placesIn(parent);
  let at = places.get(first) ?? -1;
  for (const node of run.slice(1)) {
    const next = places.get(node) ?? -1;
    if (next <= at) return false;
    const skipped = next === at + 1 ? [] : parent.children.slice(at + 1, next);
    if (skipped.some((child) => isRenderedChild(child))) return false;
    at = next;
  }
  return true;
}

/** The nodes of a run, as a set. */
const nodesIn = readOnce((run: readonly Node[]): ReadonlySet<Node> => new Set(run));

/** How `run` and `other` stand: apart, one inside the other, the same, or overlapping. */
function relation(
  run: readonly Node[],
  other: readonly Node[],
): 'apart' | 'in' | 'holds' | 'same' | 'overlaps' {
  const [ours, theirs] = [nodesIn(run), nodesIn(other)];
  const inside = run.every((node) => standsIn(theirs, node));
  const holding = other.every((node) => standsIn(ours, node));
  if (inside && holding) return 'same';
  if (inside) return 'in';
  if (holding) return 'holds';
  const touches =
    run.some((node) => standsIn(theirs, node)) || other.some((node) => standsIn(ours, node));
  return touches ? 'overlaps' : 'apart';
}

/** The units whose runs hold each node as one of theirs, in the order of the plan's units. */
const holdersOf = readOnce((reading: PlanReading): ReadonlyMap<Node, readonly Unit[]> => {
  const holders = new Map<Node, Unit[]>();
  for (const unit of reading.plan.units) {
    if (unit.at === 'return') continue;
    for (const node of unit.at) {
      const known = holders.get(node);
      if (known === undefined) holders.set(node, [unit]);
      else known.push(unit);
    }
  }
  return holders;
});

/**
 * The units whose runs hold a node of `run` or what `run` stands in, in the order of the plan's
 * units: all a run may lie in or overlap.
 */
function around(reading: PlanReading, run: readonly Node[]): readonly Unit[] {
  const holders = holdersOf(reading);
  const above: Node[] = [];
  for (let at = run[0]?.parent; at !== undefined && !isSourceFile(at); at = at.parent) {
    above.push(at);
  }
  const found = new Set([...run, ...above].flatMap((node) => holders.get(node) ?? []));
  return [...found].toSorted((a, b) => a.id - b.id);
}

/** What is wrong of where `unit`'s run nests among the others'; none where nothing is. */
function nesting(reading: PlanReading, unit: Unit, run: readonly Node[]): string | undefined {
  for (const other of around(reading, run)) {
    if (other === unit || other.at === 'return') continue;
    const stands = relation(run, other.at);
    if (stands === 'overlaps') return `overlaps the run of unit ${String(other.id)}`;
    const nested =
      stands === 'apart' ||
      stands === 'holds' ||
      below(reading, unit.id, other.id) ||
      (stands === 'same' && below(reading, other.id, unit.id));
    if (!nested) return `lies inside the run of unit ${String(other.id)}, which renders it not`;
  }
  const parent = unit.parent === undefined ? undefined : nodesIn(nodesOf(reading, unit.parent));
  if (parent !== undefined && run.some((node) => !standsIn(parent, node))) {
    return 'lies outside its parent’s JSX';
  }
  return undefined;
}

/** Whether `unit` runs a statement that calls a hook, which must run on each of its renders. */
function hooked(reading: PlanReading, unit: Unit): boolean {
  return ownedBy(reading, unit.id).some((statement) => callsHook(statement));
}

/** Whether `run` is mounted on each render: JSX alone stands between it and the return. */
function unconditional(run: readonly Node[], root: Node): boolean {
  for (let at = run[0]?.parent; at !== undefined && at !== root.parent; at = at.parent) {
    if (!isJsxElement(at) && !isJsxFragment(at)) return false;
  }
  return true;
}

/** The violations of `unit`'s run and of the element props it is handed. */
function runViolations(reading: PlanReading, unit: Unit, root: Node): readonly Violation[] {
  const found: Violation[] = [];
  const run = unit.at === 'return' ? undefined : unit.at;
  if (run !== undefined) {
    if (!oneRun(run) || run.some((node) => !holds(root, node))) {
      found.push(broken(unit.id, run[0], 'stands for no run of one parent’s children it returns'));
    }
    const wrong = nesting(reading, unit, run);
    if (wrong !== undefined) found.push(broken(unit.id, run[0], wrong));
    if (hooked(reading, unit) && !unconditional(run, root)) {
      found.push(broken(unit.id, run[0], 'calls a hook, though mounted on a condition'));
    }
  }
  for (const prop of unit.elements) {
    const [first] = prop.run;
    const outside = !oneRun(prop.run) || prop.run.some((node) => !runHolds(run ?? [root], node));
    const deeper = around(reading, prop.run).some((child) => {
      if (child === unit || child.at === 'return') return false;
      return below(reading, child.id, unit.id) && runHolds(child.at, first ?? root);
    });
    if (outside || deeper) {
      found.push(broken(unit.id, first, `is handed \`${prop.prop}\` of JSX it does not render`));
    }
  }
  return found;
}

/** The violations of the partition and the tree, of a plan whose units' list is sound. */
export function treeViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  const found = [...ownerViolations(reading)];
  const root = returnedRoot(context.component);
  if (root === undefined) return [...found, broken(undefined, undefined, 'returns no JSX')];
  for (const unit of plan.units) found.push(...runViolations(reading, unit, root));
  return found;
}
