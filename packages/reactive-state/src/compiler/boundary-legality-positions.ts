import {
  isIdentifier,
  isJsxElement,
  isJsxFragment,
  isJsxSelfClosingElement,
  isSourceFile,
  type JsxChild,
  type Node,
} from 'typescript/ast';

import {
  type LegalityContext,
  type PlanReading,
  returnedRoots,
  type Violation,
  violationOf,
} from './boundary-legality-reading.ts';
import { positionsOf, type Unit } from './boundary-plan.ts';
import { slotChild } from './client-subtree.ts';
import { isIntrinsicTag, isRenderedChild } from './jsx.ts';
import { readOnce } from './read-once.ts';

/**
 * The `useId` positions of a plan (`boundary-legality.ts`): of each opaque node — an element of no
 * intrinsic tag, a slot, a site — the forks React counts from the returned root down to it, each a
 * place among more siblings than one, its index and their count, are those of the source. A unit's
 * run renders as its element, and the empty children the view writes after an exported one
 * (`Exported.padding`); a run of more nodes than one, which the unit returns, and a run its unit
 * renders as one Fragment (`Unit.fragments`), are a fork of their own below it. An element prop
 * renders where it was written. Today's plans keep these forks only where a run is one node, or is
 * padded: where a run of more renders at one place unpadded, the forks among its parent's children
 * are not compared (`unkept`).
 */

/** A run that stands in its parent's children as one element: a unit's, or a unit's Fragment. */
interface Cut {
  readonly nodes: readonly Node[];
  /** The unit whose run it is; none of a Fragment. */
  readonly unit: number | undefined;
  /** The empty children written after it. */
  readonly padding: number;
  /**
   * How deep its unit stands, a Fragment below its unit: of two runs alike, the outer renders the
   * inner.
   */
  readonly depth: number;
}

/**
 * A fork React counts, `index/count`, of a place among more siblings than one; none of one alone.
 */
function forkOf(index: number, count: number): readonly string[] {
  return count > 1 ? [`${String(index)}/${String(count)}`] : [];
}

/** The children of `parent` React counts. */
function renderedOf(parent: Node): readonly Node[] {
  if (!isJsxElement(parent) && !isJsxFragment(parent)) return [];
  return parent.children.filter((child: JsxChild) => isRenderedChild(child));
}

/** How many units stand above `unit` of `reading`'s plan, itself counted. */
function levelOf(reading: PlanReading, unit: number): number {
  let level = 0;
  for (let at: number | undefined = unit; at !== undefined; at = reading.plan.units[at]?.parent) {
    level += 1;
  }
  return level;
}

/** The cut of `run`, its unit's own or a Fragment's. */
function cutOf(run: readonly JsxChild[], cut: Omit<Cut, 'nodes'>): Cut {
  return { ...cut, nodes: run.filter((node) => isRenderedChild(node)) };
}

/** The cuts of `unit`, its run and its Fragments, of `level` units above it, itself counted. */
function cutsIn(unit: Unit, level: number): readonly Cut[] {
  const depth = level * 2;
  const fragment = { depth: depth + 1, padding: 0, unit: undefined };
  const fragments = unit.fragments.map((run) => cutOf(run, fragment));
  if (unit.at === 'return') return fragments;
  const padding = unit.exported?.padding ?? 0;
  return [
    ...positionsOf(unit).map((run) => cutOf(run, { depth, padding, unit: unit.id })),
    ...fragments,
  ];
}

/** The runs cut out of each parent's children, the shallower first: the units' and Fragments'. */
const cutsOf = readOnce((reading: PlanReading): ReadonlyMap<Node, readonly Cut[]> => {
  const cuts = new Map<Node, Cut[]>();
  for (const unit of reading.plan.units) {
    const own = cutsIn(unit, levelOf(reading, unit.id));
    for (const cut of own) {
      const parent = cut.nodes[0]?.parent;
      if (parent !== undefined) cuts.set(parent, [...(cuts.get(parent) ?? []), cut]);
    }
  }
  return new Map([...cuts].map(([at, each]) => [at, each.toSorted((a, b) => a.depth - b.depth)]));
});

