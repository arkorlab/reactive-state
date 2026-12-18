import {
  isJsxElement,
  isJsxFragment,
  isJsxSelfClosingElement,
  type JsxChild,
  type JsxElement,
  type JsxFragment,
  type Node,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { fieldValues } from './boundary-legality-admission.ts';
import { holds, placeOf, placesIn } from './boundary-legality-reading.ts';
import { keptInView, viewLegal } from './boundary-legality-view.ts';
import { type BrowserStatement, browserStatements, statementNode } from './boundary-plan.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import type { TextProp } from './jsx-text-props.ts';
import { isRenderedChild } from './jsx.ts';
import type { RenderLayout } from './plan-boundary-layout.ts';
import type { Sides } from './sides.ts';
import type { ViewDisplay } from './view-display.ts';

/**
 * The public cut of the generic planner (`plan-boundary.ts`), drawn by one rule: each JSX node of
 * the return the view may not hold needs a client — the view's one policy point, `viewLegal`
 * (`boundary-legality-view.ts`), but for a slot's child, which the view renders as the authority
 * rendered it, and a read of a prop it shows as text (`textPropCandidates`); the nodes whose browser
 * dependencies reach one statement are one group, with the statements they reach — and so are the
 * sites, with the statement of the sites, and the controlled fields; each group is rendered by the
 * smallest run that holds its nodes — one node, or a run of one parent's children, whose ancestors
 * the view holds — but for one node a unit may not return by itself, a value in braces or a site,
 * which is drawn with the nearest run beside it, another such node's too, else as its parent; and
 * runs that overlap are drawn as one, until none does.
 */

/** What a cut is drawn of: the component, its sides, its dependencies, and its returned JSX. */
export interface CutReading {
  readonly component: Component;
  readonly sides: Sides;
  readonly graph: ComponentDependencies;
  readonly root: Parent;
  readonly layout: RenderLayout;
  readonly display?: ViewDisplay;
  /** The props the view may show as text, each with the reads it shows (`textPropCandidates`). */
  readonly texts: readonly TextProp[];
}

/** An element or a fragment, whose children a run is of. */
type Parent = JsxElement | JsxFragment;

/** Nodes that need a client, of one group, and the browser statements they reach. */
export interface Group {
  /** In the order written; none of a group of statements no node reaches. */
  readonly nodes: readonly JsxChild[];
  readonly statements: readonly BrowserStatement[];
}

/** A run a unit renders, and the groups whose nodes it holds, by their places among the groups. */
export interface Range {
  readonly run: readonly JsxChild[];
  readonly groups: ReadonlySet<number>;
}

/** The JSX children of `node`: none but an element's or a fragment's. */
function childrenOf(node: JsxChild): readonly JsxChild[] {
  return isJsxElement(node) || isJsxFragment(node) ? node.children : [];
}

/**
 * The nodes of the return the view may not hold, in the order written: the walk from the returned
 * root stops at each, and at what the view keeps.
 */
export function clientNodes(reading: CutReading): readonly JsxChild[] {
  const kept = keptInView(reading.sides, reading.texts, reading.display);
  const found: JsxChild[] = [];
  const pending: JsxChild[] = [reading.root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (reading.layout.varying.has(node)) {
      found.push(node);
      continue;
    }
    if (kept.has(node)) continue;
    if (viewLegal(node)) pending.push(...childrenOf(node).toReversed());
    else found.push(node);
  }
  return found;
}

/** The representative of `item`'s set, of a union of sets that `parents` holds. */
function rootOf(parents: ReadonlyMap<Node, Node>, item: Node): Node {
  let at = item;
  for (let up = parents.get(at); up !== undefined && up !== at; up = parents.get(at)) at = up;
  return at;
}

/** Joins the sets of `items` in `parents`. */
function joined(parents: Map<Node, Node>, items: readonly Node[]): void {
  const [first] = items;
  if (first === undefined) return;
  const root = rootOf(parents, first);
  for (const item of items) {
    const other = rootOf(parents, item);
    if (other !== root) parents.set(other, root);
  }
}

/** Whether `node` holds a controlled field (`fieldValues`), itself included. */
function holdsField(node: Node, component: Component): boolean {
  const pending: Node[] = [node];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (fieldValues(each, component).length > 0) return true;
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Each browser statement of a node, by its node; `SITES`, which none stands at, apart. */
function statementsByNode(reading: CutReading): ReadonlyMap<Node, BrowserStatement> {
  const byNode = new Map<Node, BrowserStatement>();
  for (const statement of browserStatements(reading.component, reading.sides)) {
    const node = statementNode(statement);
    if (node !== undefined) byNode.set(node, statement);
  }
  return byNode;
}

/**
 * Joins each of `items` with each browser statement its browser dependencies reach. What a type
 * reads (`typeof total`), which no dependency follows, the checks of a plan read
 * (`boundary-legality-scope.ts`): a cut that parts it is not legal.
 */
function joinReached(
  reading: CutReading,
  items: readonly Node[],
  byNode: ReadonlyMap<Node, BrowserStatement>,
  parents: Map<Node, Node>,
): void {
  for (const item of items) {
    for (const statement of reading.graph.dependenciesOf(item, 'browser')) {
      if (byNode.has(statement)) joined(parents, [item, statement]);
    }
  }
}

/**
 * The groups of `nodes` and of the browser statements: a node joins each statement it reaches, a
 * statement each statement it reads (`joinReached`); the nodes that hold sites join, with the
 * statement of the sites, and so do those that hold controlled fields. Groups that hold nodes come
 * first, in the order of their first nodes.
 */
export function groupsOf(reading: CutReading, nodes: readonly JsxChild[]): readonly Group[] {
  const { component, sides } = reading;
  const byNode = statementsByNode(reading);
  const parents = new Map<Node, Node>();
  // References and differences at any exit constrain the same set of units.
  // Attach every control dependency to a single group, even if all results agree.
  const { layout } = reading;
  const controls = component.render?.controls ?? [];
  const moved: ReadonlySet<Node> | undefined = reading.display?.statements;
  const differences = nodes.filter((node) => !layout.stable([node]));
  const anchor = differences[0] ?? nodes[0];
  const reads: Node[] = [...byNode.keys()];
  for (const node of nodes) {
    const positions = layout.positions([node])?.flat() ?? [node];
    joined(parents, positions);
    reads.push(...positions);
  }
  if (anchor && controls.length > 0) {
    const kept = controls.filter((node) => moved?.has(node) !== true);
    joined(parents, [anchor, ...differences, ...kept]);
    reads.push(...kept);
  }
  joinReached(reading, reads, byNode, parents);
  const sites = nodes.filter((node) => sides.sites.some((site) => holds(node, site.element)));
  joined(parents, sites);
  joined(
    parents,
    nodes.filter((node) => holdsField(node, component)),
  );
  const groups = new Map<Node, { nodes: JsxChild[]; statements: BrowserStatement[] }>();
  const groupAt = (item: Node) => {
    const root = rootOf(parents, item);
    const known = groups.get(root) ?? { nodes: [], statements: [] };
    groups.set(root, known);
    return known;
  };
  for (const node of nodes) groupAt(node).nodes.push(node);
  for (const statement of browserStatements(component, sides)) {
    const at = statementNode(statement) ?? sites[0];
    if (at === undefined) groupAt(reading.root).statements.push(statement);
    else groupAt(at).statements.push(statement);
  }
  return [...groups.values()];
}

/** The element or the fragment whose child `node` is; none of a node of no JSX parent. */
function jsxParent(node: Node): Parent | undefined {
  const { parent } = node;
  return isJsxElement(parent) || isJsxFragment(parent) ? parent : undefined;
}

/** Whether `node` is written as JSX of its own: an element, or a fragment. */
function rendersJsx(node: Node): boolean {
  return isJsxElement(node) || isJsxSelfClosingElement(node) || isJsxFragment(node);
}

/** The nearest element or fragment that holds each of `nodes` below it. */
function holdingParent(nodes: readonly JsxChild[]): Parent | undefined {
  const [first] = nodes;
  for (let at = first && jsxParent(first); at !== undefined; at = jsxParent(at)) {
    const parent = at;
    if (nodes.every((node) => node !== parent && holds(parent, node))) return parent;
  }
  return undefined;
}

/**
 * Whether a unit may return `run`: a run of more nodes than one, which it returns as a Fragment, or
 * one written as JSX — not a value in braces, nor a site, which its client writes in braces.
 */
function returnable(run: readonly JsxChild[], braced: ReadonlySet<Node>): boolean {
  const [only] = run;
  return run.length > 1 || (only !== undefined && rendersJsx(only) && !braced.has(only));
}

/**
 * The smallest run that holds `nodes`: the run of their nearest parent's children — of one node,
 * its own — from the first that holds one to the last. None where it would be the returned root,
 * which the view does not cut.
 */
function runOf(nodes: readonly JsxChild[]): readonly JsxChild[] | undefined {
  const [only] = nodes;
  const parent = only !== undefined && nodes.length === 1 ? jsxParent(only) : holdingParent(nodes);
  if (parent === undefined) return undefined;
  const places = nodes.map((node) => placeOf(placesIn(parent), node) ?? -1);
  return parent.children.slice(Math.min(...places), Math.max(...places) + 1);
}

/** Where `range` starts in the file. */
export function startOf(range: Range): number {
  return range.run[0]?.pos ?? 0;
}

/** Where `range` ends in the file. */
function endOf(range: Range): number {
  return range.run.at(-1)?.end ?? 0;
}

/** `a` and `b` drawn as one: the run that holds both; none where it would be the root. */
function unionOf(a: Range, b: Range): Range | undefined {
  const run = runOf([...a.run, ...b.run]);
  return run && { groups: new Set([...a.groups, ...b.groups]), run };
}

/** The element or the fragment whose children `range`'s run is of. */
function parentOf(range: Range): Parent | undefined {
  const [first] = range.run;
  return first === undefined ? undefined : jsxParent(first);
}

/** How many children of their parent stand between `range` and `other`, of one parent. */
function distance(range: Range, other: Range): number {
  const parent = parentOf(range);
  const places = parent && placesIn(parent);
  const at = (node: Node | undefined): number => (node && places?.get(node)) ?? -1;
  const [first, last] = [at(range.run[0]), at(range.run.at(-1))];
  const [start, end] = [at(other.run[0]), at(other.run.at(-1))];
  return Math.max(start - last, first - end);
}

/**
 * The place among `runs` of the run of `orphan`'s parent's children nearest to it, the first of the
 * nearest; none where its parent holds no run of `runs`.
 */
function nearestOf(runs: readonly Range[], orphan: Range): number | undefined {
  const parent = parentOf(orphan);
  let near: number | undefined;
  for (const [at, range] of runs.entries()) {
    if (parentOf(range) !== parent) continue;
    const other = runs[near ?? -1];
    if (other === undefined || distance(orphan, range) < distance(orphan, other)) near = at;
  }
  return near;
}

/**
 * Draws `orphan`, a run no unit may return by itself, into `ranges`: with the nearest run of its
 * parent's children — a range, or a run of `pending`, another such run, which it consumes, as two
 * children of one parent are a run a unit returns as a Fragment; of runs as near, the range — else
 * as its parent, an element or a fragment a unit may return. None where its parent is the returned
 * root and holds no other run.
 */
function adopted(ranges: Range[], orphan: Range, pending: Range[]): boolean {
  const runs = [...ranges, ...pending];
  const near = nearestOf(runs, orphan);
  const range = runs[near ?? -1];
  const drawn = range === undefined ? undefined : unionOf(range, orphan);
  if (near !== undefined && drawn !== undefined) {
    if (near < ranges.length) ranges[near] = drawn;
    else {
      pending.splice(near - ranges.length, 1);
      ranges.push(drawn);
    }
    return true;
  }
  const parent = parentOf(orphan);
  if (parent === undefined || jsxParent(parent) === undefined) return false;
  ranges.push({ groups: orphan.groups, run: [parent] });
  return true;
}

/**
 * Draws each of `orphans` into `ranges` in turn (`adopted`), those not yet drawn pending: false
 * where one is not drawn.
 */
function allAdopted(ranges: Range[], orphans: Range[]): boolean {
  for (let orphan = orphans.shift(); orphan !== undefined; orphan = orphans.shift()) {
    if (!adopted(ranges, orphan, orphans)) return false;
  }
  return true;
}

/**
 * The ranges of a cut that renders each of `parts` — places among `groups`, drawn as one — by its
 * smallest run (`runOf`), each a unit may not return by itself drawn with its nearest, another such
 * run's too (`adopted`), and those that overlap drawn as one until none does, in the order written;
 * none where a run would be the returned root. `braced` holds the nodes a client writes in braces,
 * of no element but in its JSX: the sites. A part of no node is left out: its statements run in the
 * first unit (`plan-boundary-units.ts`).
 */
export function cutOf(
  groups: readonly Group[],
  parts: readonly (readonly number[])[],
  braced: ReadonlySet<Node>,
): readonly Range[] | undefined {
  const ranges: Range[] = [];
  const orphans: Range[] = [];
  for (const part of parts) {
    const nodes = part.flatMap((at) => groups[at]?.nodes ?? []);
    const run = nodes.length === 0 ? [] : runOf(nodes);
    if (run === undefined) return undefined;
    if (run.length > 0)
      (returnable(run, braced) ? ranges : orphans).push({ groups: new Set(part), run });
  }
  if (!allAdopted(ranges, orphans)) return undefined;
  return unioned(ranges);
}

/**
 * `ranges`, each two that overlap — a node of one holds a node of the other, so that they span one
 * part of the file — drawn as one, in the order written; none where one is the root.
 */
function unioned(drawn: readonly Range[]): readonly Range[] | undefined {
  const ranges: Range[] = [];
  const written = drawn.toSorted((a, b) => startOf(a) - startOf(b));
  for (const range of written) {
    let union = range;
    for (let last = ranges.at(-1); last !== undefined; last = ranges.at(-1)) {
      if (endOf(last) <= startOf(union)) break;
      const both = unionOf(last, union);
      if (both === undefined) return undefined;
      union = both;
      ranges.pop();
    }
    ranges.push(union);
  }
  return ranges;
}

/**
 * The run of the outermost element below `root` that `run` holds each rendered child of: the run
 * lifted, wrapper by wrapper, as long as it is all a host renders; `run` itself where it is not.
 */
function liftedRun(run: readonly JsxChild[], root: Node): readonly JsxChild[] {
  let lifted = run;
  let parent = lifted[0]?.parent;
  while (
    parent !== undefined &&
    parent !== root &&
    isJsxElement(parent) &&
    holdsAll(parent, lifted)
  ) {
    lifted = [parent];
    parent = parent.parent;
  }
  return lifted;
}

/** Whether `run` holds each child `parent` renders. */
function holdsAll(parent: JsxElement, run: readonly JsxChild[]): boolean {
  const held = new Set<Node>(run);
  return !parent.children.some((child) => isRenderedChild(child) && !held.has(child));
}

/**
 * The cut of `ranges` with each run lifted to the outermost wrapper of no other child (`liftedRun`)
 * — the client renders the wrappers, the view none of them — those then overlapping drawn as one;
 * none where no run lifts, or where one would be the root.
 */
export function liftedCut(ranges: readonly Range[], root: Node): readonly Range[] | undefined {
  const lifted = ranges.map((range) => ({ ...range, run: liftedRun(range.run, root) }));
  if (lifted.every((range, at) => range.run === ranges[at]?.run)) return undefined;
  return unioned(lifted);
}

/**
 * The cut of one range of every rendered child of `root`, an element, from the first to the last,
 * holding each of `groups`: the view writes the root alone; none of a root of no element, or of no
 * child.
 */
export function rootCut(groups: readonly number[], root: Node): readonly Range[] | undefined {
  if (!isJsxElement(root)) return undefined;
  const rendered = root.children.filter((child) => isRenderedChild(child));
  const [first] = rendered;
  const last = rendered.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const run = root.children.slice(root.children.indexOf(first), root.children.indexOf(last) + 1);
  return [{ groups: new Set(groups), run }];
}
