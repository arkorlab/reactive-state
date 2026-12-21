import {
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxText,
  isSourceFile,
  type Node,
} from 'typescript/ast';

import {
  codeUnit,
  type PlanReading,
  returnedRoot,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import { statementNode, type Unit } from './boundary-plan.ts';
import { literalHost, slotChild } from './client-subtree.ts';
import type { TextProp } from './jsx-text-props.ts';
import type { Sides } from './sides.ts';
import type { ViewDisplay } from './view-display.ts';

/**
 * What the server view renders of its own, and where the part's slots and sites stand
 * (`boundary-legality.ts`): outside the units, only what the view may hold — a host of `jsx.ts`'s
 * table with literal attributes (`literalHost` of `client-subtree.ts`), text, an empty expression,
 * a slot, a prop the view shows as text; every site in the one unit that runs the sites' statement,
 * which is handed the whole part; and each slot in the view, or in a unit handed the part's slots.
 * And Flight's own placement of the slots the view renders and of the sites: see
 * `flightViolations`.
 */

/** What the view's walk reads with: the roots' runs, the slots' children, the props it shows. */
interface ViewWalk {
  readonly runs: ReadonlySet<Node>;
  readonly kept: ReadonlySet<Node>;
}

/**
 * Whether the view may hold `node` of its own, though not what stands inside it: the one point of
 * the view's policy, which the generic planner asks too (`plan-boundary-cut.ts`).
 */
export function viewLegal(node: Node): boolean {
  if (isJsxText(node) || isJsxFragment(node)) return true;
  if (isJsxExpression(node))
    return node.expression === undefined && node.dotDotDotToken === undefined;
  if (!isJsxElement(node) && !isJsxSelfClosingElement(node)) return false;
  return literalHost(node);
}

/**
 * The JSX children of `node` the view's walk visits next: none but an element's or a fragment's.
 */
function childrenOf(node: Node): readonly Node[] {
  return isJsxElement(node) || isJsxFragment(node) ? node.children : [];
}

/** The JSX nodes supplied by the part or by calculations the view runs. */
export function keptInView(
  sides: Sides,
  texts: readonly TextProp[],
  display?: ViewDisplay,
): ReadonlySet<Node> {
  const kept = new Set<Node>();
  for (const slot of sides.slots) kept.add(slotChild(slot) ?? slot.unit);
  for (const prop of texts) {
    for (const read of prop.reads) kept.add(isJsxExpression(read.parent) ? read.parent : read);
  }
  if (display) {
    for (const read of display.reads) kept.add(read.parent);
  }
  return kept;
}

/** The violations of what the view renders of its own: none where the host renders the client. */
export function viewViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  const root = returnedRoot(context.component);
  if (root === undefined || plan.view === undefined) return [];
  const runs = new Set<Node>();
  for (const unit of plan.units) {
    if (unit.at !== 'return' && unit.parent === undefined) {
      for (const node of unit.at) runs.add(node);
    }
  }
  const kept = keptInView(context.sides, plan.view.textProps, plan.view.display);
  const { display } = plan.view;
  if (display) {
    for (const read of display.reads) {
      const at = codeUnit(reading, read);
      if (at !== undefined)
        return [violationOf('view', at, read, 'reads a display constant moved to the view')];
    }
  }
  return walkView([root], { kept, runs });
}

/** Walks the view's JSX from `roots`, and answers what it may not hold. */
function walkView(roots: readonly Node[], walk: ViewWalk): readonly Violation[] {
  const found: Violation[] = [];
  const pending = [...roots];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (walk.runs.has(node) || walk.kept.has(node)) continue;
    if (!viewLegal(node)) {
      found.push(
        violationOf('view', undefined, node, 'is left to the view, which may not hold it'),
      );
      continue;
    }
    pending.push(...childrenOf(node));
  }
  return found;
}

/**
 * Whether `unit` is handed the part's slots: an exported unit by its input; a private unit always,
 * which is handed the part where it renders a slot (`handedTo`).
 */