/** The cuts of `cuts`, the shallower first, that stand inside none shallower of them. */
function topsOf(cuts: readonly Cut[]): readonly Cut[] {
  const tops: Cut[] = [];
  /** The cuts taken that hold each node, each with its nodes. */
  const holding = new Map<Node, { readonly depth: number; readonly nodes: ReadonlySet<Node> }[]>();
  for (const cut of cuts) {
    const [first] = cut.nodes;
    const around = first === undefined ? [] : (holding.get(first) ?? []);
    if (
      around.some(({ depth, nodes }) => depth < cut.depth && cut.nodes.every((n) => nodes.has(n)))
    ) {
      continue;
    }
    tops.push(cut);
    const held = { depth: cut.depth, nodes: new Set(cut.nodes) };
    for (const node of cut.nodes) holding.set(node, [...(holding.get(node) ?? []), held]);
  }
  return tops;
}

/**
 * What renders of `scope`: each cut of `tops`, by the nodes it holds, as one element and its
 * padding, each other node as itself.
 */
function printedOf(scope: readonly Node[], tops: ReadonlyMap<Node, Cut>): readonly (Cut | Node)[] {
  return scope.flatMap((node): readonly (Cut | Node)[] => {
    const top = tops.get(node);
    if (top === undefined) return [node];
    return top.nodes[0] === node ? Array.from({ length: top.padding + 1 }, () => top) : [];
  });
}

/** The forks of each of one parent's children, and of what it holds that is none of them. */
interface Forks {
  readonly children: ReadonlyMap<Node, readonly string[]>;
  readonly other: readonly string[];
  /** The forks down to each unit whose run is of the children, by the unit. */
  readonly units: ReadonlyMap<number, readonly string[]>;
}

/** The forks of each child of a parent, as the source writes them. */
const sourceForks = readOnce((parent: Node): Forks => {
  const siblings = renderedOf(parent);
  const { length } = siblings;
  return {
    children: new Map(siblings.map((node, at) => [node, forkOf(at, length)])),
    other: forkOf(-1, length),
    units: new Map(),
  };
});

/** A run to print: its nodes, the cuts within it, the forks down to it. */
interface Printing {
  readonly scope: readonly Node[];
  readonly cuts: readonly Cut[];
  readonly forks: readonly string[];
}

/**
 * Of `cuts`, the one that holds each node and stands in no other, and the cuts inside each such.
 */
function nestedIn(cuts: readonly Cut[]) {
  const tops = new Map<Node, Cut>();
  for (const cut of topsOf(cuts)) for (const node of cut.nodes) tops.set(node, cut);
  const nested = new Map<Cut | undefined, Cut[]>();
  for (const cut of cuts) {
    const top = cut.nodes[0] && tops.get(cut.nodes[0]);
    if (top !== cut) nested.set(top, [...(nested.get(top) ?? []), cut]);
  }
  return { nested, tops };
}

/**
 * The forks of each child of `parent`, of whose children the plan cuts `cuts`, as the plan renders
 * them: of the children it prints, then of those each cut holds.
 */
function plannedOf(parent: Node, cuts: readonly Cut[]): Forks {
  const children = new Map<Node, readonly string[]>();
  const units = new Map<number, readonly string[]>();
  let other: readonly string[] | undefined;
  const pending: Printing[] = [{ cuts, forks: [], scope: renderedOf(parent) }];
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const { forks, scope } = at;
    const { nested, tops } = nestedIn(at.cuts);
    const printed = printedOf(scope, tops);
    other ??= forkOf(-1, printed.length);
    for (const [place, each] of printed.entries()) {
      const below = [...forks, ...forkOf(place, printed.length)];
      if ('kind' in each) children.set(each, below);
      else if (printed[place - 1] !== each) {
        if (each.unit !== undefined) units.set(each.unit, below);
        pending.push({ cuts: nested.get(each) ?? [], forks: below, scope: each.nodes });
      }
    }
  }
  return { children, other: other ?? [], units };
}