function slotted(unit: Unit): boolean {
  const input = unit.exported?.input;
  if (input === undefined) return unit.parent !== undefined;
  return input.kind === 'part' && !input.emptySlots;
}

/** Whether `unit` is handed the whole part: of an exported unit, with every prop and slot. */
function wholePart(unit: Unit): boolean {
  const input = unit.exported?.input;
  if (input === undefined) return true;
  return input.kind === 'part' && !input.emptySlots && input.withoutProps.length === 0;
}

/** Whether a fragment stands between `node` and `root`, of the JSX the view renders. */
function throughFragment(node: Node, root: Node): boolean {
  for (let at = node.parent; at !== root && !isSourceFile(at); at = at.parent) {
    if (isJsxFragment(at)) return true;
  }
  return false;
}

/** Whether `node` is a host of `jsx.ts`'s table with literal attributes (`literalHost`). */
function literalElement(node: Node): boolean {
  return (isJsxElement(node) || isJsxSelfClosingElement(node)) && literalHost(node);
}

/**
 * The violations of the slots the view renders through a fragment: each under a returned host of
 * no attribute, which Flight puts the calling key on, where a fragment's root would add a keyed row
 * around it (`fragmentSlotBoundary`).
 */
function keyedViolations(reading: PlanReading, root: Node): readonly Violation[] {
  const { context, plan } = reading;
  if (plan.view === undefined) return [];
  if (isJsxElement(root) && root.openingElement.attributes.properties.length === 0) return [];
  return context.sides.slots.flatMap((slot) => {
    const child = slotChild(slot);
    if (child === undefined || codeUnit(reading, slot.unit) !== undefined) return [];
    if (!throughFragment(child, root)) return [];
    const reason = 'is a slot the view renders through a fragment, under no bare returned host';
    return [violationOf('flight', undefined, child, reason)];
  });
}

/**
 * The violations of Flight's own placement (`boundary-legality.ts`): the slots the view renders
 * through a fragment (`keyedViolations`); and the unit that runs the sites — of a cut — renders them
 * in a literal host kept around them, its run's one element or the element its run stands in
 * (`siteOwner`).
 */
export function flightViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  const root = returnedRoot(context.component);
  if (root === undefined) return [];
  const found = [...keyedViolations(reading, root)];
  const owner = [...plan.owner].find(([statement]) => statementNode(statement) === undefined)?.[1];
  const run = owner === undefined ? undefined : plan.units[owner]?.at;
  const [first] = run === undefined || run === 'return' ? [] : run;
  const own = run?.length === 1 && first !== undefined && literalElement(first);
  if (first !== undefined && !own && !literalElement(first.parent)) {
    found.push(violationOf('flight', owner, first, 'runs the sites in no literal host'));
  }
  return found;
}

/** The violations of where the part's sites and slots stand. */
export function sitesViolations(reading: PlanReading): readonly Violation[] {
  const { context, plan } = reading;
  const found: Violation[] = [];
  const owner = [...plan.owner].find(([statement]) => statementNode(statement) === undefined)?.[1];
  for (const site of context.sides.sites) {
    const at = codeUnit(reading, site.element);
    const list = site.list === undefined ? at : codeUnit(reading, site.list.call);
    const unit = at === undefined ? undefined : plan.units[at];
    if (at === undefined || at !== owner || list !== at || unit === undefined || !wholePart(unit)) {
      found.push(
        violationOf(
          'sites',
          at,
          site.element,
          'stands outside the unit that runs the sites, handed the whole part',
        ),
      );
    }
  }
  for (const slot of context.sides.slots) {
    const at = codeUnit(reading, slot.unit);
    const unit = at === undefined ? undefined : plan.units[at];
    const placed =
      unit === undefined ? plan.view !== undefined && slotChild(slot) !== undefined : slotted(unit);
    if (!placed) {
      found.push(violationOf('sites', at, slot.unit, 'is a slot where nothing renders it'));
    }
  }
  return found;
}