/** The forks of the children of each parent `reading`'s plan cuts (`plannedOf`). */
const plannedForks = readOnce(
  (reading: PlanReading): ReadonlyMap<Node, Forks> =>
    new Map([...cutsOf(reading)].map(([parent, cuts]) => [parent, plannedOf(parent, cuts)])),
);

/**
 * Whether the forks of `parent`'s children are left unchecked: where a run of more nodes than one
 * renders at one place with no padding to keep its width — a subtree of siblings, a field form, a
 * row's tail as one Fragment — whose forks today's plans do not keep.
 */
function unkept(reading: PlanReading, parent: Node): boolean {
  const cuts = cutsOf(reading).get(parent);
  return cuts?.some((cut) => cut.nodes.length > 1 && cut.padding === 0) === true;
}

const rootsOf = readOnce(
  (context: LegalityContext): ReadonlySet<Node> => new Set(returnedRoots(context.component)),
);

/**
 * The forks from the enclosing exit down to `node`, of the source and of the plan.
 */
function forksTo(node: Node, reading: PlanReading, strict = false): readonly [string, string] {
  const source: (readonly string[])[] = [];
  const planned: (readonly string[])[] = [];
  const cut = plannedForks(reading);
  const forksOf = (forks: Forks, child: Node) => forks.children.get(child) ?? forks.other;
  const roots = rootsOf(reading.context);
  for (let at = node; !roots.has(at) && !isSourceFile(at); at = at.parent) {
    const { parent } = at;
    const written = sourceForks(parent);
    const left = !strict && unkept(reading, parent);
    source.push(forksOf(written, at));
    planned.push(forksOf((left ? undefined : cut.get(parent)) ?? written, at));
  }
  return [source, planned].map((forks) => forks.toReversed().flat().join(' ')) as [string, string];
}

/** Whether `node` is an element of no intrinsic tag. */
export function opaqueElement(node: Node): boolean {
  if (!isJsxElement(node) && !isJsxSelfClosingElement(node)) return false;
  const tag = isJsxElement(node) ? node.openingElement.tagName : node.tagName;
  return !isIdentifier(tag) || !isIntrinsicTag(tag.text);
}

/**
 * The opaque nodes of the component's JSX: its elements of no intrinsic tag, its slots, its sites.
 */
export const opaqueNodes = readOnce(({ component, sides }: LegalityContext): readonly Node[] => {
  const roots = returnedRoots(component);
  if (roots.length === 0) return [];
  const nodes: Node[] = sides.slots.map((slot) => slotChild(slot) ?? slot.unit);
  const pending: Node[] = [...roots];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (opaqueElement(node)) nodes.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  for (const site of sides.sites) nodes.push(site.element);
  return [...new Set(nodes)];
});

/** The violations of the `useId` positions. */
export function positionsViolations(reading: PlanReading): readonly Violation[] {
  const found: Violation[] = [];
  for (const node of opaqueNodes(reading.context)) {
    const [source, planned] = forksTo(node, reading);
    if (planned !== source) {
      found.push(
        violationOf(
          'positions',
          undefined,
          node,
          `stands at ${planned || 'the root'}, not ${source || 'the root'}`,
        ),
      );
    }
  }
  return found;
}

/**
 * The forks React counts from the returned root down to `node` in the printed tree of `reading`'s
 * plan, every run compared: today's unpadded runs too, which the check leaves (`unkept`).
 */
export function printedPath(reading: PlanReading, node: Node): string {
  return forksTo(node, reading, true)[1];
}

/** The same forks, down to the element `unit` renders as: none of the unit of the whole return. */
export function unitPath(reading: PlanReading, { at, id }: Unit): string {
  const parent = at === 'return' ? undefined : at[0]?.parent;
  if (parent === undefined) return '';
  const own = plannedForks(reading).get(parent)?.units.get(id) ?? [];
  return [printedPath(reading, parent), ...own].join(' ').trim();
}
